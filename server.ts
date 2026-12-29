import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const FIREBASE_PROJECT_ID = 'nissa-57f85';
const MASTER_ADMIN_EMAILS = new Set(['org.nissa@gmail.com', 'orgnissa@gmail.com']);
const DEFAULT_BASIC_PRICE_ARS = 5000;
const DEFAULT_PRO_PRICE_ARS = 12000;
const SUBSCRIPTION_DURATION_MS = 30 * 24 * 60 * 60 * 1000;
const STORE_ID_REGEX = /^[a-zA-Z0-9_-]{3,100}$/;
const PAYMENT_ID_REGEX = /^\d{1,30}$/;

const BASE_ALLOWED_ORIGINS = [
  'https://nissa-21.github.io',
  'https://n-food.com.ar',
  'https://www.n-food.com.ar',
  'https://n-food.ar',
  'https://www.n-food.ar',
  'https://ais-dev-rmyxizqwqbbjzjlq66cwd6-613644942263.us-east1.run.app',
  'https://ais-pre-rmyxizqwqbbjzjlq66cwd6-613644942263.us-east1.run.app'
];

function getAllowedOrigins(): Set<string> {
  const set = new Set<string>(BASE_ALLOWED_ORIGINS);
  const appUrl = (process.env.APP_URL || '').trim();
  if (appUrl) {
    try {
      set.add(new URL(appUrl).origin);
    } catch {
      // ignore invalid URL
    }
  }
  const publicApiUrl = (process.env.PUBLIC_API_URL || '').trim();
  if (publicApiUrl) {
    try {
      set.add(new URL(publicApiUrl).origin);
    } catch {
      // ignore invalid URL
    }
  }
  const extras = (process.env.ALLOWED_FRONTEND_ORIGINS || '').split(',');
  for (const item of extras) {
    const clean = item.trim();
    if (!clean) continue;
    try {
      set.add(new URL(clean).origin);
    } catch {
      // ignore invalid origin
    }
  }
  return set;
}

function isOriginAllowed(origin: string | undefined): boolean {
  if (!origin) return false;
  if (getAllowedOrigins().has(origin)) return true;
  if (process.env.NODE_ENV !== 'production') {
    try {
      const parsed = new URL(origin);
      if (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

function normalizeEmail(raw: string | null | undefined): string {
  const clean = (raw || '').trim().toLowerCase();
  const parts = clean.split('@');
  if (parts.length !== 2) return clean;
  const local = parts[0];
  const domain = parts[1];
  if (domain === 'gmail.com' || domain === 'googlemail.com') {
    return `${local.replace(/\./g, '')}@gmail.com`;
  }
  return clean;
}

function base64UrlEncode(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): Buffer {
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, 'base64');
}

function getSigningSecret(): string {
  return (process.env.MERCADOPAGO_WEBHOOK_SECRET || process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim();
}

interface ExternalRefPayload {
  storeId: string;
  targetPlan: 'basic' | 'pro';
  amount: number;
  uid: string;
  ts: number;
}

function signExternalReference(payload: ExternalRefPayload): string {
  const secret = getSigningSecret();
  if (!secret) throw new Error('missing-signing-secret');
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = base64UrlEncode(crypto.createHmac('sha256', secret).update(encoded).digest());
  return `v1.${encoded}.${sig}`;
}

function verifyExternalReference(ref: string | undefined | null): ExternalRefPayload | null {
  if (!ref || typeof ref !== 'string') return null;
  const secret = getSigningSecret();
  if (!secret) return null;
  const parts = ref.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const encoded = parts[1];
  const providedSig = parts[2];
  const expectedSig = base64UrlEncode(crypto.createHmac('sha256', secret).update(encoded).digest());
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return null;
  }
  try {
    const parsed = JSON.parse(base64UrlDecode(encoded).toString('utf8')) as Partial<ExternalRefPayload>;
    if (
      !parsed ||
      typeof parsed.storeId !== 'string' ||
      !STORE_ID_REGEX.test(parsed.storeId) ||
      (parsed.targetPlan !== 'basic' && parsed.targetPlan !== 'pro') ||
      typeof parsed.amount !== 'number' ||
      !Number.isFinite(parsed.amount) ||
      parsed.amount <= 0 ||
      typeof parsed.uid !== 'string' ||
      typeof parsed.ts !== 'number'
    ) {
      return null;
    }
    return {
      storeId: parsed.storeId,
      targetPlan: parsed.targetPlan,
      amount: Math.round(parsed.amount),
      uid: parsed.uid,
      ts: parsed.ts
    };
  } catch {
    return null;
  }
}

// ---- Firebase ID Token verification via Google X.509 certs ----
let certCache: { certs: Record<string, string>; expiresAt: number } = { certs: {}, expiresAt: 0 };

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (certCache.expiresAt > now && Object.keys(certCache.certs).length > 0) {
    return certCache.certs;
  }
  const resp = await fetch('https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com');
  if (!resp.ok) {
    throw new Error('Could not fetch Firebase Auth certificates');
  }
  const cc = resp.headers.get('cache-control') || '';
  const match = cc.match(/max-age=(\d+)/i);
  const maxAgeMs = match ? Math.min(Number(match[1]) * 1000, 6 * 60 * 60 * 1000) : 60 * 60 * 1000;
  const certs = (await resp.json()) as Record<string, string>;
  certCache = { certs, expiresAt: now + maxAgeMs };
  return certs;
}

interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  isGoogle: boolean;
}

async function verifyFirebaseIdToken(authHeader: string | undefined): Promise<VerifiedFirebaseUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const segments = token.split('.');
  if (segments.length !== 3) return null;

  try {
    const header = JSON.parse(base64UrlDecode(segments[0]).toString('utf8')) as { alg?: string; kid?: string };
    if (header.alg !== 'RS256' || typeof header.kid !== 'string') return null;

    const certs = await getFirebasePublicCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${segments[0]}.${segments[1]}`);
    verifier.end();
    const isValidSig = verifier.verify(cert, base64UrlDecode(segments[2]));
    if (!isValidSig) return null;

    const payload = JSON.parse(base64UrlDecode(segments[1]).toString('utf8')) as {
      aud?: string;
      iss?: string;
      exp?: number;
      iat?: number;
      sub?: string;
      email?: string;
      email_verified?: boolean;
      firebase?: { sign_in_provider?: string; identities?: Record<string, unknown> };
    };

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (!payload.sub || typeof payload.sub !== 'string') return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

    const provider = payload.firebase?.sign_in_provider || '';
    const hasGoogleIdentity = Boolean(
      provider === 'google.com' ||
      (payload.firebase?.identities && 'google.com' in payload.firebase.identities)
    );

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '',
      emailVerified: Boolean(payload.email_verified),
      isGoogle: hasGoogleIdentity
    };
  } catch {
    return null;
  }
}

// ---- Firestore Service Account REST client (zero extra deps) ----
interface ServiceAccountCreds {
  client_email: string;
  private_key: string;
  project_id?: string;
  token_uri?: string;
}

function getServiceAccount(): ServiceAccountCreds | null {
  const raw = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ServiceAccountCreds>;
    if (!parsed.client_email || !parsed.private_key) return null;
    return {
      client_email: parsed.client_email,
      private_key: parsed.private_key.replace(/\\n/g, '\n'),
      project_id: parsed.project_id || FIREBASE_PROJECT_ID,
      token_uri: parsed.token_uri || 'https://oauth2.googleapis.com/token'
    };
  } catch {
    return null;
  }
}

let googleTokenCache: { accessToken: string; expiresAt: number } = { accessToken: '', expiresAt: 0 };

async function getFirestoreAccessToken(): Promise<string> {
  const now = Date.now();
  if (googleTokenCache.accessToken && googleTokenCache.expiresAt > now + 60_000) {
    return googleTokenCache.accessToken;
  }
  const sa = getServiceAccount();
  if (!sa) throw new Error('missing-service-account');

  const nowSec = Math.floor(now / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: sa.token_uri,
      iat: nowSec,
      exp: nowSec + 3600
    })
  );
  const unsigned = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  signer.end();
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const jwt = `${unsigned}.${signature}`;

  const resp = await fetch(sa.token_uri || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt
    }).toString()
  });

  if (!resp.ok) {
    throw new Error('Could not obtain Google OAuth token for Firestore');
  }
  const data = (await resp.json()) as { access_token: string; expires_in?: number };
  const ttlMs = (data.expires_in || 3600) * 1000;
  googleTokenCache = { accessToken: data.access_token, expiresAt: now + ttlMs };
  return data.access_token;
}

type FirestoreValue = {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
};

function readFsString(fields: Record<string, FirestoreValue> | undefined, key: string): string {
  const v = fields?.[key];
  return typeof v?.stringValue === 'string' ? v.stringValue : '';
}

function readFsNumber(fields: Record<string, FirestoreValue> | undefined, key: string): number | null {
  const v = fields?.[key];
  if (typeof v?.doubleValue === 'number' && Number.isFinite(v.doubleValue)) return v.doubleValue;
  if (typeof v?.integerValue === 'string') {
    const n = Number(v.integerValue);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function firestoreDocBase(): string {
  const sa = getServiceAccount();
  const projectId = sa?.project_id || FIREBASE_PROJECT_ID;
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents`;
}

async function getFirestoreDocAdmin(collectionName: string, docId: string): Promise<Record<string, FirestoreValue> | null> {
  const accessToken = await getFirestoreAccessToken();
  const url = `${firestoreDocBase()}/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}`;
  const resp = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`Firestore read failed (${resp.status})`);
  }
  const json = (await resp.json()) as { fields?: Record<string, FirestoreValue> };
  return json.fields || {};
}

async function patchStoreSubscriptionAdmin(
  storeId: string,
  updates: {
    plan: 'paid' | 'pro';
    status: 'active';
    subscriptionPaidAt: number;
    subscriptionExpiresAt: number;
    lastPaymentId: string;
  }
): Promise<void> {
  const accessToken = await getFirestoreAccessToken();
  const params = new URLSearchParams();
  for (const key of Object.keys(updates)) {
    params.append('updateMask.fieldPaths', key);
  }
  const url = `${firestoreDocBase()}/stores/${encodeURIComponent(storeId)}?${params.toString()}`;
  const resp = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      fields: {
        plan: { stringValue: updates.plan },
        status: { stringValue: updates.status },
        subscriptionPaidAt: { integerValue: String(Math.round(updates.subscriptionPaidAt)) },
        subscriptionExpiresAt: { integerValue: String(Math.round(updates.subscriptionExpiresAt)) },
        lastPaymentId: { stringValue: updates.lastPaymentId }
      }
    })
  });
  if (!resp.ok) {
    throw new Error(`Firestore update failed (${resp.status})`);
  }
}

async function readAuthoritativePlanPrices(): Promise<{ basicPrice: number; proPrice: number }> {
  try {
    const fields = await getFirestoreDocAdmin('settings', 'landing');
    const basic = readFsNumber(fields || undefined, 'monthlyPrice');
    const pro = readFsNumber(fields || undefined, 'proMonthlyPrice');
    return {
      basicPrice: basic !== null && basic >= 100 && basic <= 10_000_000 ? Math.round(basic) : DEFAULT_BASIC_PRICE_ARS,
      proPrice: pro !== null && pro >= 100 && pro <= 10_000_000 ? Math.round(pro) : DEFAULT_PRO_PRICE_ARS
    };
  } catch {
    return { basicPrice: DEFAULT_BASIC_PRICE_ARS, proPrice: DEFAULT_PRO_PRICE_ARS };
  }
}

function userCanManageStore(user: VerifiedFirebaseUser, storeFields: Record<string, FirestoreValue>): boolean {
  const normEmail = normalizeEmail(user.email);
  if (normEmail && MASTER_ADMIN_EMAILS.has(normEmail) && (user.emailVerified || user.isGoogle)) {
    return true;
  }
  const ownerUid = readFsString(storeFields, 'ownerUid');
  if (ownerUid && ownerUid === user.uid) return true;
  const ownerEmail = normalizeEmail(readFsString(storeFields, 'ownerEmail'));
  if (ownerEmail && normEmail && ownerEmail === normEmail && (user.emailVerified || user.isGoogle)) {
    return true;
  }
  return false;
}

interface MpPaymentResponse {
  id?: number | string;
  status?: string;
  currency_id?: string;
  transaction_amount?: number;
  external_reference?: string;
}

async function fetchMercadoPagoPayment(paymentId: string): Promise<MpPaymentResponse | null> {
  const accessToken = (process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim();
  if (!accessToken) throw new Error('missing-mp-token');
  const resp = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (resp.status === 404) return null;
  if (!resp.ok) {
    throw new Error(`Mercado Pago API error (${resp.status})`);
  }
  return (await resp.json()) as MpPaymentResponse;
}

async function applyVerifiedPaymentUpgrade(
  paymentId: string,
  expectedCaller?: VerifiedFirebaseUser
): Promise<{
  ok: boolean;
  upgraded: boolean;
  alreadyProcessed?: boolean;
  reason?: string;
  storeId?: string;
  plan?: 'paid' | 'pro';
  subscriptionExpiresAt?: number;
}> {
  if (!PAYMENT_ID_REGEX.test(paymentId)) {
    return { ok: false, upgraded: false, reason: 'invalid-payment-id' };
  }

  const payment = await fetchMercadoPagoPayment(paymentId);
  if (!payment) {
    return { ok: false, upgraded: false, reason: 'payment-not-found' };
  }
  if (payment.status !== 'approved') {
    return { ok: true, upgraded: false, reason: `status-${payment.status || 'unknown'}` };
  }
  if (payment.currency_id !== 'ARS') {
    return { ok: false, upgraded: false, reason: 'invalid-currency' };
  }

  const refPayload = verifyExternalReference(payment.external_reference);
  if (!refPayload) {
    return { ok: false, upgraded: false, reason: 'invalid-external-reference' };
  }

  const paidAmount = Number(payment.transaction_amount || 0);
  if (!Number.isFinite(paidAmount) || paidAmount < refPayload.amount) {
    return { ok: false, upgraded: false, reason: 'insufficient-amount' };
  }

  const storeFields = await getFirestoreDocAdmin('stores', refPayload.storeId);
  if (!storeFields) {
    return { ok: false, upgraded: false, reason: 'store-not-found' };
  }

  if (expectedCaller && !userCanManageStore(expectedCaller, storeFields)) {
    return { ok: false, upgraded: false, reason: 'forbidden' };
  }

  const canonicalPaymentId = String(payment.id || paymentId);
  const lastPaymentId = readFsString(storeFields, 'lastPaymentId');
  const currentPlan = readFsString(storeFields, 'plan');
  const currentExpiresAt = readFsNumber(storeFields, 'subscriptionExpiresAt') || 0;

  if (lastPaymentId === canonicalPaymentId) {
    return {
      ok: true,
      upgraded: true,
      alreadyProcessed: true,
      storeId: refPayload.storeId,
      plan: currentPlan === 'pro' ? 'pro' : 'paid',
      subscriptionExpiresAt: currentExpiresAt || undefined
    };
  }

  const now = Date.now();
  const baseTime = currentExpiresAt > now ? currentExpiresAt : now;
  const newExpiresAt = baseTime + SUBSCRIPTION_DURATION_MS;
  const targetFirestorePlan: 'paid' | 'pro' = refPayload.targetPlan === 'pro' ? 'pro' : 'paid';

  await patchStoreSubscriptionAdmin(refPayload.storeId, {
    plan: targetFirestorePlan,
    status: 'active',
    subscriptionPaidAt: now,
    subscriptionExpiresAt: newExpiresAt,
    lastPaymentId: canonicalPaymentId
  });

  return {
    ok: true,
    upgraded: true,
    storeId: refPayload.storeId,
    plan: targetFirestorePlan,
    subscriptionExpiresAt: newExpiresAt
  };
}

function verifyMercadoPagoWebhookSignature(req: Request, dataId: string): boolean {
  const secret = (process.env.MERCADOPAGO_WEBHOOK_SECRET || '').trim();
  if (!secret) return true; // signature check optional when secret not configured; payment is always re-fetched from MP API
  const sigHeader = String(req.headers['x-signature'] || '');
  const reqIdHeader = String(req.headers['x-request-id'] || '');
  if (!sigHeader) return false;

  const kv: Record<string, string> = {};
  for (const part of sigHeader.split(',')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    kv[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  const ts = kv.ts || '';
  const v1 = kv.v1 || '';
  if (!ts || !v1) return false;

  const manifestParts: string[] = [];
  if (dataId) manifestParts.push(`id:${dataId.toLowerCase()};`);
  if (reqIdHeader) manifestParts.push(`request-id:${reqIdHeader};`);
  if (ts) manifestParts.push(`ts:${ts};`);
  const manifest = manifestParts.join('');

  const expected = crypto.createHmac('sha256', secret).update(manifest).digest('hex');
  const a = Buffer.from(v1.toLowerCase(), 'utf8');
  const b = Buffer.from(expected.toLowerCase(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function resolveSafeReturnBase(rawReturnUrl: string | undefined, req: Request): string {
  if (rawReturnUrl && typeof rawReturnUrl === 'string') {
    try {
      const parsed = new URL(rawReturnUrl);
      if ((parsed.protocol === 'https:' || parsed.protocol === 'http:') && isOriginAllowed(parsed.origin)) {
        const cleanPath = parsed.pathname.replace(/\/+$/, '');
        return `${parsed.origin}${cleanPath}`;
      }
    } catch {
      // fall through
    }
  }
  const appUrl = (process.env.APP_URL || '').trim();
  if (appUrl) {
    try {
      const parsed = new URL(appUrl);
      return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
    } catch {
      // fall through
    }
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
  return `${proto}://${host}`;
}

function resolvePublicApiBaseUrl(req: Request): string {
  const configured = (process.env.PUBLIC_API_URL || process.env.APP_URL || '').trim();
  if (configured) {
    try {
      const parsed = new URL(configured);
      if (parsed.protocol === 'https:') {
        return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
      }
    } catch {
      // fall through
    }
  }
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (proto === 'https' && host) {
    return `https://${host}`;
  }
  return '';
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  // Strict origin allowlist CORS for /api/* (never wildcard on authenticated routes)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin && isOriginAllowed(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Public non-secret billing configuration status
  app.get('/api/mercadopago/status', (_req: Request, res: Response) => {
    const hasMpToken = Boolean((process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim());
    const hasServiceAccount = Boolean(getServiceAccount());
    res.json({
      configured: hasMpToken && hasServiceAccount,
      hasMpToken,
      hasServiceAccount,
      mode: 'checkout_pro'
    });
  });

  // Create Mercado Pago Checkout Pro preference for a store subscription upgrade
  app.post('/api/mercadopago/create-subscription', async (req: Request, res: Response) => {
    const accessToken = (process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim();
    if (!accessToken) {
      res.status(503).json({
        error: 'Falta configurar MERCADOPAGO_ACCESS_TOKEN en las variables secretas del servidor.'
      });
      return;
    }
    if (!getServiceAccount()) {
      res.status(503).json({
        error: 'Falta configurar FIREBASE_SERVICE_ACCOUNT_JSON en el servidor para activar el plan automáticamente al cobrar.'
      });
      return;
    }

    const user = await verifyFirebaseIdToken(req.headers.authorization);
    if (!user) {
      res.status(401).json({ error: 'Inicia sesión con tu cuenta de Google para continuar.' });
      return;
    }

    const body = (req.body || {}) as {
      storeId?: unknown;
      targetPlan?: unknown;
      returnUrl?: unknown;
    };
    const storeId = typeof body.storeId === 'string' ? body.storeId.trim() : '';
    const targetPlan = body.targetPlan === 'pro' ? 'pro' : body.targetPlan === 'basic' ? 'basic' : null;
    const rawReturnUrl = typeof body.returnUrl === 'string' ? body.returnUrl : undefined;

    if (!STORE_ID_REGEX.test(storeId) || !targetPlan) {
      res.status(400).json({ error: 'Datos de suscripción inválidos.' });
      return;
    }

    try {
      const storeFields = await getFirestoreDocAdmin('stores', storeId);
      if (!storeFields) {
        res.status(404).json({ error: 'No se encontró el local.' });
        return;
      }
      if (!userCanManageStore(user, storeFields)) {
        res.status(403).json({ error: 'No tienes permisos para gestionar la suscripción de este local.' });
        return;
      }

      const storeName = readFsString(storeFields, 'name') || 'Tu local';
      const prices = await readAuthoritativePlanPrices();
      const amount = targetPlan === 'pro' ? prices.proPrice : prices.basicPrice;
      const planLabel = targetPlan === 'pro' ? 'Plan Completo (con Mercado Pago)' : 'Plan Básico';

      const externalReference = signExternalReference({
        storeId,
        targetPlan,
        amount,
        uid: user.uid,
        ts: Date.now()
      });

      const returnBase = resolveSafeReturnBase(rawReturnUrl, req);
      const separator = returnBase.includes('?') ? '&' : '?';
      const backUrls = {
        success: `${returnBase}${separator}mp_status=approved&store_id=${encodeURIComponent(storeId)}&plan=${targetPlan}`,
        pending: `${returnBase}${separator}mp_status=pending&store_id=${encodeURIComponent(storeId)}&plan=${targetPlan}`,
        failure: `${returnBase}${separator}mp_status=failure&store_id=${encodeURIComponent(storeId)}&plan=${targetPlan}`
      };

      const apiBase = resolvePublicApiBaseUrl(req);
      const preferenceBody: Record<string, unknown> = {
        items: [
          {
            id: `nfood-${targetPlan}`,
            title: `N-Food · ${planLabel} — ${storeName} (30 días)`,
            quantity: 1,
            currency_id: 'ARS',
            unit_price: amount
          }
        ],
        payer: user.email ? { email: user.email } : undefined,
        external_reference: externalReference,
        back_urls: backUrls,
        statement_descriptor: 'N-FOOD'
      };
      if (backUrls.success.startsWith('https://')) {
        preferenceBody.auto_return = 'approved';
      }
      if (apiBase.startsWith('https://')) {
        preferenceBody.notification_url = `${apiBase}/api/mercadopago/webhook`;
      }

      const mpResp = await fetch('https://api.mercadopago.com/checkout/preferences', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(preferenceBody)
      });

      if (!mpResp.ok) {
        res.status(502).json({
          error: 'No se pudo iniciar Checkout Pro en Mercado Pago. Verifica que tu Access Token sea válido.'
        });
        return;
      }

      const pref = (await mpResp.json()) as {
        id?: string;
        init_point?: string;
        sandbox_init_point?: string;
      };

      const checkoutUrl = pref.init_point || pref.sandbox_init_point || '';
      if (!checkoutUrl.startsWith('https://')) {
        res.status(502).json({ error: 'Mercado Pago no devolvió un enlace de pago válido.' });
        return;
      }

      res.json({
        preferenceId: pref.id || '',
        initPoint: pref.init_point || '',
        sandboxInitPoint: pref.sandbox_init_point || '',
        amount,
        planLabel
      });
    } catch {
      res.status(500).json({
        error: 'Ocurrió un error al preparar el pago con Mercado Pago.'
      });
    }
  });

  // Mercado Pago Webhook (server-to-server automatic upgrade)
  app.post('/api/mercadopago/webhook', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        type?: string;
        topic?: string;
        action?: string;
        data?: { id?: string | number };
      };
      const topic = String(req.query.type || req.query.topic || body.type || body.topic || '').toLowerCase();
      const rawId = String(req.query['data.id'] || req.query.id || body.data?.id || '').trim();

      if (topic && topic !== 'payment' && !String(body.action || '').startsWith('payment.')) {
        res.status(200).json({ ok: true, ignored: true });
        return;
      }
      if (!PAYMENT_ID_REGEX.test(rawId)) {
        res.status(200).json({ ok: true, ignored: true });
        return;
      }

      if (!verifyMercadoPagoWebhookSignature(req, rawId)) {
        res.status(401).json({ ok: false, error: 'invalid-signature' });
        return;
      }

      const result = await applyVerifiedPaymentUpgrade(rawId);
      res.status(200).json(result);
    } catch {
      // Return 500 only on unexpected transient failure so MP can retry webhook
      res.status(500).json({ ok: false });
    }
  });

  // Authenticated return verification (instant upgrade when user lands back from Checkout Pro)
  app.post('/api/mercadopago/verify-return', async (req: Request, res: Response) => {
    if (!getServiceAccount() || !(process.env.MERCADOPAGO_ACCESS_TOKEN || '').trim()) {
      res.status(503).json({ error: 'Servidor de cobros no configurado.' });
      return;
    }

    const user = await verifyFirebaseIdToken(req.headers.authorization);
    if (!user) {
      res.status(401).json({ error: 'Inicia sesión para verificar tu pago.' });
      return;
    }

    const body = (req.body || {}) as { paymentId?: unknown };
    const paymentId = typeof body.paymentId === 'string' ? body.paymentId.trim() : String(body.paymentId || '').trim();
    if (!PAYMENT_ID_REGEX.test(paymentId)) {
      res.status(400).json({ error: 'Número de pago inválido.' });
      return;
    }

    try {
      const result = await applyVerifiedPaymentUpgrade(paymentId, user);
      if (!result.ok) {
        const status = result.reason === 'forbidden' ? 403 : 400;
        res.status(status).json({ error: 'No se pudo verificar el pago para este local.', reason: result.reason });
        return;
      }
      res.json(result);
    } catch {
      res.status(500).json({ error: 'Error al verificar el pago con Mercado Pago.' });
    }
  });

  // Mount Vite middleware in dev or serve built SPA in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`N-Food server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
