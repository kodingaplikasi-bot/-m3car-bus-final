
import { initializeApp, getApp, getApps, type FirebaseApp } from 'firebase/app';
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type {
  AdminOverviewResponse,
  BookingRecord,
  BossAccount,
  BusUnit,
  PaymentQrConfig,
  RouteDefinition,
} from './types/bus.ts';

declare const __M3CAR_FIREBASE_FALLBACK__: Partial<Record<string, string>> | undefined;

const fallbackConfig =
  typeof __M3CAR_FIREBASE_FALLBACK__ !== 'undefined' && __M3CAR_FIREBASE_FALLBACK__
    ? __M3CAR_FIREBASE_FALLBACK__
    : {};

const firebaseConfig = {
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY || fallbackConfig.apiKey || '').trim(),
  authDomain: (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || fallbackConfig.authDomain || '').trim(),
  projectId: (import.meta.env.VITE_FIREBASE_PROJECT_ID || fallbackConfig.projectId || '').trim(),
  storageBucket: (import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || fallbackConfig.storageBucket || '').trim(),
  messagingSenderId: (
    import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID ||
    fallbackConfig.messagingSenderId ||
    ''
  ).trim(),
  appId: (import.meta.env.VITE_FIREBASE_APP_ID || fallbackConfig.appId || '').trim(),
  firestoreDatabaseId: (
    import.meta.env.VITE_FIREBASE_DATABASE_ID ||
    fallbackConfig.firestoreDatabaseId ||
    '(default)'
  ).trim(),
};

export const ADMIN_EMAIL = 'kodingaplikasi@gmail.com';
export const isFirebaseClientConfigured = Boolean(
  firebaseConfig.apiKey && firebaseConfig.authDomain && firebaseConfig.projectId && firebaseConfig.appId &&
    firebaseConfig.firestoreDatabaseId &&
  (!import.meta.env.PROD || (firebaseConfig.projectId === 'gifted-brand-zv9wh' && firebaseConfig.firestoreDatabaseId === 'ai-studio-remixremixm3carb-f2244539-46a3-4a0c-9785-dbf631a762ed')),
);

const app: FirebaseApp | null = isFirebaseClientConfigured
  ? getApps().length > 0
    ? getApp()
    : initializeApp(firebaseConfig)
  : null;

export const db: Firestore | null = app
  ? getFirestore(app, firebaseConfig.firestoreDatabaseId)
  : null;

export const auth: Auth | null = app ? getAuth(app) : null;

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth?.currentUser?.uid,
      email: auth?.currentUser?.email,
      emailVerified: auth?.currentUser?.emailVerified,
      isAnonymous: auth?.currentUser?.isAnonymous,
      tenantId: auth?.currentUser?.tenantId,
      providerInfo:
        auth?.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };

  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testConnection(): Promise<void> {
  if (!db) return;

  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

testConnection();

export function subscribeAuth(cb: (user: User | null) => void): () => void {
  if (!auth) {
    cb(null);
    return () => undefined;
  }

  return onAuthStateChanged(auth, cb);
}

/**
 * Subscribe to non-PII public_sync/state document in Firestore so all portals
 * (BUS, BOS, ADMIN) refresh immediately without persistent SSE.
 */
export function subscribePublicSync(onUpdate: (eventType?: string) => void): () => void {
  if (!db) {
    return () => undefined;
  }

  let firstSnapshot = true;
  let lastVersion: number | null = null;

  return onSnapshot(
    doc(db, 'public_sync', 'state'),
    (snap) => {
      // A missing initial document is a baseline, not a reason to ignore its creation.
      if (!snap.exists()) {
        firstSnapshot = false;
        lastVersion = null;
        return;
      }

      const data = snap.data() as { version?: number; eventType?: string } | undefined;
      const version = typeof data?.version === 'number' ? data.version : null;

      if (firstSnapshot) {
        firstSnapshot = false;
        lastVersion = version;
        // Refresh once when attaching: a write may have happened since the initial API load.
        if (version !== null) onUpdate('config_updated');
        return;
      }

      if (version !== null && version !== lastVersion) {
        lastVersion = version;
        onUpdate(typeof data?.eventType === 'string' ? data.eventType : undefined);
      }
    },
    () => {
      // Ignore transient offline/permission snapshot errors; fallback polling handles sync
    },
  );
}

export async function signInWithGoogle(): Promise<User> {
  if (!auth || !db) {
    throw new Error(
      'Konfigurasi Firebase Client (VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID) belum diatur di Netlify Environment Variables.',
    );
  }

  const result = await signInWithPopup(auth, googleProvider);
  const user = result.user;

  if (user.uid && user.email && user.emailVerified) {
    try {
      const userRef = doc(db, 'users', user.uid);
      const snap = await getDoc(userRef);

      const payload: Record<string, unknown> = {
        uid: user.uid,
        displayName: (user.displayName || user.email.split('@')[0] || 'Pengguna').slice(0, 80),
        email: user.email,
        updatedAt: serverTimestamp(),
      };

      if (!snap.exists()) {
        payload.createdAt = serverTimestamp();
      }

      await setDoc(userRef, payload, { merge: true });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}`);
    }
  }

  return user;
}

export async function signOutFirebase(): Promise<void> {
  if (!auth) return;
  await signOut(auth);
}

function safeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'doc_item';
}

/**
 * Normalisasi email untuk digunakan sebagai document ID dalam boss_access.
 * Semua email Bos disimpan dalam huruf kecil supaya ID konsisten.
 */
function normalizeBossEmail(email: string | null | undefined): string {
  return (email || '').trim().toLowerCase();
}

/**
 * Semakan format email asas sebelum email didaftarkan sebagai akses Bos.
 */
function isValidBossEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

export async function syncAdminOverviewToFirestore(
  overview: AdminOverviewResponse,
): Promise<void> {
  if (!auth || !db) return;

  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  try {
    const bossesList = overview.bosses.slice(0, 25);
    const qrList = (overview.paymentQrHistory || []).slice(0, 15);
    const bookingList = overview.recentBookings.slice(0, 40);

    // Check existing docs so updates do not overwrite immutable createdAt timestamps.
    const [bossSnaps, qrSnaps, bookingSnaps] = await Promise.all([
      Promise.all(bossesList.map((b) => getDoc(doc(db, 'bosses', safeDocId(b.id))))),
      Promise.all(qrList.map((q) => getDoc(doc(db, 'payment_qr', safeDocId(q.id))))),
      Promise.all(bookingList.map((b) => getDoc(doc(db, 'bookings', safeDocId(b.id))))),
    ]);

    const batch = writeBatch(db);
    let ops = 0;

    // BUS
    for (const bus of overview.buses.slice(0, 25)) {
      const busId = safeDocId(bus.id);

      batch.set(
        doc(db, 'buses', busId),
        {
          id: busId,
          name: bus.name.slice(0, 80),
          codeNumber: bus.codeNumber.slice(0, 60),
          seatCount: bus.seatCount,
          seatLayout: bus.seatLayout,
          schedules: bus.schedules.slice(0, 24),
          ownerBossId: bus.ownerBossId ? safeDocId(bus.ownerBossId) : null,
          ownerBossEmail: normalizeBossEmail(bus.ownerBossEmail),
          conductorName: (bus.conductorName || 'Kondektur').slice(0, 80),
          conductorEmail: bus.conductorEmail || '',
          conductorPhone: (bus.conductorPhone || '').slice(0, 30),
          walletBalance: Math.max(0, bus.walletBalance ?? 0),
          active: bus.active,
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      ops++;
    }

    // BOS + BOSS ACCESS
    bossesList.forEach((boss, idx) => {
      const bossId = safeDocId(boss.id);
      const existingBoss = bossSnaps[idx];
      const exists = existingBoss?.exists() ?? false;

      const newOwnerEmail = normalizeBossEmail(boss.ownerEmail);
      const oldOwnerEmail = normalizeBossEmail(
        existingBoss?.data()?.ownerEmail as string | undefined,
      );

      const payload: Record<string, unknown> = {
        id: bossId,
        name: boss.name.slice(0, 80),
        ownerEmail: newOwnerEmail || `${bossId}@m3car.id`,
        contact: (boss.contact || '').slice(0, 60),
        companyLabel: (boss.companyLabel || 'Mitra Armada M3CAR').slice(0, 80),
        walletBalance: Math.max(0, boss.walletBalance ?? 0),
        active: boss.active,
        permissions: boss.permissions,
        updatedAt: serverTimestamp(),
      };

      if (!exists) {
        payload.createdAt = serverTimestamp();
      }

      // Simpan data utama Bos.
      batch.set(doc(db, 'bosses', bossId), payload, { merge: true });
      ops++;

      // Jika email Bos berubah, nyahaktifkan akses email lama.
      if (
        oldOwnerEmail &&
        oldOwnerEmail !== newOwnerEmail &&
        isValidBossEmail(oldOwnerEmail)
      ) {
        batch.set(
          doc(db, 'boss_access', oldOwnerEmail),
          {
            bossId,
            ownerEmail: oldOwnerEmail,
            active: false,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );

        ops++;
      }

      // Daftarkan akses Bos menggunakan email sebenar yang diberikan Admin.
      // Email kosong/tidak sah tidak diberikan akses login Bos.
      if (newOwnerEmail && isValidBossEmail(newOwnerEmail)) {
        batch.set(
          doc(db, 'boss_access', newOwnerEmail),
          {
            bossId,
            ownerEmail: newOwnerEmail,
            active: boss.active === true,
            updatedAt: serverTimestamp(),
          },
          { merge: true },
        );

        ops++;
      }
    });

    // ROUTES
    for (const route of overview.routes.slice(0, 25)) {
      const routeId = safeDocId(route.id);
      const busId = safeDocId(route.busId);

      batch.set(
        doc(db, 'routes', routeId),
        {
          id: routeId,
          name: route.name.slice(0, 120),
          origin: route.origin.slice(0, 60),
          destination: route.destination.slice(0, 60),
          stops: route.stops.slice(0, 20),
          directionType: route.directionType,
          pairedRouteId: route.pairedRouteId ? safeDocId(route.pairedRouteId) : '',
          active: route.active,
          basePrice: route.basePrice,
          segmentPrices: route.segmentPrices.slice(0, 40),
          schedules: route.schedules.slice(0, 24),
          busId,
          tripInfo: (route.tripInfo || '').slice(0, 400),
          ledLabel: (route.ledLabel || '').slice(0, 120),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );

      ops++;
    }

    // PAYMENT QR
    qrList.forEach((qr, idx) => {
      const qrId = safeDocId(qr.id);
      const exists = qrSnaps[idx]?.exists();

      const payload: Record<string, unknown> = {
        id: qrId,
        label: qr.label.slice(0, 80),
        qrPayload: qr.qrPayload.slice(0, 1000),
        sourceType: qr.sourceType,
        active: qr.active,
        verified: qr.verified,
        updatedAt: serverTimestamp(),
      };

      if (!exists) {
        payload.createdBy = user.email || ADMIN_EMAIL;
        payload.createdAt = serverTimestamp();
      }

      batch.set(doc(db, 'payment_qr', qrId), payload, { merge: true });
      ops++;
    });

    // SYSTEM SETTINGS
    batch.set(
      doc(db, 'system_settings', 'global'),
      {
        id: 'global',
        tripAnnouncement: (overview.generalSettings.tripAnnouncement || '').slice(0, 500),
        bookingEnabled: overview.generalSettings.bookingEnabled,
        maxSeatsPerBooking: overview.generalSettings.maxSeatsPerBooking,
        allowSameDayBooking: overview.generalSettings.allowSameDayBooking,
        requireWhatsappValidation: overview.generalSettings.requireWhatsappValidation,
        defaultPriceFallback: overview.generalSettings.defaultPriceFallback,
        m3carCommissionType: overview.pricing.m3carCommissionType,
        m3carCommissionValue: overview.pricing.m3carCommissionValue,
        extraFeeName: overview.pricing.extraFeeName,
        extraFeeAmount: overview.pricing.extraFeeAmount,
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );

    ops++;

    // BOOKINGS
    bookingList.forEach((b, idx) => {
      const bid = safeDocId(b.id);
      const exists = bookingSnaps[idx]?.exists();
      const isPaid = b.paymentStatus === 'paid' || b.paymentStatus === 'recovered';
      const safeCode = isPaid && b.bookingCode ? safeDocId(b.bookingCode) : null;
      const safeQr = isPaid && b.qrToken ? b.qrToken.slice(0, 1200) : null;

      const payload: Record<string, unknown> = {
        id: bid,
        txId: safeDocId(b.txId || `TRX-${bid}`),
        bookingCode: safeCode,
        qrToken: safeQr,
        passengerName: b.passengerName.slice(0, 80),
        whatsapp: b.whatsapp.slice(0, 24),
        routeId: safeDocId(b.routeId),
        route: b.route.slice(0, 120),
        origin: b.origin.slice(0, 60),
        destination: b.destination.slice(0, 60),
        boardingStop: (b.boardingStop || b.origin).slice(0, 60),
        alightingStop: (b.alightingStop || b.destination).slice(0, 60),
        busId: safeDocId(b.busId || 'bus-m3car-01'),
        busName: (b.busName || 'M3CAR Executive').slice(0, 80),
        busCodeNumber: (b.busCodeNumber || 'M3C-01').slice(0, 60),
        ownerBossEmail: normalizeBossEmail(b.ownerBossEmail),
        conductorEmail: b.conductorEmail || '',
        date: b.date,
        departureTime: b.departureTime,
        seatNumbers: b.seatNumbers.slice(0, 20),
        pricePerSeat: b.pricePerSeat,
        extraFee: b.extraFee ?? 0,
        commissionAmount: b.commissionAmount ?? 0,
        netBusRevenue: b.netBusRevenue ?? b.totalPrice,
        totalPrice: b.totalPrice,
        paymentQrId: b.paymentQrId || 'qr-default',
        paymentQrLabel: b.paymentQrLabel || 'QRIS Resmi M3CAR',
        status: isPaid ? b.status : 'booked',
        paymentStatus: b.paymentStatus || 'pending',
        paymentProofHash: b.paymentProof?.proofHash || null,
        paymentVerifiedAt: b.paymentVerifiedAt || null,
        paymentVerifiedBy: b.paymentVerifiedBy || null,
        walletCredited: Boolean(b.walletCredited),
        archived: Boolean(b.archived),
        recoveryHistory: (b.recoveryHistory || []).slice(0, 30),
        source: b.source,
        updatedAt: serverTimestamp(),
      };

      if (!exists) {
        payload.createdAt = serverTimestamp();
      }

      batch.set(doc(db, 'bookings', bid), payload, { merge: true });
      ops++;
    });

    if (ops > 0) {
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'admin_sync_batch');
  }
}

export async function fetchBookingsFromFirestoreForRecovery(): Promise<
  Array<Partial<BookingRecord>>
> {
  if (!auth || !db) return [];

  const user = auth.currentUser;
  if (!user || !user.emailVerified) return [];

  try {
    const snap = await getDocs(query(collection(db, 'bookings'), limit(100)));
    return snap.docs.map((d) => d.data() as Partial<BookingRecord>);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'bookings');
  }
}

export type { BusUnit, BossAccount, PaymentQrConfig, RouteDefinition };
