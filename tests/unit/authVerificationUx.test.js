import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = process.cwd();

describe('Part A & Part B — Registration UX, Email Verification & Super Admin Bootstrap Checks', () => {
  it('removes all technical Firebase/Firestore/JSON payload details from CandidateRegistrationForm confirmation screen', () => {
    const content = fs.readFileSync(
      path.join(root, 'src/components/forms/CandidateRegistrationForm.jsx'),
      'utf8'
    );
    const enLocale = fs.readFileSync(
      path.join(root, 'src/i18n/locales/en.js'),
      'utf8'
    );
    expect(content).toContain("t('regVerifyTitle')");
    expect(content).toContain("t('regVerifyPendingBadge')");
    expect(content).toContain("t('regVerifyDesc')");
    expect(content).toContain("t('regResendLink')");
    expect(content).toContain(
      'Please check your inbox and spam folder. Once you verify your email address, you can sign in to your FutureZar account.'
    );
    expect(content).toContain('Back to Website');

    expect(enLocale).toContain('Verify Your Email Address');
    expect(enLocale).toContain('Email Verification Pending');
    expect(enLocale).toContain(
      "Your FutureZar account has been created successfully. We've sent a verification link to your registered email address. Please verify your email to activate your account and continue."
    );
    expect(enLocale).toContain('Resend Verification Email');

    expect(content).not.toContain('API-Ready Recording Device Payload');
    expect(content).not.toContain('Persistence Status');
    expect(content).not.toContain('Firebase Auth — Account Created');
    expect(content).not.toContain('Firebase Auth Emulator');
    expect(content).not.toContain('showPayloadJson');
  });

  it('provides a dedicated /verify-email handler that uses applyActionCode and never trusts client flags alone', () => {
    const page = fs.readFileSync(path.join(root, 'src/pages/auth/VerifyEmailPage.jsx'), 'utf8');
    const routes = fs.readFileSync(path.join(root, 'src/routes/AppRoutes.jsx'), 'utf8');
    const authLib = fs.readFileSync(path.join(root, 'src/lib/firebaseAuth.js'), 'utf8');

    expect(routes).toContain('path="/verify-email"');
    expect(page).toContain('verifyEmailActionCode');
    expect(page).toContain('Email Verified Successfully');
    expect(page).toContain(
      'Your email address has been verified successfully. You can now sign in to your FutureZar account.'
    );
    expect(page).toContain('Go to Login');
    expect(page).toContain('Verification Link Expired or Invalid');
    expect(authLib).toContain('applyActionCode');
    expect(authLib).toContain('/verify-email');
  });

  it('enforces email verification on LoginPage with resend & refresh controls', () => {
    const login = fs.readFileSync(path.join(root, 'src/pages/auth/LoginPage.jsx'), 'utf8');
    expect(login).toContain('if (!result.emailVerified)');
    expect(login).toContain('Resend Verification Email');
    expect(login).toContain('Verify Your Email Address to Continue');
    expect(login).toContain('resolveDefaultPortalForRole');
    expect(login).toContain('isRedirectAllowedForRole');
    expect(login).not.toContain('Firebase Authentication');
  });

  it('locks scripts/bootstrap-super-admin.mjs to futurezar-b9ba2 and srynmanagement@gmail.com with safety guards', () => {
    const script = fs.readFileSync(path.join(root, 'scripts/bootstrap-super-admin.mjs'), 'utf8');
    expect(script).toContain("const PROJECT_ID = 'futurezar-b9ba2';");
    expect(script).toContain("const TARGET_EMAIL = 'srynmanagement@gmail.com';");
    expect(script).toContain("const TARGET_ROLE = 'super_admin';");
    expect(script).toContain('SECURITY_BLOCK: GOOGLE_APPLICATION_CREDENTIALS points inside the Git repository');
    expect(script).toContain('if (!userRecord.emailVerified)');
    expect(script).toContain('...existingClaims');
    expect(script).toContain('--confirm-uid=');
    expect(script).toContain('setCustomUserClaims');
  });
});
