import { onRequest, expireBusBookings } from '../functions/api/[[route]].ts';
import type { AppEnv } from './backend/env.ts';

interface WorkerEnv extends AppEnv {
  ASSETS: { fetch(request: Request): Promise<Response> };
}

export default {
  scheduled(_event:unknown,env:WorkerEnv,ctx:{waitUntil(promise:Promise<unknown>):void}){ctx.waitUntil(expireBusBookings(env));},
  async fetch(request: Request, env: WorkerEnv, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === '/api' || path.startsWith('/api/')) {
      try {
        const response = await onRequest({
          request, env, params: {},
          waitUntil: (promise) => ctx.waitUntil(promise),
          next: () => env.ASSETS.fetch(request),
        });
        const headers = new Headers(response.headers);
        headers.set('Cache-Control', 'no-store');
        headers.set('X-Content-Type-Options', 'nosniff');
        return new Response(response.body, { status: response.status, headers });
      } catch {
        return Response.json({ error: 'Server BUS gagal mengakses layanan backend. Periksa konfigurasi Firebase BUS.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
      }
    }
    const response = await env.ASSETS.fetch(request);
    const headers = new Headers(response.headers);
    headers.set('X-Frame-Options', 'SAMEORIGIN');
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    headers.set('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    return new Response(response.body, { status: response.status, headers });
  },
};
