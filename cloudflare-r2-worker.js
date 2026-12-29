/**
 * N-Food · Cloudflare R2 Free Image Worker ($0 egress, 10 GB free storage)
 *
 * Pasos para desplegarlo en 2 minutos (en el panel web de Cloudflare, sin carpetas):
 * 1. Crea un bucket R2 llamado: nfood-images
 * 2. En Workers & Pages -> Create Worker -> pega TODO este archivo y publica.
 * 3. En Settings -> Bindings del Worker -> Add R2 Bucket:
 *      Variable name: NFOOD_IMAGES
 *      R2 bucket:     nfood-images
 * 4. (Opcional recomendado) Activa un dominio publico para el bucket R2 y agregalo
 *    como variable PUBLIC_CDN_BASE_URL (ej: https://img.n-food.com.ar).
 *    Si no agregas dominio propio, este mismo Worker sirve /img/<key> con cache 1 año.
 * 5. Copia la URL del Worker (ej: https://nfood-images.tu-usuario.workers.dev) y pegala
 *    en N-Food -> /admin -> Portada y planes ARS -> URL de subida Cloudflare R2.
 */

const FIREBASE_PROJECT_ID = 'nissa-57f85';
const GOOGLE_CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/jwk/securetoken@system.gserviceaccount.com';
const MAX_UPLOAD_BYTES = 512 * 1024; // 512 KB max (las fotos ya llegan comprimidas a ~55-65 KB)

const ALLOWED_ORIGINS = new Set([
  'https://n-food.com.ar',
  'https://www.n-food.com.ar',
  'https://nissa-21.github.io',
  'https://ais-dev-rmyxizqwqbbjzjlq66cwd6-613644942263.us-east1.run.app',
  'https://ais-pre-rmyxizqwqbbjzjlq66cwd6-613644942263.us-east1.run.app'
]);

const ALLOWED_MIME = new Map([
  ['image/webp', 'webp'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png']
]);

let cachedJwks = null;
let cachedJwksExpiry = 0;

function corsHeaders(origin) {
  const headers = {
    'Access-Control-Allow-Methods': 'GET,PUT,OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization,Content-Type',
    'Vary': 'Origin'
  };
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
  }
  return headers;
}

function jsonResponse(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      ...corsHeaders(origin)
    }
  });
}

function base64UrlToUint8Array(str) {
  const norm = str.replace(/-/g, '+').replace(/_/g, '/');
  const pad = norm.length % 4 === 0 ? '' : '='.repeat(4 - (norm.length % 4));
  const binary = atob(norm + pad);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function getGoogleJwks() {
  if (cachedJwks && Date.now() < cachedJwksExpiry) {
    return cachedJwks;
  }
  const resp = await fetch(GOOGLE_CERTS_URL);
  if (!resp.ok) throw new Error('Unable to fetch Google JWK certs');
  const data = await resp.json();
  cachedJwks = Array.isArray(data.keys) ? data.keys : [];
  cachedJwksExpiry = Date.now() + 60 * 60 * 1000;
  return cachedJwks;
}

async function verifyFirebaseIdToken(authHeader) {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(base64UrlToUint8Array(parts[1])));
    const nowSec = Math.floor(Date.now() / 1000);

    if (header.alg !== 'RS256' || !header.kid) return null;
    if (payload.aud !== FIREBASE_PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) return null;
    if (!payload.sub || typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;

    const jwks = await getGoogleJwks();
    const jwk = jwks.find((k) => k.kid === header.kid);
    if (!jwk) return null;

    const key = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const signedData = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
    const signature = base64UrlToUint8Array(parts[2]);
    const valid = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, signature, signedData);
    return valid ? payload : null;
  } catch {
    return null;
  }
}

function sanitizeObjectKey(rawKey, fallbackExt) {
  const cleaned = String(rawKey || '')
    .toLowerCase()
    .replace(/[^a-z0-9/_\-.]/g, '-')
    .replace(/\.{2,}/g, '.')
    .replace(/^\/+/, '')
    .replace(/\/+/g, '/')
    .slice(0, 140);
  if (cleaned && /^[a-z0-9][a-z0-9/_\-.]*\.(webp|jpg|jpeg|png)$/.test(cleaned)) {
    return cleaned;
  }
  return `uploads/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${fallbackExt}`;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';

    if (request.method === 'OPTIONS') {
      if (origin && !ALLOWED_ORIGINS.has(origin)) {
        return new Response('Forbidden', { status: 403 });
      }
      return new Response(null, { status: 204, headers: corsHeaders(origin) });
    }

    // Serve public cached image from R2
    if (request.method === 'GET' && url.pathname.startsWith('/img/')) {
      const key = decodeURIComponent(url.pathname.slice(5)).replace(/^\/+/, '');
      if (!key || key.includes('..')) {
        return new Response('Not found', { status: 404 });
      }
      const object = await env.NFOOD_IMAGES.get(key);
      if (!object) {
        return new Response('Not found', { status: 404 });
      }
      const headers = new Headers();
      object.writeHttpMetadata(headers);
      headers.set('etag', object.httpEtag);
      headers.set('Cache-Control', 'public, max-age=31536000, immutable');
      headers.set('Access-Control-Allow-Origin', '*');
      return new Response(object.body, { status: 200, headers });
    }

    // Health check
    if (request.method === 'GET' && url.pathname === '/status') {
      return jsonResponse({ ok: true, hasBucket: Boolean(env.NFOOD_IMAGES) }, 200, origin);
    }

    // Authenticated image upload
    if (request.method === 'PUT' && url.pathname === '/upload') {
      if (origin && !ALLOWED_ORIGINS.has(origin)) {
        return jsonResponse({ error: 'Origen no autorizado.' }, 403, origin);
      }
      if (!env.NFOOD_IMAGES) {
        return jsonResponse({ error: 'Falta vincular el bucket NFOOD_IMAGES.' }, 500, origin);
      }
      const user = await verifyFirebaseIdToken(request.headers.get('Authorization'));
      if (!user) {
        return jsonResponse({ error: 'Sesión no válida.' }, 401, origin);
      }
      const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
      const ext = ALLOWED_MIME.get(contentType);
      if (!ext) {
        return jsonResponse({ error: 'Formato de imagen no permitido (usa WebP, JPG o PNG).' }, 415, origin);
      }
      const buf = await request.arrayBuffer();
      if (!buf.byteLength || buf.byteLength > MAX_UPLOAD_BYTES) {
        return jsonResponse({ error: 'La imagen supera el máximo permitido (512 KB).' }, 413, origin);
      }

      const key = sanitizeObjectKey(url.searchParams.get('key'), ext);
      await env.NFOOD_IMAGES.put(key, buf, {
        httpMetadata: {
          contentType,
          cacheControl: 'public, max-age=31536000, immutable'
        }
      });

      const publicBase = (env.PUBLIC_CDN_BASE_URL || '').trim().replace(/\/+$/, '');
      const publicUrl = publicBase
        ? `${publicBase}/${key}`
        : `${url.origin}/img/${encodeURIComponent(key)}`;

      return jsonResponse({ ok: true, url: publicUrl, key }, 200, origin);
    }

    return jsonResponse({ error: 'Ruta no encontrada.' }, 404, origin);
  }
};
