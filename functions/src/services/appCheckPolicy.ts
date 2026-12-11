import type { CallableOptions } from 'firebase-functions/v2/https';
import { isLocalEmulatorRuntime } from '../domain/kycDomain';

/**
 * FutureZar App Check Enforcement Policy.
 * - In local Firebase Emulators, App Check is automatically bypassed for automated testing.
 * - In production, setting `FIREBASE_ENFORCE_APP_CHECK=true` enforces valid Firebase App Check
 *   attestation tokens (reCAPTCHA Enterprise / Play Integrity / DeviceCheck) on all sensitive
 *   Cloud Functions v2 callables.
 */
export function buildSecureCallableOptions(
  options: CallableOptions = {},
  env: NodeJS.ProcessEnv = process.env
): CallableOptions {
  const enforceAppCheck =
    !isLocalEmulatorRuntime(env) && env.FIREBASE_ENFORCE_APP_CHECK === 'true';

  return {
    ...options,
    enforceAppCheck,
  };
}
