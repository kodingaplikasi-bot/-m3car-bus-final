import assert from 'node:assert/strict';
import test from 'node:test';
import { DIRTY_DOZEN_CASES } from '../firestore.rules.test.ts';
import { handleApiRequest, type ApiHandlerOptions } from '../src/backend/apiHandler.ts';
import type { AppEnv } from '../src/backend/env.ts';
import { MemoryStore, createCleanBootstrapStore } from '../src/backend/store.ts';
import { hmacSha256Hex, sha512Hex, type VerifiedFirebaseCaller } from '../src/backend/webCrypto.ts';
import { CENTRAL_ADMIN_EMAIL } from '../src/constants/busConfig.ts';

function makeValidPngDataUrl(seedByte = 1): string {
  const bytes = new Uint8Array(96);
  // PNG magic header
  bytes[0] = 0x89;
  bytes[1] = 0x50;
  bytes[2] = 0x4e;
  bytes[3] = 0x47;
  bytes[4] = 0x0d;
  bytes[5] = 0x0a;
  bytes[6] = 0x1a;
  bytes[7] = 0x0a;
  for (let i = 8; i < bytes.length; i++) {
    bytes[i] = (i * 17 + seedByte) & 0xff;
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return `data:image/png;base64,${btoa(bin)}`;
}

const TEST_USERS: Record<string, VerifiedFirebaseCaller> = {
  'token-admin': {
    uid: 'uid-admin',
    email: CENTRAL_ADMIN_EMAIL,
    emailLower: CENTRAL_ADMIN_EMAIL.toLowerCase(),
    emailVerified: true,
    isAdmin: true,
  },
  'token-boss-1': {
    uid: 'uid-boss-1',
    email: 'bos1@m3car.id',
    emailLower: 'bos1@m3car.id',
    emailVerified: true,
    isAdmin: false,
  },
  'token-boss-2': {
    uid: 'uid-boss-2',
    email: 'bos2@m3car.id',
    emailLower: 'bos2@m3car.id',
    emailVerified: true,
    isAdmin: false,
  },
  'token-cond-1': {
    uid: 'uid-cond-1',
    email: 'kondektur1@m3car.id',
    emailLower: 'kondektur1@m3car.id',
    emailVerified: true,
    isAdmin: false,
  },
  'token-stranger': {
    uid: 'uid-stranger',
    email: 'stranger@gmail.com',
    emailLower: 'stranger@gmail.com',
    emailVerified: true,
    isAdmin: false,
  },
};

const TEST_OPTIONS: ApiHandlerOptions = {
  verifyCaller: async (tok) => TEST_USERS[tok] ?? null,
};

const TEST_ENV: AppEnv = {
  MIDTRANS_SERVER_KEY: 'SB-Mid-server-TESTKEY123456',
  MIDTRANS_CLIENT_KEY: 'SB-Mid-client-TESTCLIENT123',
  MIDTRANS_IS_PRODUCTION: 'false',
  PAYMENT_WEBHOOK_SECRET: 'super-secret-webhook-key-999',
};

async function apiCall(
  store: MemoryStore,
  method: string,
  path: string,
  options?: {
    token?: string;
    body?: unknown;
    headers?: Record<string, string>;
    env?: AppEnv;
  },
) {
  const headers = new Headers(options?.headers || {});
  if (options?.token) {
    headers.set('Authorization', `Bearer ${options.token}`);
  }
  if (options?.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const req = new Request(`https://bus.m3car.id${path}`, {
    method,
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const res = await handleApiRequest(req, store, options?.env ?? TEST_ENV, TEST_OPTIONS);
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, json, res };
}

test('1. Clean bootstrap contains zero sample bookings and zero wallet balances', async () => {
  const store = new MemoryStore(createCleanBootstrapStore());
  const state = await store.readState();
  assert.equal(state.bookings.length, 0);
  assert.equal(state.bosses[0].walletBalance, 0);
  assert.equal(state.buses[0].walletBalance, 0);
  assert.equal(state.routes.length, 2);
  assert.equal(state.routes[0].pairedRouteId, state.routes[1].id);
});

test('2. Seat locking prevents concurrent double booking & releases on expiry', async () => {
  const store = new MemoryStore(createCleanBootstrapStore());
  const date = '2026-06-15';

  const first = await apiCall(store, 'POST', '/api/bookings', {
    body: {
      passengerName: 'Penumpang Satu',
      whatsapp: '081234567890',
      routeId: 'labuan-kalideres',
      date,
      departureTime: '06:30',
      seatNumbers: [1, 2],
    },
  });
  assert.equal(first.status, 201);
  const order1 = first.json.booking as Record<string, unknown>;
  assert.equal(order1.paymentStatus, 'pending');
  assert.equal(order1.bookingCode, null);
  assert.equal(order1.qrToken, null);
  assert.ok(String(order1.id).startsWith('ORD-'));

  // Concurrent attempt on seat 2 must fail 409
  const second = await apiCall(store, 'POST', '/api/bookings', {
    body: {
      passengerName: 'Penumpang Dua',
      whatsapp: '081299998888',
      routeId: 'labuan-kalideres',
      date,
      departureTime: '06:30',
      seatNumbers: [2, 3],
    },
  });
  assert.equal(second.status, 409);
  assert.deepEqual(second.json.conflictedSeats, [2]);

  // Simulate hold expiration
  await store.withLock(async () => {
    const s = await store.readState();
    s.bookings[0].paymentHoldExpiresAt = new Date(Date.now() - 60_000).toISOString();
    await store.saveState(s);
  });

  // Expired seat 2 should now be available again
  const third = await apiCall(store, 'POST', '/api/bookings', {
    body: {
      passengerName: 'Penumpang Tiga',
      whatsapp: '081355556666',
      routeId: 'labuan-kalideres',
      date,
      departureTime: '06:30',
      seatNumbers: [2],
    },
  });
  assert.equal(third.status, 201);
});

test('3. Proof validation rejects spoofed non-PNG image & blocks duplicate proof/ref', async () => {
  const store = new MemoryStore(createCleanBootstrapStore());
  const createRes = await apiCall(store, 'POST', '/api/bookings', {
    body: {
      passengerName: 'Budi Santoso',
      whatsapp: '081211112222',
      routeId: 'labuan-kalideres',
      date: '2026-06-16',
      departureTime: '09:30',
      seatNumbers: [5],
    },
  });
  assert.equal(createRes.status, 201);
  const order = createRes.json.booking as Record<string, unknown>;
  const orderId = String(order.id);
  const totalPrice = Number(order.totalPrice);

  // Spoofed PNG header (plain ASCII text encoded as base64 image/png)
  const spoofDataUrl = `data:image/png;base64,${btoa('NOT_A_REAL_PNG_FILE_CONTENT_LONGER_THAN_64_BYTES_PADDING_0123456789ABCDEF')}`;
  const spoofRes = await apiCall(store, 'POST', `/api/payments/${orderId}/submit-proof`, {
    body: {
      channel: 'QRIS M3CAR',
      payerReference: 'RRN123456',
      claimedAmount: totalPrice,
      proofImageDataUrl: spoofDataUrl,
    },
  });
  assert.equal(spoofRes.status, 400);

  // Valid PNG proof stays pending (NEVER auto-issues bookingCode)
  const validPng = makeValidPngDataUrl(7);
  const okProofRes = await apiCall(store, 'POST', `/api/payments/${orderId}/submit-proof`, {
    body: {
      channel: 'QRIS M3CAR',
      payerReference: 'RRN998877',
      claimedAmount: totalPrice,
      proofImageDataUrl: validPng,
    },
  });
  assert.equal(okProofRes.status, 200);
  const afterProof = okProofRes.json.booking as Record<string, unknown>;
  assert.equal(afterProof.paymentStatus, 'pending');
  assert.equal(afterProof.bookingCode, null);

  // Duplicate ref on another order must be rejected 409
  const createRes2 = await apiCall(store, 'POST', '/api/bookings', {
    body: {
      passengerName: 'Dewi Lestari',
      whatsapp: '081233334444',
      routeId: 'labuan-kalideres',
      date: '2026-06-16',
      departureTime: '09:30',
      seatNumbers: [6],
    },
  });
  const order2 = createRes2.json.booking as Record<string, unknown>;
  const dupRes = await apiCall(store, 'POST', `/api/payments/${order2.id}/submit-proof`, {
    body: {
      channel: 'QRIS M3CAR',
      payerReference: 'RRN998877',
      claimedAmount: Number(order2.totalPrice),
      proofImageDataUrl: makeValidPngDataUrl(8),
    },
  });
  assert.equal(dupRes.status, 409);
});

test('4. Midtrans SHA-512 webhook settles booking, issues M3C ticket & credits bus wallet atomically', async () => {
  const store = new MemoryStore(createCleanBootstrapStore());
  const date = '2026-06-17';

  // Create bus & boss with distinct emails
  await store.withLock(async () => {
    const s = await store.readState();
    s.bosses[0].ownerEmail = 'bos1@m3car.id';
    s.buses[0].ownerBossEmail = 'bos1@m3car.id';
    s.buses[0].conductorEmail = 'kondektur1@m3car.id';
    s.buses[0].walletBalance = 0;
    s.bosses[0].walletBalance = 0;
    await store.saveState(s);
  });

  const orderRes = await apiCall(store, 'POST', '/api/bookings', {
    body: {
      passengerName: 'Hendra Wijaya',
      whatsapp: '081377778888',
      routeId: 'labuan-kalideres',
      date,
      departureTime: '06:30',
      seatNumbers: [4],
    },
  });
  assert.equal(orderRes.status, 201);
  const order = orderRes.json.booking as Record<string, unknown>;
  const orderId = String(order.id);
  const grossStr = `${Number(order.totalPrice)}.00`;

  // Tampered Midtrans signature must be rejected 401
  const badWebhook = await apiCall(store, 'POST', '/api/payments/webhook', {
    body: {
      order_id: orderId,
      status_code: '200',
      gross_amount: grossStr,
      transaction_status: 'settlement',
      signature_key: '0000000000000000',
    },
  });
  assert.equal(badWebhook.status, 401);

  // Valid Midtrans SHA-512 signature: sha512(order_id + status_code + gross_amount + serverKey)
  const validSig = await sha512Hex(
    `${orderId}200${grossStr}${TEST_ENV.MIDTRANS_SERVER_KEY}`,
  );
  const okWebhook = await apiCall(store, 'POST', '/api/payments/webhook', {
    body: {
      order_id: orderId,
      status_code: '200',
      gross_amount: grossStr,
      transaction_status: 'settlement',
      transaction_id: 'MT-TX-1001',
      signature_key: validSig,
    },
  });
  assert.equal(okWebhook.status, 200);
  const settledBooking = okWebhook.json.booking as Record<string, unknown>;
  assert.equal(settledBooking.paymentStatus, 'paid');
  const bookingCode = String(settledBooking.bookingCode || '');
  assert.ok(bookingCode.startsWith('M3C-'));

  // Replaying webhook idempotently must NOT double credit bus wallet
  const replayWebhook = await apiCall(store, 'POST', '/api/payments/webhook', {
    body: {
      order_id: orderId,
      status_code: '200',
      gross_amount: grossStr,
      transaction_status: 'settlement',
      transaction_id: 'MT-TX-1001',
      signature_key: validSig,
    },
  });
  assert.equal(replayWebhook.status, 200);

  const state = await store.readState();
  const netExpected = Number(order.netBusRevenue);
  assert.equal(state.buses[0].walletBalance, netExpected);
  assert.equal(state.bosses[0].walletBalance, netExpected);
  assert.ok(state.walletTransactions.some((w) => w.type === 'ticket_credit' && w.direction === 'credit'));
  assert.ok(
    state.walletTransactions.some((w) => w.type === 'commission_deduction' && w.direction === 'debit'),
  );

  // Conductor checks in passenger via QR token scan
  const statusRes = await apiCall(store, 'GET', `/api/payments/${orderId}/status`);
  const qrToken = String((statusRes.json.booking as Record<string, unknown>).qrToken || '');
  assert.ok(qrToken.includes(bookingCode));

  const scanRes = await apiCall(store, 'POST', '/api/conductor/checkin', {
    token: 'token-cond-1',
    body: { code: qrToken },
  });
  assert.equal(scanRes.status, 200);
  assert.equal((scanRes.json.booking as Record<string, unknown>).status, 'checked_in');
});

test('5. Top-up stays pending on creation, verifies via HMAC webhook or Admin without double credit, and supports bus wallet deduction', async () => {
  const store = new MemoryStore(createCleanBootstrapStore());
  await store.withLock(async () => {
    const s = await store.readState();
    s.bosses[0].ownerEmail = 'bos1@m3car.id';
    s.buses[0].ownerBossEmail = 'bos1@m3car.id';
    await store.saveState(s);
  });

  // Bos requests topup -> MUST start pending with 0 wallet change
  const topupRes = await apiCall(store, 'POST', '/api/bos/topup', {
    token: 'token-boss-1',
    body: {
      busId: 'bus-m3car-01',
      amount: 300000,
      method: 'QRIS M3CAR',
      note: 'Top-up solar',
    },
  });
  assert.equal(topupRes.status, 201);
  const createdTopup = topupRes.json.createdTopup as Record<string, unknown>;
  assert.equal(createdTopup.status, 'pending');
  assert.equal(createdTopup.walletCredited, false);
  let state = await store.readState();
  assert.equal(state.buses[0].walletBalance, 0);

  // Bos submits QRIS proof -> still pending
  const proofRes = await apiCall(
    store,
    'POST',
    `/api/bos/topups/${createdTopup.id}/submit-proof`,
    {
      token: 'token-boss-1',
      body: {
        payerReference: 'TOPUPREF001',
        channel: 'QRIS M3CAR',
        proofImageDataUrl: makeValidPngDataUrl(12),
      },
    },
  );
  assert.equal(proofRes.status, 200);
  state = await store.readState();
  assert.equal(state.buses[0].walletBalance, 0);

  // Admin approves top-up -> credits bus wallet 300,000
  const verifyRes = await apiCall(
    store,
    'POST',
    `/api/admin/topups/${createdTopup.id}/verify`,
    {
      token: 'token-admin',
      body: { decision: 'paid', note: 'Mutasi QRIS masuk' },
    },
  );
  assert.equal(verifyRes.status, 200);
  state = await store.readState();
  assert.equal(state.buses[0].walletBalance, 300000);
  assert.equal(state.bosses[0].walletBalance, 300000);

  // Re-verifying same topup must NOT double credit
  await apiCall(store, 'POST', `/api/admin/topups/${createdTopup.id}/verify`, {
    token: 'token-admin',
    body: { decision: 'paid' },
  });
  state = await store.readState();
  assert.equal(state.buses[0].walletBalance, 300000);

  // Second top-up settled via HMAC-SHA256 custom webhook
  const topup2Res = await apiCall(store, 'POST', '/api/bos/topup', {
    token: 'token-boss-1',
    body: { busId: 'bus-m3car-01', amount: 150000, method: 'Transfer Bank VA' },
  });
  const topup2Id = String((topup2Res.json.createdTopup as Record<string, unknown>).id);
  const webhookPayload = JSON.stringify({
    orderId: topup2Id,
    status: 'paid',
    gross_amount: '150000',
    transaction_id: 'GW-HMAC-1',
  });
  const hmacSig = await hmacSha256Hex(
    TEST_ENV.PAYMENT_WEBHOOK_SECRET!,
    `${topup2Id}|paid|150000`,
  );
  const hmacReq = new Request('https://bus.m3car.id/api/payments/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-M3CAR-Signature': hmacSig,
    },
    body: webhookPayload,
  });
  const hmacRes = await handleApiRequest(hmacReq, store, TEST_ENV, TEST_OPTIONS);
  assert.equal(hmacRes.status, 200);
  state = await store.readState();
  assert.equal(state.buses[0].walletBalance, 450000);

  // Bos operational deduction works and rejects overdraft
  const deductOk = await apiCall(store, 'POST', '/api/bos/wallet-deduct', {
    token: 'token-boss-1',
    body: {
      busId: 'bus-m3car-01',
      amount: 120000,
      type: 'operational_deduction',
      description: 'Isi Solar & Tol Merak',
    },
  });
  assert.equal(deductOk.status, 200);
  state = await store.readState();
  assert.equal(state.buses[0].walletBalance, 330000);

  const deductOverdraft = await apiCall(store, 'POST', '/api/bos/wallet-deduct', {
    token: 'token-boss-1',
    body: {
      busId: 'bus-m3car-01',
      amount: 9999999,
      type: 'operational_deduction',
      description: 'Overdraft attempt',
    },
  });
  assert.equal(deductOverdraft.status, 400);

  // Custom webhook rejects when PAYMENT_WEBHOOK_SECRET is unset
  const noSecretReq = new Request('https://bus.m3car.id/api/payments/webhook', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Webhook-Signature': 'abc' },
    body: webhookPayload,
  });
  const noSecretRes = await handleApiRequest(noSecretReq, store, {}, TEST_OPTIONS);
  assert.equal(noSecretRes.status, 503);
});

test('6. Strict RBAC, permission gating, and backup creation/download work securely', async () => {
  const store = new MemoryStore(createCleanBootstrapStore());
  await store.withLock(async () => {
    const s = await store.readState();
    s.bosses[0].ownerEmail = 'bos1@m3car.id';
    s.bosses[0].permissions.canManageBusSchedule = false;
    s.buses[0].ownerBossEmail = 'bos1@m3car.id';
    s.buses[0].conductorEmail = 'kondektur1@m3car.id';
    await store.saveState(s);
  });

  // Unauthenticated admin access -> 401
  const unauthAdmin = await apiCall(store, 'GET', '/api/admin/overview');
  assert.equal(unauthAdmin.status, 401);

  // Non-admin user on admin endpoint -> 403
  const forbiddenAdmin = await apiCall(store, 'GET', '/api/admin/overview', {
    token: 'token-boss-1',
  });
  assert.equal(forbiddenAdmin.status, 403);

  // Unregistered user on boss endpoint -> 403
  const forbiddenBoss = await apiCall(store, 'GET', '/api/bos/overview', {
    token: 'token-stranger',
  });
  assert.equal(forbiddenBoss.status, 403);

  // Schedule edit blocked when canManageBusSchedule is false -> 403
  const deniedSched = await apiCall(store, 'PUT', '/api/bos/buses/bus-m3car-01/schedules', {
    token: 'token-boss-1',
    body: { schedules: [{ time: '06:30', label: '06:30 WIB', active: true }] },
  });
  assert.equal(deniedSched.status, 403);

  // Admin creates backup and downloads it
  const backupCreate = await apiCall(store, 'POST', '/api/admin/backups', {
    token: 'token-admin',
    body: {},
  });
  assert.equal(backupCreate.status, 201);
  const backups = backupCreate.json.backups as Array<{ id: string }>;
  assert.ok(backups.length >= 1);

  const backupDownload = await apiCall(
    store,
    'GET',
    `/api/admin/backups/${backups[0].id}/download`,
    { token: 'token-admin' },
  );
  assert.equal(backupDownload.status, 200);
});

test('7. Adversarial Firestore security rules matrix covers >= 15 attack cases', () => {
  assert.ok(DIRTY_DOZEN_CASES.length >= 15);
  for (const c of DIRTY_DOZEN_CASES) {
    assert.equal(c.expected, 'PERMISSION_DENIED');
  }
});

test('8. Netlify Functions v2 handler routes /api/health, CORS OPTIONS, and path normalization cleanly', async () => {
  const { default: netlifyApiHandler, config: netlifyConfig } = await import(
    '../netlify/functions/api.ts'
  );
  assert.equal(netlifyConfig.path, '/api/*');

  const preflight = await netlifyApiHandler(
    new Request('https://m3car-existing.netlify.app/api/bookings', {
      method: 'OPTIONS',
    }),
  );
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get('Access-Control-Allow-Origin'),
    'https://m3car-existing.netlify.app',
  );

  // When Netlify Service Account secrets are absent in env, /api/health reports 503 unconfigured cleanly
  const prevEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const prevKey = process.env.FIREBASE_PRIVATE_KEY;
  delete process.env.FIREBASE_CLIENT_EMAIL;
  delete process.env.FIREBASE_PRIVATE_KEY;
  try {
    const healthRes = await netlifyApiHandler(
      new Request('https://m3car-existing.netlify.app/.netlify/functions/api/health', {
        method: 'GET',
      }),
    );
    assert.equal(healthRes.status, 503);
    const body = (await healthRes.json()) as Record<string, unknown>;
    assert.equal(body.runtime, 'netlify-functions');
    assert.equal(body.storageMode, 'unconfigured');
    assert.equal(body.ok, false);
  } finally {
    if (prevEmail !== undefined) process.env.FIREBASE_CLIENT_EMAIL = prevEmail;
    if (prevKey !== undefined) process.env.FIREBASE_PRIVATE_KEY = prevKey;
  }
});

test('9. Public config, 20-seat snapshot, and /api/auth/me role resolution (Admin/Bos/Kondektur/Penumpang)', async () => {
  const store = new MemoryStore(createCleanBootstrapStore());
  await store.withLock(async () => {
    const s = await store.readState();
    s.bosses[0].ownerEmail = 'bos1@m3car.id';
    s.buses[0].ownerBossEmail = 'bos1@m3car.id';
    s.buses[0].conductorEmail = 'kondektur1@m3car.id';
    await store.saveState(s);
  });

  const cfgRes = await apiCall(store, 'GET', '/api/config/public');
  assert.equal(cfgRes.status, 200);
  const routes = cfgRes.json.routes as Array<{ id: string }>;
  assert.equal(routes.length, 2);

  const seatsRes = await apiCall(
    store,
    'GET',
    '/api/seats?routeId=labuan-kalideres&date=2026-06-20&time=06:30',
  );
  assert.equal(seatsRes.status, 200);
  const seats = seatsRes.json.seats as Array<{ seatNumber: number; status: string }>;
  assert.equal(seats.length, 20);
  assert.equal(seatsRes.json.availableCount, 20);

  const adminMe = await apiCall(store, 'GET', '/api/auth/me', { token: 'token-admin' });
  assert.equal(adminMe.status, 200);
  assert.equal((adminMe.json.roles as Record<string, boolean>).isAdmin, true);

  const bosMe = await apiCall(store, 'GET', '/api/auth/me', { token: 'token-boss-1' });
  assert.equal(bosMe.status, 200);
  assert.equal((bosMe.json.roles as Record<string, boolean>).isBoss, true);
  assert.equal((bosMe.json.roles as Record<string, boolean>).isAdmin, false);

  const condMe = await apiCall(store, 'GET', '/api/auth/me', { token: 'token-cond-1' });
  assert.equal(condMe.status, 200);
  assert.equal((condMe.json.roles as Record<string, boolean>).isConductor, true);

  const guestMe = await apiCall(store, 'GET', '/api/auth/me', { token: 'token-stranger' });
  assert.equal(guestMe.status, 200);
  const guestRoles = guestMe.json.roles as Record<string, boolean>;
  assert.equal(guestRoles.isAdmin, false);
  assert.equal(guestRoles.isBoss, false);
  assert.equal(guestRoles.isConductor, false);
});


