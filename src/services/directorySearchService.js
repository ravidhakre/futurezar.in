/**
 * FutureZar — Scalable Server-Backed & Indexed Directory Search Service
 *
 * Built for 100,000+ registered users & candidates without loading large lists into DOM <select>s:
 * 1. Primary path: Calls Cloudflare Worker `GET /api/admin/directory/search` (O(1) UID lookup
 *    + O(log N) Firestore indexed prefix queries on name, email, mobile, candidateId; max 25 results).
 * 2. Fallback path: Runs direct Firestore indexed prefix queries (capped at 15 results) + merges
 *    any already-loaded local items so search stays instant even if the Worker is offline.
 */

import { collection, doc, getDoc, getDocs, limit as fsLimit, query as fsQuery, where } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { resolveVideoApiBaseUrl } from './videoStorageAdapter';

function toTitlePrefix(str = '') {
  return String(str || '')
    .trim()
    .split(/\s+/)
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : ''))
    .join(' ');
}

function normalizeRecord(raw, source = 'candidates') {
  if (!raw) return null;
  const uid = String(raw.uid || raw.id || '').trim();
  if (!uid) return null;
  const fullName = String(raw.fullName || raw.displayName || '').trim() || 'Unnamed User';
  return {
    uid,
    id: uid,
    fullName,
    displayName: String(raw.displayName || raw.fullName || fullName).trim(),
    email: String(raw.email || '').trim().toLowerCase(),
    mobile: String(raw.mobile || raw.mobileE164 || raw.nationalMobile || '').trim(),
    candidateId: String(raw.candidateId || '').trim(),
    city: String(raw.city || '').trim(),
    state: String(raw.state || '').trim(),
    status: String(raw.lifecycleState || raw.status || 'Active').trim(),
    role: String(raw.role || (source === 'candidates' ? 'candidate' : 'user')).trim(),
    source,
  };
}

function filterLocalFallback(localItems = [], rawQ = '', max = 15) {
  const q = String(rawQ || '').trim().toLowerCase();
  const normalized = localItems.map((x) => normalizeRecord(x, x.fullName ? 'candidates' : 'users')).filter(Boolean);
  if (!q) return normalized.slice(0, max);
  const tokens = q.split(/\s+/).filter(Boolean);
  return normalized
    .filter((item) => {
      const hay = `${item.fullName} ${item.displayName} ${item.email} ${item.mobile} ${item.candidateId} ${item.uid} ${item.city} ${item.state}`.toLowerCase();
      return tokens.every((t) => hay.includes(t));
    })
    .slice(0, max);
}

async function searchFirestoreDirectFallback({ type = 'candidates', q = '', max = 15 }) {
  if (!db) return [];
  const rawQ = String(q || '').trim();
  const byUid = new Map();

  const ingest = (docs, source) => {
    for (const d of docs) {
      const item = normalizeRecord(d, source);
      if (item && !byUid.has(item.uid)) byUid.set(item.uid, item);
    }
  };

  if (!rawQ) {
    const colName = type === 'users' ? 'users' : 'candidates';
    const snap = await getDocs(fsQuery(collection(db, colName), fsLimit(max))).catch(() => ({ docs: [] }));
    ingest(snap.docs.map((d) => ({ id: d.id, ...d.data() })), colName);
    return Array.from(byUid.values()).slice(0, max);
  }

  const qLower = rawQ.toLowerCase();
  const qTitle = toTitlePrefix(rawQ);
  const digits = rawQ.replace(/\D/g, '');
  const prefix = async (colName, field, val) => {
    if (!val) return [];
    try {
      const snap = await getDocs(
        fsQuery(
          collection(db, colName),
          where(field, '>=', val),
          where(field, '<=', `${val}\uf8ff`),
          fsLimit(max)
        )
      );
      return snap.docs.map((d) => ({ id: d.id, ...d.data() }));
    } catch {
      return [];
    }
  };

  const runs = [
    prefix('candidates', 'fullName', qTitle).then((r) => ingest(r, 'candidates')),
    prefix('candidates', 'email', qLower).then((r) => ingest(r, 'candidates')),
  ];
  if (rawQ !== qTitle) {
    runs.push(prefix('candidates', 'fullName', rawQ).then((r) => ingest(r, 'candidates')));
  }
  if (type === 'users') {
    runs.push(prefix('users', 'displayName', qTitle).then((r) => ingest(r, 'users')));
    runs.push(prefix('users', 'email', qLower).then((r) => ingest(r, 'users')));
  }
  if (digits.length >= 3) {
    runs.push(prefix('candidates', 'mobile', rawQ).then((r) => ingest(r, 'candidates')));
    runs.push(prefix('candidates', 'nationalMobile', digits).then((r) => ingest(r, 'candidates')));
  }
  if (rawQ.length >= 6 && !rawQ.includes(' ')) {
    runs.push(
      getDoc(doc(db, 'candidates', rawQ))
        .then((s) => (s.exists() ? ingest([{ id: s.id, ...s.data() }], 'candidates') : null))
        .catch(() => null)
    );
  }

  await Promise.all(runs);
  return Array.from(byUid.values()).slice(0, max);
}

/**
 * Searches users or candidates via indexed server API (100k+ scale), with seamless
 * Firestore indexed + local fallback so it never blocks or freezes the browser.
 */
export async function searchDirectoryPeople({
  type = 'candidates',
  query = '',
  limit = 15,
  localItems = [],
  signal = undefined,
} = {}) {
  const cleanQ = String(query || '').trim();
  const safeLimit = Math.max(1, Math.min(25, Number(limit) || 15));
  const localMatches = filterLocalFallback(localItems, cleanQ, safeLimit);

  // 1. Try scalable Worker server-side indexed search
  const base = resolveVideoApiBaseUrl();
  const user = auth?.currentUser;
  if (base && user && typeof user.getIdToken === 'function') {
    try {
      const token = await user.getIdToken();
      const qs = new URLSearchParams({
        type: type === 'users' ? 'users' : 'candidates',
        q: cleanQ,
        limit: String(safeLimit),
      });
      const resp = await fetch(`${base.replace(/\/+$/, '')}/api/admin/directory/search?${qs.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
        signal,
      });
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        if (data?.ok && Array.isArray(data.items)) {
          // Merge with localMatches so case-insensitive substring hits in local cache also surface cleanly
          const merged = new Map();
          for (const it of data.items) merged.set(it.uid, it);
          for (const it of localMatches) {
            if (!merged.has(it.uid)) merged.set(it.uid, it);
          }
          return {
            items: Array.from(merged.values()).slice(0, safeLimit),
            source: 'server_indexed',
          };
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      // Fall through cleanly to Firestore indexed fallback
    }
  }

  // 2. Direct Firestore indexed prefix fallback + local cache merge
  try {
    const fsHits = await searchFirestoreDirectFallback({ type, q: cleanQ, max: safeLimit });
    const merged = new Map();
    for (const it of fsHits) merged.set(it.uid, it);
    for (const it of localMatches) {
      if (!merged.has(it.uid)) merged.set(it.uid, it);
    }
    return {
      items: Array.from(merged.values()).slice(0, safeLimit),
      source: 'firestore_indexed',
    };
  } catch {
    return {
      items: localMatches,
      source: 'local_cache',
    };
  }
}
