/**
 * FutureZar — Daily Multi-Currency Exchange Rate Client (INR Authoritative Base)
 *
 * Fetches daily INR exchange rates from Cloudflare Worker (`GET /api/fx-rates`),
 * caches in memory + localStorage for the current UTC day, and falls back safely
 * to `FALLBACK_INR_FX_RATES` offline.
 */

import { doc, getDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { resolveVideoApiBaseUrl } from './videoStorageAdapter';
import {
  COUNTRY_TO_CURRENCY,
  FALLBACK_INR_FX_RATES,
  convertInrForCountry,
  resolveCurrencyForCountry,
} from '../../workers/futurezar-api/src/videoQcSegmentEngine';

export {
  COUNTRY_TO_CURRENCY,
  FALLBACK_INR_FX_RATES,
  convertInrForCountry,
  resolveCurrencyForCountry,
};

const FX_STORAGE_KEY = 'fz_daily_fx_inr_v1';
let memoryFx = null;
let inflightFx = null;

function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

function readLocalFx() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(FX_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed?.dateKey === todayKey() && parsed?.rates?.USD) return parsed;
  } catch {
    // Ignore storage errors
  }
  return null;
}

function saveLocalFx(payload) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(FX_STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage errors
  }
}

export async function getDailyInrFxRates() {
  const key = todayKey();
  if (memoryFx && memoryFx.dateKey === key) return memoryFx;

  const local = readLocalFx();
  if (local) {
    memoryFx = local;
    return local;
  }

  if (inflightFx) return inflightFx;

  inflightFx = (async () => {
    const baseUrl = resolveVideoApiBaseUrl();
    if (baseUrl) {
      try {
        const resp = await fetch(`${baseUrl}/api/fx-rates`);
        if (resp.ok) {
          const json = await resp.json();
          if (json?.ok && json?.rates?.USD) {
            const payload = {
              base: 'INR',
              dateKey: json.dateKey || key,
              source: json.source || 'worker_fx',
              updatedAtIso: json.updatedAtIso || new Date().toISOString(),
              rates: { INR: 1, ...json.rates },
            };
            memoryFx = payload;
            saveLocalFx(payload);
            return payload;
          }
        }
      } catch {
        // Fall through
      }
    }

    if (db) {
      try {
        const snap = await getDoc(doc(db, 'system_config', 'fx_rates_daily'));
        if (snap.exists() && snap.data()?.rates?.USD) {
          const d = snap.data();
          const payload = {
            base: 'INR',
            dateKey: d.dateKey || key,
            source: d.source || 'firestore_daily_cache',
            updatedAtIso: d.updatedAtIso || '',
            rates: { INR: 1, ...d.rates },
          };
          memoryFx = payload;
          saveLocalFx(payload);
          return payload;
        }
      } catch {
        // Fall through
      }
    }

    const fallback = {
      base: 'INR',
      dateKey: key,
      source: 'fallback_reference_rates',
      updatedAtIso: '',
      rates: { ...FALLBACK_INR_FX_RATES },
    };
    memoryFx = fallback;
    return fallback;
  })().finally(() => {
    inflightFx = null;
  });

  return inflightFx;
}

export function formatHourlyRateForCountry(hourlyRateInr, countryIso2 = 'IN', fxRates = FALLBACK_INR_FX_RATES) {
  const inr = Number(hourlyRateInr || 0);
  if (!Number.isFinite(inr) || inr <= 0) return '';
  const conv = convertInrForCountry(inr, countryIso2, fxRates);
  if (conv.currencyCode === 'INR') {
    return `${conv.formattedInr} / approved hr`;
  }
  return `${conv.formattedLocal} / approved hr (${conv.formattedInr} INR)`;
}
