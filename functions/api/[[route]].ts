import { handleApiRequest, sweepExpiredPendingHolds, expireOneBookingCode } from '../../src/backend/apiHandler.ts';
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

const BUS_PROJECT_ID = 'm3carbus-8c857';
const BUS_DATABASE_ID = '(default)';
function busDatabaseMatches(env: AppEnv): boolean {
  return getFirebaseProjectId(env) === BUS_PROJECT_ID && getFirebaseDatabaseId(env) === BUS_DATABASE_ID;
}

let cachedStoreKey = '';
let cachedStore: FirestoreRestStore | null = null;

function getProductionStore(env: AppEnv): FirestoreRestStore | null {
  const projectId = getFirebaseProjectId(env);
  const email = (env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKey = (env.FIREBASE_PRIVATE_KEY || '').trim();
  if (!busDatabaseMatches(env) || !email || !privateKey) {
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
    const store = getProductionStore(env);
    let connected = false;
    if (store) { try { connected = await store.checkConnection(); } catch { connected = false; } }
    return new Response(JSON.stringify({
      ok: connected, service: 'M3CAR BUS', runtime: 'cloudflare-workers',
      storageMode: connected ? 'firestore' : store ? 'unreachable' : 'unconfigured',
      databaseIsolated: busDatabaseMatches(env),
      midtransConfigured: Boolean((env.MIDTRANS_SERVER_KEY || '').trim()),
    }), { status: connected ? 200 : 503, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });
  }

  const store = getProductionStore(env);
  if (!store) {
    return new Response(
      JSON.stringify({
        error:
          'Konfigurasi database khusus M3CAR BUS belum lengkap atau tidak cocok. Akses database lain diblokir.',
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

export async function expireBusBookings(env:AppEnv):Promise<void>{
 const store=getProductionStore(env);
 if(!store)throw Error('BUS database not configured');
 const page=await store.expiredPendingPage();
 for(const code of page.codes)await expireOneBookingCode(store,code);
 // Preserve legacy pending reservations without a booking code.
 if(page.legacy)await store.withLock(async()=>{const data=await store.readState();if(await sweepExpiredPendingHolds(store,data))await store.saveState(data,{syncMeta:{eventType:'booking_cancelled'}});});
}
