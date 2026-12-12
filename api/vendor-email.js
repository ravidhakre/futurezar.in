/**
 * FutureZar — Secure Server-Side Official Email Delivery Endpoint (Vercel Serverless Function)
 *
 * Route: /api/vendor-email
 * Official Sender: FutureZar Operations <admin@futurezar.ai>
 *
 * Security Invariants:
 * 1. Runs strictly server-side on Vercel (compatible with Firebase Spark Free Plan).
 * 2. Zero secrets in frontend code, Firestore, or VITE_* public env vars.
 * 3. Verifies Firebase Auth ID Token cryptographically against Google's official X.509 certs.
 *    - `approved`, `rejected`, `additional_info` REQUIRE verified `role === 'super_admin'`.
 *    - `application_received` REQUIRES authenticated applicant whose token email matches `to`.
 * 4. Fails closed honestly: NEVER reports `delivered: true` unless an actual server-side
 *    SMTP (`SMTP_HOST` + `SMTP_USER` + `SMTP_PASS`) or Resend (`RESEND_API_KEY`) provider
 *    confirms delivery with a real message ID.
 */

import crypto from 'node:crypto';
import {
  OFFICIAL_SENDER_EMAIL,
  OFFICIAL_SENDER_HEADER,
  OFFICIAL_SENDER_NAME,
  buildVendorEmailMessage,
} from '../src/services/vendorEmailTemplates.js';

const FIREBASE_PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'futurezar-b9ba2';
const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedCerts = null;
let cachedCertsExpiryMs = 0;

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

async function getGoogleCerts() {
  const now = Date.now();
  if (cachedCerts && now < cachedCertsExpiryMs) {
    return cachedCerts;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) {
    throw new Error(`Unable to fetch Firebase public signing certificates (HTTP ${resp.status}).`);
  }
  const cacheHeader = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheHeader.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 300;
  cachedCerts = await resp.json();
  cachedCertsExpiryMs = now + maxAgeSec * 1000;
  return cachedCerts;
}

export async function verifyFirebaseIdToken(idToken) {
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('Missing Firebase Authorization Bearer token.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }

  const [headerB64, payloadB64, signatureB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8'));
  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Firebase token algorithm.');
  }

  const certs = await getGoogleCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error('Signing certificate not found for Firebase token kid.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signatureValid = verifier.verify(cert, base64UrlDecode(signatureB64));
  if (!signatureValid) {
    throw new Error('Invalid Firebase ID token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
  if (payload.aud !== FIREBASE_PROJECT_ID) throw new Error('Invalid Firebase token audience.');
  if (payload.iss !== expectedIssuer) throw new Error('Invalid Firebase token issuer.');
  if (typeof payload.sub !== 'string' || !payload.sub) throw new Error('Invalid Firebase token subject.');
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) throw new Error('Firebase token has expired.');
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) throw new Error('Firebase token issued in the future.');

  return payload;
}

function getEmailProviderConfig() {
  const smtpHost = (process.env.SMTP_HOST || '').trim();
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  const smtpPort = Number(process.env.SMTP_PORT || 465);
  const smtpSecure = process.env.SMTP_SECURE !== undefined
    ? String(process.env.SMTP_SECURE).toLowerCase() === 'true'
    : smtpPort === 465;

  if (smtpHost && smtpUser && smtpPass) {
    return {
      configured: true,
      provider: 'smtp',
      smtp: { host: smtpHost, port: smtpPort, secure: smtpSecure, user: smtpUser, pass: smtpPass },
    };
  }

  const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
  if (resendApiKey) {
    return {
      configured: true,
      provider: 'resend',
      resendApiKey,
    };
  }

  return {
    configured: false,
    provider: 'none',
  };
}

async function sendViaSmtp(smtp, { from, to, subject, text, html }) {
  const nodemailerModule = await import('nodemailer');
  const nodemailer = nodemailerModule.default || nodemailerModule;
  const transporter = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: {
      user: smtp.user,
      pass: smtp.pass,
    },
  });

  const info = await transporter.sendMail({
    from,
    to,
    replyTo: OFFICIAL_SENDER_EMAIL,
    subject,
    text,
    html,
  });

  return {
    provider: 'smtp',
    messageId: info?.messageId || null,
  };
}

async function sendViaResend(apiKey, { from, to, subject, text, html }) {
  const resp = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from,
      to: [to],
      reply_to: OFFICIAL_SENDER_EMAIL,
      subject,
      text,
      html,
    }),
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.id) {
    const errMsg = data?.message || data?.error || `Resend HTTP ${resp.status}`;
    throw new Error(String(errMsg));
  }

  return {
    provider: 'resend',
    messageId: data.id,
  };
}

export default async function handler(req, res) {
  // GET: Safe non-secret configuration diagnostic
  if (req.method === 'GET') {
    const cfg = getEmailProviderConfig();
    return res.status(200).json({
      ok: true,
      configured: cfg.configured,
      provider: cfg.provider,
      senderName: OFFICIAL_SENDER_NAME,
      senderEmail: OFFICIAL_SENDER_EMAIL,
      missingConfiguration: cfg.configured
        ? []
        : ['SMTP_HOST + SMTP_PORT + SMTP_USER + SMTP_PASS (Hostinger) OR RESEND_API_KEY in Vercel Server Environment Variables'],
    });
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ ok: false, delivered: false, status: 'METHOD_NOT_ALLOWED', message: 'Use POST.' });
  }

  // 1. Authenticate caller via verified Firebase ID token
  const authHeader = String(req.headers.authorization || '');
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) {
    return res.status(401).json({
      ok: false,
      delivered: false,
      status: 'UNAUTHENTICATED',
      message: 'Valid Firebase Authorization Bearer token is required.',
    });
  }

  let claims;
  try {
    claims = await verifyFirebaseIdToken(match[1].trim());
  } catch (err) {
    return res.status(401).json({
      ok: false,
      delivered: false,
      status: 'INVALID_TOKEN',
      message: err?.message || 'Unable to verify Firebase ID token.',
    });
  }

  const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
  const template = String(body.template || '').trim();
  const to = String(body.to || '').trim().toLowerCase();

  if (!to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) {
    return res.status(400).json({
      ok: false,
      delivered: false,
      status: 'INVALID_RECIPIENT',
      message: 'A valid recipient email address is required.',
    });
  }

  const callerRole = String(claims.role || '').trim().toLowerCase();
  const callerEmail = String(claims.email || '').trim().toLowerCase();

  // 2. Enforce strict server-side authorization per template
  if (['approved', 'rejected', 'additional_info'].includes(template)) {
    if (callerRole !== 'super_admin') {
      return res.status(403).json({
        ok: false,
        delivered: false,
        status: 'FORBIDDEN',
        message: 'Only a verified Super Admin (role === super_admin) may send approval or rejection notifications.',
      });
    }
  } else if (template === 'application_received') {
    if (callerRole !== 'super_admin' && callerEmail !== to) {
      return res.status(403).json({
        ok: false,
        delivered: false,
        status: 'FORBIDDEN',
        message: 'Applicant confirmation emails can only be sent to your own authenticated email address.',
      });
    }
  } else {
    return res.status(400).json({
      ok: false,
      delivered: false,
      status: 'INVALID_TEMPLATE',
      message: 'Unsupported vendor email template.',
    });
  }

  // 3. Build official email content from FutureZar Operations <admin@futurezar.ai>
  const message = buildVendorEmailMessage(template, {
    ...body.data,
    appOrigin: body.data?.appOrigin || `https://${req.headers.host || 'futurezarin.vercel.app'}`,
  });

  // 4. Check server-side provider configuration — fail closed honestly if unconfigured
  const cfg = getEmailProviderConfig();
  if (!cfg.configured) {
    return res.status(200).json({
      ok: false,
      delivered: false,
      status: 'PROVIDER_NOT_CONFIGURED',
      provider: 'none',
      sender: OFFICIAL_SENDER_HEADER,
      subject: message.subject,
      message:
        'Official email provider credentials are not configured in Vercel Server Environment Variables yet. Add Hostinger SMTP (SMTP_HOST=smtp.hostinger.com, SMTP_PORT=465, SMTP_USER=admin@futurezar.ai, SMTP_PASS) or RESEND_API_KEY in Vercel Project Settings (Production). No email was sent.',
    });
  }

  // 5. Execute actual server-side email delivery
  try {
    const result =
      cfg.provider === 'smtp'
        ? await sendViaSmtp(cfg.smtp, { from: message.from, to, subject: message.subject, text: message.text, html: message.html })
        : await sendViaResend(cfg.resendApiKey, { from: message.from, to, subject: message.subject, text: message.text, html: message.html });

    return res.status(200).json({
      ok: true,
      delivered: true,
      status: 'SENT',
      provider: result.provider,
      messageId: result.messageId,
      sender: OFFICIAL_SENDER_HEADER,
      subject: message.subject,
      message: `Official email confirmed delivered by ${result.provider.toUpperCase()} from ${OFFICIAL_SENDER_EMAIL}.`,
    });
  } catch (err) {
    return res.status(502).json({
      ok: false,
      delivered: false,
      status: 'DELIVERY_FAILED',
      provider: cfg.provider,
      sender: OFFICIAL_SENDER_HEADER,
      subject: message.subject,
      message: `Email provider rejected delivery: ${err?.message || 'Unknown transport error'}.`,
    });
  }
}
