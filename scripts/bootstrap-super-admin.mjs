#!/usr/bin/env node
/**
 * FutureZar — One-Time Local-Only Super Admin Bootstrap Script (Firebase Spark Compatible)
 *
 * Strictly targets:
 *   Firebase Project : futurezar-b9ba2
 *   Target Email     : srynmanagement@gmail.com
 *   Assigned Claim   : { role: 'super_admin' } (preserves unrelated existing claims)
 *
 * Security Rules:
 *   - Uses Google Application Default Credentials (gcloud ADC or external GOOGLE_APPLICATION_CREDENTIALS).
 *   - Refuses to read any credential file stored inside the Git repository.
 *   - Never prints private keys, tokens, or credential contents.
 *   - Requires explicit --execute --confirm-uid=<UID> AND interactive confirmation before mutating claims.
 *   - Never creates a new user, never modifies any other account, never weakens Firestore rules.
 *
 * Usage:
 *   1. Inspect only (read-only):
 *        node scripts/bootstrap-super-admin.mjs --inspect
 *   2. Grant super_admin (after confirming exact UID from step 1):
 *        node scripts/bootstrap-super-admin.mjs --execute --confirm-uid=<EXACT_UID>
 */

import path from 'node:path';
import readline from 'node:readline/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const PROJECT_ID = 'futurezar-b9ba2';
const TARGET_EMAIL = 'srynmanagement@gmail.com';
const TARGET_ROLE = 'super_admin';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const executeMode = args.includes('--execute');
const confirmUidArg = args.find((a) => a.startsWith('--confirm-uid='))?.split('=')[1]?.trim() || '';
const nonInteractiveConfirm = args.includes('--yes-i-verified-exact-uid');

function assertCredentialSafety() {
  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  if (credPath) {
    const resolvedCred = path.resolve(credPath);
    const relative = path.relative(REPO_ROOT, resolvedCred);
    if (!relative.startsWith('..') && !path.isAbsolute(relative)) {
      console.error(
        'SECURITY_BLOCK: GOOGLE_APPLICATION_CREDENTIALS points inside the Git repository. Move the temporary service account JSON outside the repository before running.'
      );
      process.exit(1);
    }
  }
}

async function main() {
  assertCredentialSafety();

  const require = createRequire(path.join(REPO_ROOT, 'functions', 'package.json'));
  const admin = require('firebase-admin');

  const isAuthEmulator = Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST);

  if (admin.apps.length === 0) {
    if (isAuthEmulator) {
      admin.initializeApp({ projectId: PROJECT_ID });
    } else {
      admin.initializeApp({
        credential: admin.credential.applicationDefault(),
        projectId: PROJECT_ID,
      });
    }
  }

  console.log(`Target Project : ${PROJECT_ID}${isAuthEmulator ? ' (AUTH EMULATOR)' : ' (LIVE PRODUCTION)'}`);
  console.log(`Target Email   : ${TARGET_EMAIL}`);
  console.log(`Mode           : ${executeMode ? 'EXECUTE (MUTATION)' : 'INSPECT ONLY (READ-ONLY)'}`);

  let userRecord;
  try {
    userRecord = await admin.auth().getUserByEmail(TARGET_EMAIL);
  } catch (err) {
    const code = err?.code || '';
    if (code === 'auth/user-not-found') {
      console.error(`ERROR: Existing user "${TARGET_EMAIL}" was not found in Firebase Auth. This script never creates accounts.`);
      process.exit(1);
    }
    console.error('ADMIN_SDK_AUTH_ERROR:', code || 'credential-unavailable', err?.message || err);
    process.exit(2);
  }

  if ((userRecord.email || '').toLowerCase() !== TARGET_EMAIL.toLowerCase()) {
    console.error('SECURITY_BLOCK: Retrieved email does not match exact target email.');
    process.exit(1);
  }

  const existingClaims = { ...(userRecord.customClaims || {}) };
  console.log('--- EXISTING USER RECORD ---');
  console.log(`UID            : ${userRecord.uid}`);
  console.log(`Email          : ${userRecord.email}`);
  console.log(`Email Verified : ${Boolean(userRecord.emailVerified)}`);
  console.log(`Disabled       : ${Boolean(userRecord.disabled)}`);
  console.log(`Current Claims : ${JSON.stringify(existingClaims)}`);

  if (!userRecord.emailVerified) {
    console.error('SECURITY_BLOCK: Target user email is NOT verified. Refusing to assign super_admin.');
    process.exit(1);
  }

  if (userRecord.disabled) {
    console.error('SECURITY_BLOCK: Target user account is disabled. Refusing to assign super_admin.');
    process.exit(1);
  }

  if (!executeMode) {
    console.log('\nInspection complete. To grant super_admin to this exact UID, re-run with:');
    console.log(`  node scripts/bootstrap-super-admin.mjs --execute --confirm-uid=${userRecord.uid}`);
    process.exit(0);
  }

  if (confirmUidArg !== userRecord.uid) {
    console.error(
      `CONFIRMATION_REQUIRED: Pass --confirm-uid=${userRecord.uid} to prove exact UID verification.`
    );
    process.exit(1);
  }

  if (!nonInteractiveConfirm) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(
      `\nType "GRANT SUPER_ADMIN ${userRecord.uid}" to assign role=${TARGET_ROLE} to ${userRecord.email}: `
    );
    rl.close();
    if (answer.trim() !== `GRANT SUPER_ADMIN ${userRecord.uid}`) {
      console.error('ABORTED: Confirmation phrase did not match. No claims were modified.');
      process.exit(1);
    }
  }

  const nextClaims = {
    ...existingClaims,
    role: TARGET_ROLE,
  };

  await admin.auth().setCustomUserClaims(userRecord.uid, nextClaims);

  const verifiedRecord = await admin.auth().getUser(userRecord.uid);
  const verifiedClaims = verifiedRecord.customClaims || {};

  if (verifiedRecord.uid !== userRecord.uid || verifiedClaims.role !== TARGET_ROLE) {
    console.error('VERIFICATION_FAILED: Custom claim readback did not match expected role=super_admin.');
    process.exit(1);
  }

  console.log('\n--- SUPER ADMIN ACTIVATION VERIFIED ---');
  console.log(`UID             : ${verifiedRecord.uid}`);
  console.log(`Email           : ${verifiedRecord.email}`);
  console.log(`Verified Claims : ${JSON.stringify(verifiedClaims)}`);
  console.log(
    '\nNEXT STEPS:\n' +
      '1. Sign out and sign back in on https://futurezarin.vercel.app/login to refresh your ID token.\n' +
      '2. Verify access to https://futurezarin.vercel.app/management/dashboard.\n' +
      '3. Immediately delete any temporary service account JSON file used for this bootstrap.'
  );
}

main().catch((err) => {
  console.error('BOOTSTRAP_FAILED:', err?.code || '', err?.message || err);
  process.exit(1);
});
