import { handleApiRequest } from '../../src/backend/apiHandler.ts';
import {
  type AppEnv,
  getFirebaseDatabaseId,
  getFirebaseProjectId,
  getMidtransServerKey,
  readProcessEnv,
} from '../../src/backend/env.ts';
import { FirestoreRestStore } from '../../src/backend/store.ts';

export const config = {
  path: '/api/*',
};

let cachedStoreKey = '';
let cachedStore: FirestoreRestStore | null = null;

function getProductionStore(env: AppEnv): FirestoreRestStore | null {
  const projectId = getFirebaseProjectId(env);
  const email = (env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = (env.FIREBASE_PRIVATE_KEY || '').trim();
  if (!projectId || !email || !privateKey) {
    return null;
  }
  const databaseId = getFirebaseDatabaseId(env);
  const key = `${projectId}|${databaseId}|${email}`;
  if (!cachedStore || cachedStoreKey !== key) {
    cachedStore = new FirestoreRestStore(env);
    cachedStoreKey = key;
  }
  return cachedStore;
}

function normalizeApiRequest(request: Request): Request {
  const url = new URL(request.url);
  if (url.pathname.startsWith('/.netlify/functions/api')) {
    const suffix = url.pathname.slice('/.netlify/functions/api'.length);
    url.pathname = `/api${suffix.startsWith('/') ? suffix : suffix ? `/${suffix}` : ''}`;
    return new Request(url.toString(), request);
  }
  return request;
}

export default async function handler(rawRequest: Request): Promise<Response> {
  const request = normalizeApiRequest(rawRequest);
  const env = readProcessEnv();

  if (request.method.toUpperCase() === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': new URL(request.url).origin,
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers':
          'Content-Type, Authorization, X-Webhook-Signature, X-M3CAR-Signature',
        'Cache-Control': 'no-store',
      },
    });
  }

  const url = new URL(request.url);
  if (url.pathname.replace(/\/+$/, '') === '/api/health') {
    const hasProjectId = Boolean(getFirebaseProjectId(env));
    const hasServiceAccount = Boolean(
      (env.FIREBASE_CLIENT_EMAIL || '').trim() && (env.FIREBASE_PRIVATE_KEY || '').trim(),
    );
    const ok = hasProjectId && hasServiceAccount;
    return new Response(
      JSON.stringify({
        ok,
        service: 'M3CAR ECOSYSTEM',
        runtime: 'netlify-functions',
        storageMode: ok ? 'firestore' : 'unconfigured',
        midtransConfigured: Boolean(getMidtransServerKey(env)),
      }),
      {
        status: ok ? 200 : 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  const store = getProductionStore(env);
  if (!store) {
    return new Response(
      JSON.stringify({
        error:
          'Konfigurasi Firebase belum lengkap di Netlify Environment Variables (FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY).',
      }),
      {
        status: 503,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  try {
    const response = await handleApiRequest(request, store, env);
    const headers = new Headers(response.headers);
    if (!headers.has('Cache-Control')) {
      headers.set('Cache-Control', 'no-store');
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch (err) {
    console.error('Netlify Function unhandled /api error:', err);
    return new Response(
      JSON.stringify({ error: 'Terjadi kesalahan internal pada layanan backend M3CAR BUS.' }),
      {
        status: 500,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
        },
      },
    );
  }
}
