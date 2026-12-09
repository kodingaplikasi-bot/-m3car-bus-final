const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

export interface VerifiedFirebaseCaller {
  uid: string;
  email: string;
  emailLower: string;
  emailVerified: boolean;
  isAdmin: boolean;
}

function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

export function randomHex(byteLength: number): string {
  const arr = new Uint8Array(byteLength);
  crypto.getRandomValues(arr);
  return bytesToHex(arr);
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function stringToBase64(str: string): string {
  return bytesToBase64(textEncoder.encode(str));
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function stringToBase64Url(str: string): string {
  return bytesToBase64Url(textEncoder.encode(str));
}

export function base64ToBytes(b64: string): Uint8Array {
  const cleaned = b64.replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function base64UrlToBytes(b64u: string): Uint8Array {
  const padded = b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4);
  return base64ToBytes(padded);
}

export async function sha256Hex(input: string | Uint8Array): Promise<string> {
  const bytes = typeof input === 'string' ? textEncoder.encode(input) : input;
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return bytesToHex(new Uint8Array(digest));
}

export async function sha512Hex(input: string): Promise<string> {
  const bytes = textEncoder.encode(input);
  const digest = await crypto.subtle.digest('SHA-512', bytes.buffer);
  return bytesToHex(new Uint8Array(digest));
}

export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    textEncoder.encode(secret).buffer,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, textEncoder.encode(message).buffer);
  return bytesToHex(new Uint8Array(sig));
}

export function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const aBytes = textEncoder.encode(aHex.trim().toLowerCase());
  const bBytes = textEncoder.encode(bHex.trim().toLowerCase());
  if (aBytes.length !== bBytes.length || aBytes.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < aBytes.length; i++) {
    diff |= aBytes[i] ^ bBytes[i];
  }
  return diff === 0;
}

export async function verifyImageProofDataUrl(dataUrl: string): Promise<
  | {
      ok: true;
      mimeType: string;
      proofHash: string;
    }
  | {
      ok: false;
      error: string;
    }
> {
  const match = /^data:(image\/(?:png|jpeg|jpg|webp));base64,([A-Za-z0-9+/=\s]+)$/i.exec(
    dataUrl.trim(),
  );
  if (!match) {
    return {
      ok: false,
      error: 'Bukti pembayaran harus berupa gambar PNG, JPG, atau WebP yang valid.',
    };
  }
  const mimeType = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(match[2]);
  } catch {
    return { ok: false, error: 'Encoding base64 bukti pembayaran rusak.' };
  }

  if (bytes.length < 64 || bytes.length > 2 * 1024 * 1024) {
    return {
      ok: false,
      error: 'Ukuran gambar bukti pembayaran harus antara 64 byte hingga 2 MB.',
    };
  }

  const isPng =
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47;
  const isJpeg =
    bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const isWebp =
    bytes.length >= 12 &&
    textDecoder.decode(bytes.subarray(0, 4)) === 'RIFF' &&
    textDecoder.decode(bytes.subarray(8, 12)) === 'WEBP';

  if (
    (mimeType === 'image/png' && !isPng) ||
    (mimeType === 'image/jpeg' && !isJpeg) ||
    (mimeType === 'image/webp' && !isWebp)
  ) {
    return {
      ok: false,
      error:
        'Format file bukti pembayaran tidak sesuai dengan header gambar asli (terindikasi tidak valid).',
    };
  }

  const proofHash = await sha256Hex(bytes);
  return { ok: true, mimeType, proofHash };
}

// =========================================================================
// FIREBASE ID TOKEN VERIFICATION (WEB CRYPTO + GOOGLE JWKS, CLOUDFLARE SAFE)
// =========================================================================

const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let cachedJwks: { keys: JsonWebKeyWithKid[]; expiresAt: number } | null = null;

interface JsonWebKeyWithKid extends JsonWebKey {
  kid?: string;
}

async function fetchFirebaseJwks(forceRefresh = false): Promise<JsonWebKeyWithKid[]> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks && cachedJwks.expiresAt > now) {
    return cachedJwks.keys;
  }

  const res = await fetch(FIREBASE_JWKS_URL);
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase JWKS: ${res.status}`);
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  const data = (await res.json()) as { keys?: JsonWebKeyWithKid[] };
  const keys = Array.isArray(data.keys) ? data.keys : [];
  cachedJwks = { keys, expiresAt: now + maxAgeSec * 1000 };
  return keys;
}

export async function verifyFirebaseIdToken(
  token: string,
  projectId: string,
  centralAdminEmail: string,
): Promise<VerifiedFirebaseCaller | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(textDecoder.decode(base64UrlToBytes(parts[0]))) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(textDecoder.decode(base64UrlToBytes(parts[1]))) as {
      iss?: string;
      aud?: string;
      sub?: string;
      user_id?: string;
      email?: string;
      email_verified?: boolean;
      exp?: number;
      iat?: number;
      auth_time?: number;
    };

    if (header.alg !== 'RS256' || !header.kid) return null;
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.aud !== projectId) return null;
    if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= nowSec - 30) return null;
    if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
    const uid = payload.sub || payload.user_id || '';
    const email = (payload.email || '').trim();
    if (!uid || !email || payload.email_verified !== true) return null;

    let keys = await fetchFirebaseJwks(false);
    let jwk = keys.find((k) => k.kid === header.kid);
    if (!jwk) {
      keys = await fetchFirebaseJwks(true);
      jwk = keys.find((k) => k.kid === header.kid);
    }
    if (!jwk) return null;

    const cryptoKey = await crypto.subtle.importKey(
      'jwk',
      jwk,
      { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
      false,
      ['verify'],
    );
    const sigBytes = base64UrlToBytes(parts[2]);
    const signedBytes = textEncoder.encode(`${parts[0]}.${parts[1]}`);
    const sigCopy = new Uint8Array(sigBytes.byteLength);
    sigCopy.set(sigBytes);
    const valid = await crypto.subtle.verify(
      'RSASSA-PKCS1-v1_5',
      cryptoKey,
      sigCopy.buffer,
      signedBytes.buffer,
    );
    if (!valid) return null;

    const emailLower = email.toLowerCase();
    return {
      uid,
      email,
      emailLower,
      emailVerified: true,
      isAdmin: emailLower === centralAdminEmail.toLowerCase(),
    };
  } catch {
    return null;
  }
}

// =========================================================================
// GOOGLE SERVICE ACCOUNT OAUTH2 ACCESS TOKEN (FOR FIRESTORE REST API)
// =========================================================================

const cachedSaTokens = new Map<string, { accessToken: string; expiresAt: number }>();

function pemToPkcs8Bytes(pemRaw: string): Uint8Array {
  const normalized = pemRaw.replace(/\\n/g, '\n');
  const body = normalized
    .replace(/-----BEGIN [A-Z ]+-----/g, '')
    .replace(/-----END [A-Z ]+-----/g, '')
    .replace(/\s+/g, '');
  return base64ToBytes(body);
}

export async function getGoogleAccessToken(
  clientEmail: string,
  privateKeyPem: string,
): Promise<string> {
  const cacheKey = `${clientEmail}:${privateKeyPem.slice(-24)}`;
  const now = Date.now();
  const cached = cachedSaTokens.get(cacheKey);
  if (cached && cached.expiresAt > now + 60_000) {
    return cached.accessToken;
  }

  const nowSec = Math.floor(now / 1000);
  const headerB64 = stringToBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claimB64 = stringToBase64Url(
    JSON.stringify({
      iss: clientEmail,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );

  const pkcs8 = pemToPkcs8Bytes(privateKeyPem);
  const pkcs8Copy = new Uint8Array(pkcs8.byteLength);
  pkcs8Copy.set(pkcs8);
  const privateKey = await crypto.subtle.importKey(
    'pkcs8',
    pkcs8Copy.buffer,
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );

  const signingInput = textEncoder.encode(`${headerB64}.${claimB64}`);
  const signature = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    privateKey,
    signingInput.buffer,
  );
  const assertion = `${headerB64}.${claimB64}.${bytesToBase64Url(new Uint8Array(signature))}`;

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
  });

  const tokenJson = (await tokenRes.json()) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  };
  if (!tokenRes.ok || !tokenJson.access_token) {
    throw new Error(
      `Google OAuth token error (${tokenRes.status}): ${tokenJson.error_description || tokenJson.error || 'unknown'}`,
    );
  }

  const expiresInMs = Math.max(300, Number(tokenJson.expires_in) || 3600) * 1000;
  cachedSaTokens.set(cacheKey, {
    accessToken: tokenJson.access_token,
    expiresAt: now + expiresInMs,
  });
  return tokenJson.access_token;
}
