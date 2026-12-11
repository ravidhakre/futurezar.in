# FutureZar — Local Development & Emulator Testing Guide

## 1. Prerequisites
- **Node.js:** v20+ (functions target Node 20)
- **Java JDK:** JDK 21+ (`JAVA_HOME` configured) for Firestore/Auth/Storage Emulators
- **Firebase CLI:** Installed locally in `node_modules` (`npx.cmd firebase` on Windows PowerShell)

## 2. Environment Variables (Names Only — Never Commit `.env.local` or `.secret.local`)
- Frontend `.env.local` (Git-ignored): `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, `VITE_FIREBASE_STORAGE_BUCKET`, `VITE_FIREBASE_MESSAGING_SENDER_ID`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MEASUREMENT_ID`, `VITE_USE_FIREBASE_EMULATORS`.
- Local Emulator Functions Secrets (`functions/.secret.local`, Git-ignored, or ephemeral test env):
  - `AGREEMENT_OTP_HMAC_PEPPER` (random >= 32-char string)
  - `AGREEMENT_OTP_EMULATOR_TEST_MODE=true` (automated emulator tests only)
  - `BANK_KMS_EMULATOR_KEK` (random >= 32-char string for local AES-256-GCM emulator wrapper)
  - `BANK_KMS_EMULATOR_TEST_MODE=true` (automated emulator tests only)

## 3. Running Locally (Windows PowerShell)
- **Dev Server:** `npm.cmd run dev` (opens on `http://localhost:5173`)
- **Frontend Unit Tests:** `npm.cmd run test:unit`
- **Functions Strict TypeScript Build:** `npm.cmd --prefix functions run build`
- **Functions Unit Tests:** `npm.cmd --prefix functions test`
- **Frontend Production Build:** `npm.cmd run build` (outputs static bundle to `dist/` for cPanel deployment)
- **Full Firebase Emulator Suite:** Run with `npx.cmd firebase emulators:exec --only auth,firestore,storage,functions --project futurezar-b9ba2 "npx.cmd vitest run --fileParallelism=false ..."` with ephemeral runtime-generated `AGREEMENT_OTP_HMAC_PEPPER` and `BANK_KMS_EMULATOR_KEK`.
