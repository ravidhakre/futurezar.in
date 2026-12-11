/**
 * FutureZar — Development-Only Emulator Demo Candidate Seeder
 *
 * SAFETY GUARD:
 * - Hard-aborts unless BOTH FIREBASE_AUTH_EMULATOR_HOST and FIRESTORE_EMULATOR_HOST are set.
 * - NEVER connects to production Firebase or seeds production Firestore.
 * - Creates one synthetic fictional demo candidate strictly inside local Emulators.
 */

const PROJECT_ID = 'futurezar-b9ba2';
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const FIRESTORE_HOST = process.env.FIRESTORE_EMULATOR_HOST;

if (!AUTH_HOST || !FIRESTORE_HOST) {
  console.error(
    'ABORTED: Both FIREBASE_AUTH_EMULATOR_HOST and FIRESTORE_EMULATOR_HOST must be set. This script NEVER runs against production Firebase.'
  );
  process.exit(1);
}

if (!AUTH_HOST.startsWith('127.0.0.1') && !AUTH_HOST.startsWith('localhost')) {
  console.error('ABORTED: Auth emulator host must be localhost / 127.0.0.1.');
  process.exit(1);
}

if (!FIRESTORE_HOST.startsWith('127.0.0.1') && !FIRESTORE_HOST.startsWith('localhost')) {
  console.error('ABORTED: Firestore emulator host must be localhost / 127.0.0.1.');
  process.exit(1);
}

const DEMO_EMAIL = 'demo.candidate@futurezar-emulator.test';
const DEMO_PASSWORD = 'DemoCandidate#Emulator2026';

async function main() {
  const authBase = `http://${AUTH_HOST}`;
  const fsBase = `http://${FIRESTORE_HOST}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

  // 1. Create synthetic candidate in Auth Emulator (or sign in if already present)
  let uid = '';
  let idToken = '';

  const signUpRes = await fetch(
    `${authBase}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-emulator-api-key`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: DEMO_EMAIL,
        password: DEMO_PASSWORD,
        returnSecureToken: true,
      }),
    }
  );
  const signUpData = await signUpRes.json();

  if (signUpRes.ok) {
    uid = signUpData.localId;
    idToken = signUpData.idToken;
  } else if (signUpData?.error?.message === 'EMAIL_EXISTS') {
    const signInRes = await fetch(
      `${authBase}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-emulator-api-key`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: DEMO_EMAIL,
          password: DEMO_PASSWORD,
          returnSecureToken: true,
        }),
      }
    );
    const signInData = await signInRes.json();
    if (!signInRes.ok) throw new Error(`Emulator sign-in failed: ${JSON.stringify(signInData)}`);
    uid = signInData.localId;
    idToken = signInData.idToken;
  } else {
    throw new Error(`Emulator signup failed: ${JSON.stringify(signUpData)}`);
  }

  // 2. Mark emailVerified=true and assign candidate custom claim via Auth Emulator admin REST API
  await fetch(
    `${authBase}/identitytoolkit.googleapis.com/v1/projects/${PROJECT_ID}/accounts:update`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      },
      body: JSON.stringify({
        localId: uid,
        displayName: 'Aarav Kulkarni (DEMO)',
        emailVerified: true,
        customAttributes: JSON.stringify({ role: 'candidate' }),
      }),
    }
  );

  // 3. Seed synthetic candidate & isolated candidate_private documents into Firestore Emulator (owner token bypasses rules strictly in emulator)
  const fsHeaders = {
    'Content-Type': 'application/json',
    Authorization: 'Bearer owner',
  };

  await fetch(`${fsBase}/users/${uid}`, {
    method: 'PATCH',
    headers: fsHeaders,
    body: JSON.stringify({
      fields: {
        uid: { stringValue: uid },
        displayName: { stringValue: 'Aarav Kulkarni (DEMO)' },
        email: { stringValue: DEMO_EMAIL },
        mobile: { stringValue: '9820451290' },
        emailVerified: { booleanValue: true },
      },
    }),
  });

  await fetch(`${fsBase}/candidates/${uid}`, {
    method: 'PATCH',
    headers: fsHeaders,
    body: JSON.stringify({
      fields: {
        uid: { stringValue: uid },
        candidateCode: { stringValue: 'DEMO-CND-9001' },
        fullName: { stringValue: 'Aarav Kulkarni (DEMO)' },
        email: { stringValue: DEMO_EMAIL },
        mobile: { stringValue: '9820451290' },
        state: { stringValue: 'Maharashtra' },
        city: { stringValue: 'Pune' },
        pinCode: { stringValue: '411045' },
        education: { stringValue: 'Graduate (B.A / B.Sc / B.Com / B.Tech)' },
        workPreference: { stringValue: 'Hybrid (Both Home & Field)' },
        preferredIndustry: { stringValue: 'Household Activities' },
        lifecycleState: { stringValue: 'Work Active' },
        approvalStatus: { stringValue: 'approved' },
        kycStatus: { stringValue: 'approved' },
        agreementStatus: { stringValue: 'executed' },
        trainingStatus: { stringValue: 'completed' },
        termsAccepted: { booleanValue: true },
        isDemoRecord: { booleanValue: true },
        recordingDevice: {
          mapValue: {
            fields: {
              deviceType: { stringValue: 'Android' },
              brand: { stringValue: 'OnePlus' },
              model: { stringValue: 'OnePlus 13' },
              customModel: { stringValue: '' },
            },
          },
        },
      },
    }),
  });

  await fetch(`${fsBase}/candidate_private/${uid}`, {
    method: 'PATCH',
    headers: fsHeaders,
    body: JSON.stringify({
      fields: {
        uid: { stringValue: uid },
        kycStatus: { stringValue: 'Approved (DEMO)' },
        maskedIdNumber: { stringValue: 'XXXX-XXXX-4821' },
        bankName: { stringValue: 'Sample National Bank' },
        maskedAccountNumber: { stringValue: 'XXXXXX7842' },
        maskedUpiId: { stringValue: 'aarav***@demo-upi' },
        isDemoRecord: { booleanValue: true },
      },
    }),
  });

  console.log('Seeded synthetic DEMO candidate in LOCAL EMULATORS ONLY.');
  console.log(`  Email: ${DEMO_EMAIL}`);
  console.log(`  UID:   ${uid}`);
  console.log('  Claim: role=candidate, emailVerified=true');
}

main().catch((err) => {
  console.error('Seeder failed:', err.message);
  process.exit(1);
});
