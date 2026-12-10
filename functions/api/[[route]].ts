import { handleApiRequest } from '../../src/backend/apiHandler.ts';
import {
  type AppEnv,
  getFirebaseDatabaseId,
  getFirebaseProjectId,
} from '../../src/backend/env.ts';
import { FirestoreRestStore } from '../../src/backend/store.ts';

interface CloudflareEventContext {
  request: Request;
  env: AppEnv;
  params: Record<string, string | string[]>;
  waitUntil: (promise: Promise<unknown>) => void;
  next: () => Promise<Response>;
}

let cachedStoreKey = '';
let cachedStore: FirestoreRestStore | null = null;

function getProductionStore(env: AppEnv): FirestoreRestStore | null {
  const projectId = getFirebaseProjectId(env);
  const email = (env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = (env.FIREBASE_PRIVATE_KEY || '').trim();
  if (!projectId || !email || !privateKey) {
    return null;
  }
  const key = `${email}|${projectId}|${getFirebaseDatabaseId(env)}`;
  if (!cachedStore || cachedStoreKey !== key) {
    cachedStore = new FirestoreRestStore(env);
    cachedStoreKey = key;
  }
  return cachedStore;
}

export async function onRequest(context: CloudflareEventContext): Promise<Response> {
  const { request, env } = context;

  if (request.method.toUpperCase() === 'OPTIONS') {
    return new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': new URL(request.url).origin,
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Webhook-Signature, X-M3CAR-Signature',
        'Cache-Control': 'no-store',
      },
    });
  }

  const url = new URL(request.url);
  if (url.pathname.replace(/\/+$/, '') === '/api/health') {
    const hasFirebaseSecrets = Boolean(
      getFirebaseProjectId(env) && (env.FIREBASE_CLIENT_EMAIL || '').trim() && (env.FIREBASE_PRIVATE_KEY || '').trim(),
    );
    return new Response(
      JSON.stringify({
        ok: hasFirebaseSecrets,
        service: 'M3CAR ECOSYSTEM',
        runtime: 'cloudflare-pages-functions',
        storageMode: hasFirebaseSecrets ? 'firestore' : 'unconfigured',
        midtransConfigured: Boolean((env.MIDTRANS_SERVER_KEY || '').trim()),
      }),
      {
        status: hasFirebaseSecrets ? 200 : 503,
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
          'Konfigurasi Firebase Service Account belum lengkap di Cloudflare Pages Secrets (FIREBASE_CLIENT_EMAIL & FIREBASE_PRIVATE_KEY).',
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
}
