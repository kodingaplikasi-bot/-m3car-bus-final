import {
  BUS_BRAND,
  CENTRAL_ADMIN_EMAIL,
  DEFAULT_BOSSES,
  DEFAULT_BUSES,
  DEFAULT_DRIVERS,
  DEFAULT_GENERAL_SETTINGS,
  DEFAULT_PAYMENT_QR,
  DEFAULT_PRICING,
  DEFAULT_ROUTE_ID,
  DEFAULT_ROUTES,
  DEFAULT_SCHEDULES,
  TICKET_PRICE,
} from '../constants/busConfig.ts';
import type {
  AuditLogEntry,
  BackupSnapshotMeta,
  BookingRecord,
  BossAccount,
  BossTopupRecord,
  BusUnit,
  DriverMember,
  GeneralSettings,
  PaymentQrConfig,
  PricingSettings,
  RouteDefinition,
  SeatBlockRule,
  SecondaryPaymentDestination,
  WalletTransactionRecord,
} from '../types/bus.ts';
import {
  type AppEnv,
  getFirebaseDatabaseId,
  getFirebaseProjectId,
} from './env.ts';
import { getGoogleAccessToken, randomHex, sha256Hex } from './webCrypto.ts';

export interface StoreData {
  bookings: BookingRecord[];
  routes: RouteDefinition[];
  buses: BusUnit[];
  pricing: PricingSettings;
  bosses: BossAccount[];
  drivers: DriverMember[];
  bossTopups: BossTopupRecord[];
  walletTransactions: WalletTransactionRecord[];
  paymentQrHistory: PaymentQrConfig[];
  generalSettings: GeneralSettings;
  seatBlocks: SeatBlockRule[];
  auditLogs: AuditLogEntry[];
  backups: BackupSnapshotMeta[];
}

export interface SyncBroadcastMeta {
  bookingCode?: string|null;
  eventType?: string;
  routeId?: string;
  date?: string;
  departureTime?: string;
}

export interface SeatLockAcquireParams {
  routeId: string;
  date: string;
  departureTime: string;
  seatNumbers: number[];
  orderId: string;
  holdExpiresAt: string;
  nowMs?: number;
}

export interface SeatLockReleaseParams {
  routeId: string;
  date: string;
  departureTime: string;
  seatNumbers: number[];
  orderId?: string;
}

import { planRegionPurge, scrubRegionBackup, bookingIdentifiers } from './regionPurge.ts';

export interface SecondaryAdmin {
  email: string;
  regionSlot?: number;
  regionName?: string;
  active: boolean;
  updatedBy: string;
  updatedAt: string;
}

export interface RegionQuota { remaining: number; used: number; holds: Record<string, boolean | number> }
export class RegionQuotaError extends Error {}
function blankQuota(): RegionQuota { return { remaining: 0, used: 0, holds: {} }; }
function quotaFrom(raw?: Record<string, unknown> | null): RegionQuota {
  const remaining = Number(raw?.remaining ?? 0), used = Number(raw?.used ?? 0);
  if (!Number.isSafeInteger(remaining) || remaining < 0 || !Number.isSafeInteger(used) || used < 0) throw new RegionQuotaError('Data token tidak valid.');
  const holds = raw?.holds && typeof raw.holds === 'object' ? raw.holds as Record<string, boolean | number> : {};
  return { remaining, used, holds: { ...holds } };
}
export function availableTokens(q: RegionQuota) { return Math.max(0, q.remaining - Object.values(q.holds).reduce<number>((sum,n)=>sum+(typeof n==='number'?n:n?1:0),0)); }
function applyQuotaChanges(q: RegionQuota, before: BookingRecord | undefined, after: BookingRecord) {
  if (after.tokenConsumed === true && before?.tokenConsumed === true) return;
  const paid = after.paymentStatus === 'paid' || after.paymentStatus === 'recovered';
  if (!before && after.paymentStatus === 'pending') {
    const required=after.doorPayment?after.seatNumbers.length:1;
    if (availableTokens(q) < required || Object.keys(q.holds).length >= 500) throw new RegionQuotaError('Token booking daerah habis / sedang dipesan.');
    q.holds[after.id] = required;
  } else if (paid && before?.tokenConsumed !== true) {
    const required=after.doorPayment?after.seatNumbers.length:1;
    if (Number(q.holds[after.id]) !== required || q.remaining < required) throw new RegionQuotaError('Reservasi token tidak tersedia. Hubungi Admin Utama.');
    delete q.holds[after.id]; q.remaining-=required; q.used+=required; after.tokenConsumed = true; after.tokenSeatsConsumed=required;
  } else if (after.paymentStatus === 'cancelled' || after.paymentStatus === 'failed') {
    delete q.holds[after.id];
  }
}

export interface PurgeResult { bookings:number; ledger:number; topups:number; backups:number; tokenRefills:number }
export interface StoreAdapter {
  purgeRegion(email:string,slot:number):Promise<PurgeResult>;
  getPurgedIdentifiers():Promise<Set<string>>;
  getRegionQuota(email: string): Promise<RegionQuota>;
  addRegionTokens(email: string, amount: number, requestId: string, actor: string): Promise<void>;
  getSecondaryAdmin(email: string): Promise<SecondaryAdmin | null>;
  getSecondaryPayment(email: string): Promise<SecondaryPaymentDestination | null>;
  setSecondaryPayment(email: string, destination: SecondaryPaymentDestination): Promise<void>;
  listSecondaryAdmins(): Promise<SecondaryAdmin[]>;
  setSecondaryAdmin(record: SecondaryAdmin): Promise<void>;
  assignConductor(busId: string, email: string, actor: string): Promise<boolean>;
  readonly mode: 'firestore' | 'memory';
  readState(scope?: 'full'|'identity'|'public'): Promise<StoreData>;
  readBookingByCode(code:string,markArrival?:boolean):Promise<BookingRecord|null>;
  readBookingActionState(code:string,action:'pay'|'checkin'|'reject'):Promise<StoreData>;
  saveBookingActionState(next:StoreData,meta:SyncBroadcastMeta,seatChange?:'paid'|'release'):Promise<void>;
  readBusById(id:string):Promise<BusUnit|null>;
  readBookingPage(busId?:string,cursor?:string):Promise<{bookings:BookingRecord[];nextCursor:string|null}>;
  saveState(
    next: StoreData,
    options?: {
      syncMeta?: SyncBroadcastMeta;
      deletedDocs?: Array<{ collection: string; id: string }>;
    },
  ): Promise<void>;
  withLock<T>(fn: () => Promise<T>): Promise<T>;
  acquireSeatLocks(
    params: SeatLockAcquireParams,
  ): Promise<{ ok: true } | { ok: false; conflictedSeats: number[] }>;
  markSeatLocksPaid(params: {
    routeId: string;
    date: string;
    departureTime: string;
    seatNumbers: number[];
    orderId: string;
  }): Promise<void>;
  releaseSeatLocks(params: SeatLockReleaseParams): Promise<void>;
  saveBackupPayload(backupId: string, jsonText: string, snapshot?:StoreData): Promise<void>;
  readBackupPayload(backupId: string): Promise<string | null>;
}

function canMarkArrival(b:BookingRecord):boolean{
  return !b.archived&&b.status!=='checked_in'&&(b.paymentStatus==='paid'||b.paymentStatus==='recovered'||(b.doorPayment===true&&b.paymentStatus==='pending'&&Date.parse(b.paymentHoldExpiresAt||'')>Date.now()));
}
export function safeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120) || 'doc_item';
}

export function expirePendingBookings(store: StoreData, nowMs = Date.now()): boolean {
  let changed = false;
  for (const b of store.bookings) {
    if (b.paymentStatus === 'pending' && b.paymentHoldExpiresAt) {
      const exp = new Date(b.paymentHoldExpiresAt).getTime();
      if (Number.isFinite(exp) && exp <= nowMs) {
        b.paymentStatus = 'cancelled';
        if(!b.doorPayment)b.bookingCode = null;
        b.qrToken = null;
        b.status = 'booked';
        b.paymentFailureReason = b.doorPayment?'Booking hangus: batas kedatangan/pembayaran terlewati.':'Batas waktu pembayaran berakhir otomatis (kadaluarsa).';
        changed = true;
      }
    }
  }
  return changed;
}

export function normalizeBookingRecord(
  raw: BookingRecord,
  routes: RouteDefinition[],
  buses: BusUnit[],
  bosses: BossAccount[],
): BookingRecord {
  const matched = routes.find((r) => r.id === raw.routeId);
  const bus = buses.find((b) => b.id === (raw.busId || matched?.busId)) ?? buses[0];
  const boss = bus?.ownerBossId ? bosses.find((bs) => bs.id === bus.ownerBossId) : undefined;
  const origin = raw.origin || matched?.origin || 'Labuan';
  const destination = raw.destination || matched?.destination || 'Kalideres';
  const stops =
    Array.isArray(raw.stops) && raw.stops.length > 0
      ? raw.stops
      : matched?.stops ?? [origin, destination];
  const route =
    raw.route && raw.route.includes('→')
      ? raw.route
      : matched?.name ?? `${origin} → ${destination}`;
  const paymentStatus = raw.paymentStatus || 'pending';
  const settled = paymentStatus === 'paid' || paymentStatus === 'recovered';
  const legacyCode = raw.id && raw.id.startsWith('M3C-') ? raw.id : null;
  const bookingCode = settled || raw.doorPayment ? raw.bookingCode || legacyCode : null;
  const qrToken = settled ? raw.qrToken || null : null;

  return {
    ...raw,
    txId: raw.txId || `TRX-${raw.id.replace(/^(M3C|ORD)-/, '')}`,
    bookingCode,
    qrToken,
    routeId: raw.routeId || DEFAULT_ROUTE_ID,
    route,
    origin,
    destination,
    stops,
    boardingStop: raw.boardingStop || origin,
    alightingStop: raw.alightingStop || destination,
    busId: raw.busId || bus?.id || 'bus-m3car-01',
    busName: raw.busName || bus?.name || 'M3CAR Executive 01',
    busCodeNumber: raw.busCodeNumber || bus?.codeNumber || 'M3C-01',
    ownerBossEmail:
      raw.ownerBossEmail || bus?.ownerBossEmail || boss?.ownerEmail || CENTRAL_ADMIN_EMAIL,
    conductorEmail: raw.conductorEmail || bus?.conductorEmail || CENTRAL_ADMIN_EMAIL,
    pricePerSeat: typeof raw.pricePerSeat === 'number' ? raw.pricePerSeat : TICKET_PRICE,
    extraFee: typeof raw.extraFee === 'number' ? raw.extraFee : 0,
    commissionAmount: typeof raw.commissionAmount === 'number' ? raw.commissionAmount : 0,
    netBusRevenue:
      typeof raw.netBusRevenue === 'number'
        ? raw.netBusRevenue
        : typeof raw.totalPrice === 'number'
          ? raw.totalPrice
          : raw.seatNumbers.length * TICKET_PRICE,
    paymentQrId: raw.paymentQrId || DEFAULT_PAYMENT_QR.id,
    paymentQrLabel: raw.paymentQrLabel || DEFAULT_PAYMENT_QR.label,
    status: settled ? raw.status : 'booked',
    paymentStatus,
    walletCredited: Boolean(raw.walletCredited),
    archived: Boolean(raw.archived),
    recoveryHistory: Array.isArray(raw.recoveryHistory) ? raw.recoveryHistory : [],
  };
}

export function createCleanBootstrapStore(): StoreData {
  const routes = DEFAULT_ROUTES.map((r) => ({
    ...r,
    stops: [...r.stops],
    segmentPrices: [...r.segmentPrices],
    schedules: r.schedules.map((s) => ({ ...s })),
  }));
  const buses = DEFAULT_BUSES.map((b) => ({
    ...b,
    walletBalance: 0,
    schedules: b.schedules.map((s) => ({ ...s })),
  }));
  const bosses = DEFAULT_BOSSES.map((b) => ({
    ...b,
    walletBalance: 0,
    permissions: { ...b.permissions },
  }));
  const drivers = DEFAULT_DRIVERS.map((d) => ({ ...d }));
  const paymentQrHistory: PaymentQrConfig[] = [{ ...DEFAULT_PAYMENT_QR }];
  const pricing: PricingSettings = { ...DEFAULT_PRICING };
  const generalSettings: GeneralSettings = { ...DEFAULT_GENERAL_SETTINGS };

  return {
    bookings: [],
    routes,
    buses,
    pricing,
    bosses,
    drivers,
    bossTopups: [],
    walletTransactions: [],
    paymentQrHistory,
    generalSettings,
    seatBlocks: [],
    auditLogs: [
      {
        id: 'LOG-INIT-01',
        timestamp: new Date().toISOString(),
        actor: 'Sistem M3CAR',
        category: 'umum',
        action: 'INISIALISASI',
        summary: `Ekosistem ${BUS_BRAND} (BUS.M3CAR.ID, BOS.M3CAR.ID, ADMIN.M3CAR.ID) siap produksi dengan Cloud Firestore & verifikasi pembayaran ketat.`,
      },
    ],
    backups: [],
  };
}

export function hydrateStore(parsed: Partial<StoreData>): StoreData {
  const routes: RouteDefinition[] = (
    Array.isArray(parsed.routes) && parsed.routes.length > 0 ? parsed.routes : DEFAULT_ROUTES
  ).map((r) => ({
    ...r,
    stops: Array.isArray(r.stops) && r.stops.length >= 2 ? [...r.stops] : ['Labuan', 'Kalideres'],
    segmentPrices: Array.isArray(r.segmentPrices) ? [...r.segmentPrices] : [],
    schedules:
      Array.isArray(r.schedules) && r.schedules.length > 0
        ? r.schedules.map((s) => ({ ...s }))
        : DEFAULT_SCHEDULES.map((s) => ({ ...s })),
  }));

  const bosses: BossAccount[] = (
    Array.isArray(parsed.bosses) && parsed.bosses.length > 0 ? parsed.bosses : DEFAULT_BOSSES
  ).map((b) => ({
    ...b,
    ownerEmail: b.ownerEmail || (b.contact?.includes('@') ? b.contact : CENTRAL_ADMIN_EMAIL),
    walletBalance: typeof b.walletBalance === 'number' && Number.isFinite(b.walletBalance) ? Math.max(0, b.walletBalance) : 0,
    permissions: {
      canViewManifest: b.permissions?.canViewManifest !== false,
      canManageBusSchedule: Boolean(b.permissions?.canManageBusSchedule),
      canAdjustPromo: Boolean(b.permissions?.canAdjustPromo),
      canExportFinance: b.permissions?.canExportFinance !== false,
    },
  }));

  const buses: BusUnit[] = (
    Array.isArray(parsed.buses) && parsed.buses.length > 0 ? parsed.buses : DEFAULT_BUSES
  ).map((b) => {
    const boss = b.ownerBossId ? bosses.find((bs) => bs.id === b.ownerBossId) : undefined;
    return {
      ...b,
      ownerBossEmail: b.ownerBossEmail || boss?.ownerEmail || CENTRAL_ADMIN_EMAIL,
      conductorEmail: b.conductorEmail || CENTRAL_ADMIN_EMAIL,
      walletBalance:
        typeof b.walletBalance === 'number' && Number.isFinite(b.walletBalance)
          ? Math.max(0, b.walletBalance)
          : 0,
      schedules:
        Array.isArray(b.schedules) && b.schedules.length > 0
          ? b.schedules.map((s) => ({ ...s }))
          : DEFAULT_SCHEDULES.map((s) => ({ ...s })),
    };
  });

  const drivers: DriverMember[] = Array.isArray(parsed.drivers)
    ? parsed.drivers
    : DEFAULT_DRIVERS.map((d) => ({ ...d }));

  const bossTopups: BossTopupRecord[] = Array.isArray(parsed.bossTopups)
    ? parsed.bossTopups.map((t) => ({
        ...t,
        status: t.status || 'paid',
        walletCredited: t.walletCredited ?? (t.status ? t.status === 'paid' : true),
      }))
    : [];

  const walletTransactions: WalletTransactionRecord[] = Array.isArray(parsed.walletTransactions)
    ? parsed.walletTransactions
    : [];

  const paymentQrHistory: PaymentQrConfig[] =
    Array.isArray(parsed.paymentQrHistory) && parsed.paymentQrHistory.length > 0
      ? parsed.paymentQrHistory
      : [{ ...DEFAULT_PAYMENT_QR }];

  const pricing: PricingSettings = parsed.pricing
    ? { ...DEFAULT_PRICING, ...parsed.pricing }
    : { ...DEFAULT_PRICING };

  const generalSettings: GeneralSettings = parsed.generalSettings
    ? { ...DEFAULT_GENERAL_SETTINGS, ...parsed.generalSettings }
    : { ...DEFAULT_GENERAL_SETTINGS };

  const seatBlocks: SeatBlockRule[] = Array.isArray(parsed.seatBlocks) ? parsed.seatBlocks : [];
  const auditLogs: AuditLogEntry[] = Array.isArray(parsed.auditLogs) ? parsed.auditLogs : [];
  const backups: BackupSnapshotMeta[] = Array.isArray(parsed.backups) ? parsed.backups : [];
  const rawBookings = Array.isArray(parsed.bookings) ? parsed.bookings : [];

  return {
    bookings: rawBookings.map((b) => normalizeBookingRecord(b, routes, buses, bosses)),
    routes,
    buses,
    pricing,
    bosses,
    drivers,
    bossTopups,
    walletTransactions,
    paymentQrHistory,
    generalSettings,
    seatBlocks,
    auditLogs,
    backups,
  };
}

// ============================================================================
// IN-MEMORY STORE (AUTOMATED TESTS & LOCAL DEV PREVIEW WITHOUT SA KEYS)
// ============================================================================

interface MemorySeatLock {
  orderId: string;
  status: 'pending' | 'paid';
  holdExpiresAt: string;
}

export class MemoryStore implements StoreAdapter {
  readonly mode = 'memory' as const;
  private data: StoreData;
  private lockChain: Promise<void> = Promise.resolve();
  private seatLocks = new Map<string, MemorySeatLock>();
  private backupPayloads = new Map<string, string>();
  private secondaryAdmins = new Map<string, SecondaryAdmin>();
  private quotas = new Map<string, RegionQuota>();
  private tokenRefills = new Set<string>();
  private purgedIdentifiers = new Set<string>();
  private purgedRefills = new Set<string>();
  private revision = 0;
  private stateRevisions = new WeakMap<StoreData,number>();
  async getPurgedIdentifiers(){return new Set(this.purgedIdentifiers);}
  async purgeRegion(email:string,slot:number):Promise<PurgeResult>{
    const next=cleanPlain(this.data);
    const plan=planRegionPurge(next,email,slot);
    const backups=new Map<string,string>();
    const identifiers=new Set(plan.identifiers);
    for(const [id,raw] of this.backupPayloads){
      const b=scrubRegionBackup(raw,email,slot);backups.set(id,b.payload);
      for(const key of b.plan.identifiers)identifiers.add(key);
      const meta=next.backups.find(m=>m.id===id);if(meta)meta.recordCounts.bookings=b.bookingCount;
    }
    const hashes=await Promise.all([...identifiers].map(id=>sha256Hex(id)));
    const refillKeys=[...this.tokenRefills].filter(k=>k.startsWith(email+':'));
    const refillHashes=await Promise.all(refillKeys.map(k=>sha256Hex(k)));
    for(const [key,lock] of this.seatLocks)if(identifiers.has(lock.orderId.toUpperCase()))this.seatLocks.delete(key);
    this.data=next;this.backupPayloads=backups;
    this.quotas.delete(email);
    for(const key of refillKeys)this.tokenRefills.delete(key);
    for(const hash of hashes)this.purgedIdentifiers.add(hash);
    for(const hash of refillHashes)this.purgedRefills.add(hash);
    this.revision++;
    return {bookings:plan.bookings,ledger:plan.ledger,topups:plan.topups,backups:backups.size,tokenRefills:refillKeys.length};
  }
  async getRegionQuota(email: string) { return quotaFrom(this.quotas.get(email) as unknown as Record<string,unknown>); }
  async addRegionTokens(email: string, amount: number, requestId: string, _actor: string) {
    const key = email + ':' + requestId;
    if (this.tokenRefills.has(key) || this.purgedRefills.has(await sha256Hex(key))) return;
    const q = await this.getRegionQuota(email);
    if (!Number.isSafeInteger(amount) || amount < 1 || q.remaining + amount > 1000000) throw new RegionQuotaError('Jumlah token tidak valid.');
    q.remaining += amount; this.quotas.set(email,q); this.tokenRefills.add(key);
  }
  private secondaryPayments = new Map<string, SecondaryPaymentDestination>();
  async getSecondaryPayment(email: string) { return this.secondaryPayments.get(email) ?? null; }
  async setSecondaryPayment(email: string, destination: SecondaryPaymentDestination) { this.secondaryPayments.set(email, { ...destination }); }

  async getSecondaryAdmin(email: string) {
    return this.secondaryAdmins.get(email) ?? null;
  }
  async listSecondaryAdmins() { return [...this.secondaryAdmins.values()]; }
  async setSecondaryAdmin(record: SecondaryAdmin) {
    if (!Number.isInteger(record.regionSlot) || record.regionSlot! < 1 || record.regionSlot! > 50 || !record.regionName) throw new RegionQuotaError('Daerah wajib diisi (slot 1-50).');
    const previous = this.secondaryAdmins.get(record.email);
    if (previous?.regionSlot && previous.regionSlot !== record.regionSlot) throw new RegionQuotaError('Slot daerah tidak boleh dipindahkan.');
    if ([...this.secondaryAdmins.values()].some(a => a.email !== record.email && (a.regionSlot === record.regionSlot || a.regionName?.toLowerCase() === record.regionName!.toLowerCase()))) throw new RegionQuotaError('Daerah sudah terdaftar.');
    this.secondaryAdmins.set(record.email, { ...record });
  }
  async assignConductor(busId: string, email: string, _actor: string) {
    const bus = this.data.buses.find(b => b.id === busId);
    if (!bus) return false;
    bus.conductorEmail = email;
    return true;
  }
  public readonly syncListeners = new Set<(meta: SyncBroadcastMeta) => void>();

  constructor(initialData?: StoreData) {
    this.data = initialData ? hydrateStore(initialData) : createCleanBootstrapStore();
  }

  async readState(_scope?:'full'|'identity'|'public'):Promise<StoreData>{
    const data=JSON.parse(JSON.stringify(this.data)) as StoreData;this.stateRevisions.set(data,this.revision);return data;
  }
  async readBookingByCode(code:string,markArrival=false):Promise<BookingRecord|null>{
    const b=this.data.bookings.find(x=>!x.archived&&x.bookingCode?.toUpperCase()===code);
    if(!b)return null;
    if(markArrival&&canMarkArrival(b)&&!b.arrivalRequestedAt){b.arrivalRequestedAt=new Date().toISOString();this.revision++;}
    return cleanPlain(b);
  }
  async readBookingActionState(_code:string,_action:'pay'|'checkin'|'reject'):Promise<StoreData>{return this.readState();}
  async saveBookingActionState(next:StoreData,meta:SyncBroadcastMeta,seatChange?:'paid'|'release'):Promise<void>{
    const b=next.bookings.find(x=>x.bookingCode===meta.bookingCode);
    if(seatChange&&b){
      const p={routeId:b.routeId,date:b.date,departureTime:b.departureTime,seatNumbers:b.seatNumbers,orderId:b.id};
      if(seatChange==='paid')await this.markSeatLocksPaid(p);else await this.releaseSeatLocks(p);
    }
    await this.saveState(next,{syncMeta:meta});
  }
  async readBusById(id:string):Promise<BusUnit|null>{const b=this.data.buses.find(x=>x.id===id);return b?cleanPlain(b):null;}
  async readBookingPage(busId?:string,cursor?:string){
    const page=this.data.bookings.filter(b=>(!busId||b.busId===busId)&&(!cursor||b.id>cursor)).sort((a,b)=>a.id.localeCompare(b.id)).slice(0,20);
    return {bookings:cleanPlain(page),nextCursor:page.length===20?page[19].id:null};
  }

  async saveState(
    next: StoreData,
    options?: {
      syncMeta?: SyncBroadcastMeta;
      deletedDocs?: Array<{ collection: string; id: string }>;
    },
  ): Promise<void> {
    if(this.stateRevisions.get(next)!==this.revision)throw new RegionQuotaError('Data telah berubah; muat ulang.');
    for(const b of next.bookings)if((await Promise.all(bookingIdentifiers(b).map(k=>sha256Hex(k)))).some(k=>this.purgedIdentifiers.has(k)))throw new RegionQuotaError('Transaksi yang dihapus tidak dapat dipulihkan.');
    const quotaUpdates = new Map<string, RegionQuota>();
    for (const b of next.bookings) {
      if (!b.secondaryPaymentEmail) continue;
      const old = this.data.bookings.find(x=>x.id===b.id);
      if (old?.paymentStatus === b.paymentStatus) continue;
      const q = quotaUpdates.get(b.secondaryPaymentEmail) ?? await this.getRegionQuota(b.secondaryPaymentEmail);
      applyQuotaChanges(q,old,b); quotaUpdates.set(b.secondaryPaymentEmail,q);
    }
    this.data = JSON.parse(JSON.stringify(next)) as StoreData;
    this.revision++;this.stateRevisions.set(next,this.revision);
    for (const [email,q] of quotaUpdates) this.quotas.set(email,q);
    if (options?.syncMeta) {
      for (const listener of this.syncListeners) {
        try {
          listener(options.syncMeta);
        } catch {
          // Ignore listener error
        }
      }
    }
  }

  withLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lockChain.then(fn, fn);
    this.lockChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private seatLockKey(routeId: string, date: string, departureTime: string, seat: number): string {
    return `${safeDocId(routeId)}__${date}__${departureTime.replace(':', '')}__S${seat}`;
  }

  async acquireSeatLocks(
    params: SeatLockAcquireParams,
  ): Promise<{ ok: true } | { ok: false; conflictedSeats: number[] }> {
    const nowMs = params.nowMs ?? Date.now();
    const conflicts: number[] = [];
    for (const seat of params.seatNumbers) {
      const key = this.seatLockKey(params.routeId, params.date, params.departureTime, seat);
      const existing = this.seatLocks.get(key);
      if (existing) {
        if (existing.status === 'paid') {
          conflicts.push(seat);
        } else {
          const exp = new Date(existing.holdExpiresAt).getTime();
          if (Number.isFinite(exp) && exp > nowMs) {
            conflicts.push(seat);
          }
        }
      }
    }
    if (conflicts.length > 0) {
      return { ok: false, conflictedSeats: conflicts };
    }
    for (const seat of params.seatNumbers) {
      const key = this.seatLockKey(params.routeId, params.date, params.departureTime, seat);
      this.seatLocks.set(key, {
        orderId: params.orderId,
        status: 'pending',
        holdExpiresAt: params.holdExpiresAt,
      });
    }
    return { ok: true };
  }

  async markSeatLocksPaid(params: {
    routeId: string;
    date: string;
    departureTime: string;
    seatNumbers: number[];
    orderId: string;
  }): Promise<void> {
    for (const seat of params.seatNumbers) {
      const key = this.seatLockKey(params.routeId, params.date, params.departureTime, seat);
      this.seatLocks.set(key, {
        orderId: params.orderId,
        status: 'paid',
        holdExpiresAt: '2099-12-31T23:59:59.000Z',
      });
    }
  }

  async releaseSeatLocks(params: SeatLockReleaseParams): Promise<void> {
    for (const seat of params.seatNumbers) {
      const key = this.seatLockKey(params.routeId, params.date, params.departureTime, seat);
      const existing = this.seatLocks.get(key);
      if (!params.orderId || !existing || existing.orderId === params.orderId) {
        this.seatLocks.delete(key);
      }
    }
  }

  async saveBackupPayload(backupId: string, jsonText: string,snapshot?:StoreData): Promise<void> {
    if(snapshot&&this.stateRevisions.get(snapshot)!==this.revision)throw new RegionQuotaError('Snapshot kedaluwarsa.');
    this.backupPayloads.set(backupId, jsonText);
  }

  async readBackupPayload(backupId: string): Promise<string | null> {
    return this.backupPayloads.get(backupId) ?? null;
  }
}

// ============================================================================
// FIRESTORE REST STORE (CLOUDFLARE PAGES FUNCTIONS + PRODUCTION SERVER)
// ============================================================================

type FsValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } };

interface FsDocument {
  name?: string;
  fields?: Record<string, FsValue>;
  createTime?: string;
  updateTime?: string;
}

function toFsValue(val: unknown): FsValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFsValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFsValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function fromFsValue(val: FsValue | undefined): unknown {
  if (!val) return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) {
    return (val.arrayValue.values || []).map((v) => fromFsValue(v));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = fromFsValue(v);
    }
    return out;
  }
  return undefined;
}

function fromFsFields(fields: Record<string, FsValue> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [k, v] of Object.entries(fields)) {
    out[k] = fromFsValue(v);
  }
  return out;
}

function toFsFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFsValue(v);
    }
  }
  return fields;
}

function cleanPlain<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

export class FirestoreRestStore implements StoreAdapter {
  readonly mode = 'firestore' as const;
  private readonly projectId: string;
  private readonly databaseId: string;
  private readonly clientEmail: string;
  private readonly privateKey: string;
  private readonly dbRootPath: string;
  private readonly docsBaseUrl: string;
  private lockChain: Promise<void> = Promise.resolve();
  private lastKnownDocs = new Map<string, string>();
  private bookingBaselines = new WeakMap<StoreData, Map<string, BookingRecord>>();
  private stateFences = new WeakMap<StoreData,FsDocument|null>();
  private bookingActionScopes=new WeakMap<StoreData,{booking:FsDocument;bus:FsDocument|null;boss:FsDocument|null;fence:FsDocument|null}>();
  private syncVersionCounter = 0;

  constructor(env: AppEnv) {
    this.projectId = getFirebaseProjectId(env);
    this.databaseId = getFirebaseDatabaseId(env);
    this.clientEmail = (env.FIREBASE_CLIENT_EMAIL || '').trim();
    this.privateKey = (env.FIREBASE_PRIVATE_KEY || '').trim();
    if (!this.projectId || !this.clientEmail || !this.privateKey) {
      throw new Error(
        'Konfigurasi Service Account Firestore (FIREBASE_CLIENT_EMAIL / FIREBASE_PRIVATE_KEY) belum lengkap.',
      );
    }
    this.dbRootPath = `projects/${this.projectId}/databases/${this.databaseId}`;
    this.docsBaseUrl = `https://firestore.googleapis.com/v1/${this.dbRootPath}/documents`;
  }

  async getSecondaryPayment(email: string): Promise<SecondaryPaymentDestination | null> {
    const row = await this.getDoc('bus_secondary_payment', await sha256Hex(email), await this.getToken());
    if (!row || row.ownerEmail !== email) return null;
    return { bankName: String(row.bankName || ''), accountNumber: String(row.accountNumber || ''), accountHolder: String(row.accountHolder || ''), qrPayload: String(row.qrPayload || '') };
  }
  async setSecondaryPayment(email: string, destination: SecondaryPaymentDestination): Promise<void> {
    const token = await this.getToken();
    await this.commitWrites([{ update: {
      name: this.docResourceName('bus_secondary_payment', await sha256Hex(email)),
      fields: toFsFields({ ...destination, ownerEmail: email, updatedAt: new Date().toISOString() }),
    } }], token);
  }
  async getSecondaryAdmin(email: string): Promise<SecondaryAdmin | null> {
    const d = await this.getDoc('bus_secondary_admins', await sha256Hex(email), await this.getToken());
    return d && d.email === email && typeof d.active === 'boolean' ? d as unknown as SecondaryAdmin : null;
  }
  async listSecondaryAdmins(): Promise<SecondaryAdmin[]> {
    const rows = await this.listCollection('bus_secondary_admins', await this.getToken());
    return rows.filter(d => typeof d.email === 'string' && typeof d.active === 'boolean') as unknown as SecondaryAdmin[];
  }
  private async readVersioned(collection: string, id: string, token: string): Promise<FsDocument|null> {
    const url=this.docsBaseUrl+'/'+collection+'/'+safeDocId(id);
    for(let attempt=0;attempt<3;attempt++){
      let res:Response;
      try{res=await fetch(url,{headers:{Authorization:'Bearer '+token}});}
      catch{
        if(attempt===2)throw new Error('Koneksi database BUS terputus. Coba lagi.');
        await new Promise(resolve=>setTimeout(resolve,200*(attempt+1)));continue;
      }
      if(res.status===404)return null;
      if(res.ok)return await res.json() as FsDocument;
      // Do not retry a quota-exhausted request: a daily cap cannot be fixed by
      // immediate retries, and retry storms consume additional resources.
      if(res.status>=500&&attempt<2){
        await res.body?.cancel().catch(()=>undefined);
        await new Promise(resolve=>setTimeout(resolve,200*(attempt+1)));continue;
      }
      if(res.status===429){
        const error=new Error('Kuota layanan database BUS tercapai (429). Periksa Firestore Usage.');
        Object.assign(error,{statusCode:429});throw error;
      }
      if(res.status===401||res.status===403)throw new Error('Akses server ke database BUS ditolak ('+res.status+'). Periksa akun layanan dan izin Firestore.');
      throw new Error('Database BUS gagal dibaca ('+res.status+'). Coba lagi.');
    }
    throw new Error('Database BUS belum dapat diakses.');
  }
  private versionedWrite(collection:string,id:string,fields:Record<string,unknown>,old:FsDocument|null) {
    return {update:{name:this.docResourceName(collection,id),fields:toFsFields(fields)},currentDocument:old?.updateTime?{updateTime:old.updateTime}:{exists:false}};
  }
  async setSecondaryAdmin(record: SecondaryAdmin): Promise<void> {
    if (!Number.isInteger(record.regionSlot) || record.regionSlot!<1 || record.regionSlot!>50 || !record.regionName) throw new RegionQuotaError('Daerah wajib diisi (slot 1-50).');
    const token=await this.getToken(), id=await sha256Hex(record.email);
    const slot=String(record.regionSlot), nameId=await sha256Hex(record.regionName.toLowerCase());
    const [old,slotDoc,nameDoc]=await Promise.all([this.readVersioned('bus_secondary_admins',id,token),this.readVersioned('bus_region_slots',slot,token),this.readVersioned('bus_region_names',nameId,token)]);
    const previous=fromFsFields(old?.fields);
    if(previous.regionSlot && (previous.regionSlot!==record.regionSlot || previous.regionName!==record.regionName)) throw new RegionQuotaError('Identitas daerah tidak boleh dipindahkan.');
    if([slotDoc,nameDoc].some(d=>d && fromFsFields(d.fields).email!==record.email))throw new RegionQuotaError('Daerah sudah terdaftar.');
    await this.commitWrites([
      this.versionedWrite('bus_secondary_admins',id,{...record},old),
      this.versionedWrite('bus_region_slots',slot,{email:record.email,regionName:record.regionName},slotDoc),
      this.versionedWrite('bus_region_names',nameId,{email:record.email,regionSlot:record.regionSlot},nameDoc),
    ],token);
  }
  async getRegionQuota(email:string): Promise<RegionQuota> {
    const doc=await this.readVersioned('bus_region_tokens',await sha256Hex(email),await this.getToken());
    return quotaFrom(fromFsFields(doc?.fields));
  }
  async addRegionTokens(email:string,amount:number,requestId:string,actor:string):Promise<void> {
    const token=await this.getToken(), id=await sha256Hex(email), logId=await sha256Hex(email+':'+requestId);
    const [old,log,marker,fence]=await Promise.all([this.readVersioned('bus_region_tokens',id,token),this.readVersioned('bus_token_refills',logId,token),this.readVersioned('bus_purge_markers',id,token),this.readVersioned('bus_state_fence','global',token)]);
    const oldRefills=fromFsFields(marker?.fields).refills;
    if(log||(Array.isArray(oldRefills)&&oldRefills.includes(logId)))return;
    const q=quotaFrom(fromFsFields(old?.fields));
    if(!Number.isSafeInteger(amount)||amount<1||q.remaining+amount>1000000)throw new RegionQuotaError('Jumlah token tidak valid.');
    q.remaining+=amount;
    await this.commitWrites([this.versionedWrite('bus_region_tokens',id,{...q,email},old),this.versionedWrite('bus_token_refills',logId,{email,amount,actor,createdAt:new Date().toISOString()},null),this.versionedWrite('bus_state_fence','global',{revision:randomHex(16)},fence)],token);
  }
  async getPurgedIdentifiers():Promise<Set<string>>{
    const rows=await this.listCollection('bus_purge_markers',await this.getToken());
    return new Set(rows.flatMap(r=>Array.isArray(r.identifiers)?r.identifiers.filter((h):h is string=>typeof h==='string'):[]));
  }
  async purgeRegion(email:string,slot:number):Promise<PurgeResult>{
    const token=await this.getToken(),id=await sha256Hex(email);
    const data=await this.readState(),fence=this.stateFences.get(data)??null;
    const plan=planRegionPurge(data,email,slot);
    const [backupRows,refillRows,locks,marker,quota]=await Promise.all([
      this.listCollection('backup_payloads',token,true),this.listCollection('bus_token_refills',token,true),
      this.listCollection('seat_locks',token,true),this.readVersioned('bus_purge_markers',id,token),this.readVersioned('bus_region_tokens',id,token),
    ]);
    const identifiers=new Set(plan.identifiers);
    const writes:Array<Record<string,unknown>>=plan.deletes.map(d=>({delete:this.docResourceName(d.collection,d.id)}));
    for(const busId of plan.buses)writes.push({update:{name:this.docResourceName('buses',busId),fields:toFsFields({walletBalance:0})},updateMask:{fieldPaths:['walletBalance']},currentDocument:{exists:true}});
    for(const bossId of plan.bosses)writes.push({update:{name:this.docResourceName('bosses',bossId),fields:toFsFields({walletBalance:0})},updateMask:{fieldPaths:['walletBalance']},currentDocument:{exists:true}});
    for(const row of backupRows){
      if(typeof row.payloadJson!=='string'||typeof row.__docId!=='string')throw new RegionQuotaError('Cadangan tidak dapat dibaca; tidak ada data dihapus.');
      const b=scrubRegionBackup(row.payloadJson,email,slot);
      for(const key of b.plan.identifiers)identifiers.add(key);
      if(b.payload!==row.payloadJson){
        writes.push({update:{name:this.docResourceName('backup_payloads',row.__docId),fields:toFsFields({payloadJson:b.payload})},updateMask:{fieldPaths:['payloadJson']},currentDocument:{exists:true}});
        const meta=data.backups.find(m=>m.id===row.__docId);
        if(meta)writes.push({update:{name:this.docResourceName('backups',meta.id),fields:toFsFields({recordCounts:{...meta.recordCounts,bookings:b.bookingCount}})},updateMask:{fieldPaths:['recordCounts']},currentDocument:{exists:true}});
      }
    }
    for(const lock of locks)if(typeof lock.orderId==='string'&&identifiers.has(lock.orderId.toUpperCase())){const old=await this.readVersioned('seat_locks',String(lock.__docId),token);if(old&&fromFsFields(old.fields).orderId===lock.orderId)writes.push({delete:this.docResourceName('seat_locks',String(lock.__docId)),currentDocument:{updateTime:old.updateTime}});}
    const refills=refillRows.filter(r=>r.email===email);
    for(const r of refills)writes.push({delete:this.docResourceName('bus_token_refills',String(r.__docId))});
    if(quota)writes.push({delete:this.docResourceName('bus_region_tokens',id)});
    const prior=fromFsFields(marker?.fields);
    const hashes=[...new Set([...(Array.isArray(prior.identifiers)?prior.identifiers:[]),...await Promise.all([...identifiers].map(k=>sha256Hex(k)))])];
    const refillHashes=[...new Set([...(Array.isArray(prior.refills)?prior.refills:[]),...refills.map(r=>String(r.__docId))])];
    if(hashes.length+refillHashes.length>10000)throw new RegionQuotaError('Batas penanda penghapusan tercapai; tidak ada data dihapus.');
    writes.push(this.versionedWrite('bus_purge_markers',id,{identifiers:hashes,refills:refillHashes},marker));
    writes.push(this.versionedWrite('bus_state_fence','global',{revision:randomHex(16)},fence));
    writes.push({update:{name:this.docResourceName('public_sync','state'),fields:toFsFields({id:'state',version:Date.now(),lastEvent:'region_purged',updatedAt:new Date().toISOString()})}});
    if(writes.length>400)throw new RegionQuotaError('Penghapusan melebihi 400 operasi atomik; tidak ada data dihapus.');
    await this.commitWrites(writes,token);
    this.lastKnownDocs.clear();
    return {bookings:plan.bookings,ledger:plan.ledger,topups:plan.topups,backups:backupRows.length,tokenRefills:refills.length};
  }
  async assignConductor(busId: string, email: string, actor: string): Promise<boolean> {
    const token = await this.getToken();
    const fence=await this.readVersioned('bus_state_fence','global',token);
    const existing = await this.getDoc('buses', busId, token);
    if (!existing) return false;
    const now = new Date().toISOString();
    await this.commitWrites([
      { update: { name: this.docResourceName('buses', busId), fields: toFsFields({ conductorEmail: email }) },
        updateMask: { fieldPaths: ['conductorEmail'] }, currentDocument: { exists: true } },
      { update: { name: this.docResourceName('bus_access_audit', randomHex(16)),
        fields: toFsFields({ busId, email, actor, updatedAt: now }) } },
      this.versionedWrite('bus_state_fence','global',{revision:randomHex(16)},fence),
    ], token);
    return true;
  }

  // Cron preflight: a single-field equality query uses the standard Firestore
  // index and projects only the expiry timestamp. Do not scan paid/history docs.
  // Cursor pagination only over pending reservations, never the entire history.
  async expiredPendingPage(nowMs=Date.now()):Promise<{codes:string[];legacy:boolean}>{
    const token=await this.getToken();const codes:string[]=[];let cursor:string|undefined;let legacy=false;
    do{
      const structuredQuery:Record<string,unknown>={from:[{collectionId:'bookings'}],select:{fields:[{fieldPath:'paymentHoldExpiresAt'},{fieldPath:'bookingCode'}]},where:{fieldFilter:{field:{fieldPath:'paymentStatus'},op:'EQUAL',value:{stringValue:'pending'}}},orderBy:[{field:{fieldPath:'__name__'},direction:'ASCENDING'}],limit:20};
      if(cursor)structuredQuery.startAt={values:[{referenceValue:cursor}],before:false};
      const res=await fetch(this.docsBaseUrl+':runQuery',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({structuredQuery})});
      if(!res.ok){const error=new Error('Pemeriksaan booking pending gagal ('+res.status+').');Object.assign(error,{statusCode:res.status});throw error;}
      const rows=await res.json() as {document?:FsDocument}[];const docs=rows.flatMap(row=>row.document?[row.document]:[]);
      for(const doc of docs){
        const fields=fromFsFields(doc.fields),expiry=Date.parse(String(fields.paymentHoldExpiresAt||''));
        if(!Number.isFinite(expiry)||expiry>nowMs)continue;
        const code=String(fields.bookingCode||'').trim().toUpperCase();
        if(/^M3C-[A-Z0-9-]{3,90}$/.test(code))codes.push(code);else legacy=true;
      }
      cursor=docs.length===20?docs[19].name:undefined;
      // Limit each scheduled run to at most 20 targeted expirations.
    }while(cursor&&codes.length<20&&!legacy);
    return {codes:codes.slice(0,20),legacy};
  }

  async checkConnection(): Promise<boolean> {
    const token = await this.getToken();
    const response = await fetch(this.docsBaseUrl+'/system_settings?pageSize=1', {headers:{Authorization:'Bearer '+token}});
    return response.ok;
  }

  private async getToken(): Promise<string> {
    return getGoogleAccessToken(this.clientEmail, this.privateKey);
  }

  private docResourceName(collection: string, docId: string): string {
    return `${this.dbRootPath}/documents/${collection}/${safeDocId(docId)}`;
  }

  private async listCollection(collection: string, token: string, includeDocId=false): Promise<Array<Record<string, unknown>>> {
    const results: Array<Record<string, unknown>> = [];
    let pageToken = '';
    do {
      const params = new URLSearchParams({pageSize:collection==='bookings'?'20':'300'});
      if (pageToken) params.set('pageToken', pageToken);
      const res = await fetch(`${this.docsBaseUrl}/${collection}?${params.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 404) break;
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Firestore list ${collection} error (${res.status}): ${text.slice(0, 200)}`);
      }
      const json = (await res.json()) as { documents?: FsDocument[]; nextPageToken?: string };
      for (const d of json.documents || []) {
        const parsed = fromFsFields(d.fields);
        const rawId = d.name?.split('/').pop() || '';
        const cacheKey = `${collection}/${rawId}`;
        this.lastKnownDocs.set(cacheKey, JSON.stringify(parsed));
        results.push(includeDocId?{...parsed,__docId:rawId}:parsed);
      }
      pageToken = json.nextPageToken || '';
    } while (pageToken);
    return results;
  }

  private async getDoc(
    collection: string,
    docId: string,
    token: string,
  ): Promise<Record<string, unknown> | null> {
    const res = await fetch(`${this.docsBaseUrl}/${collection}/${safeDocId(docId)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.status === 404) return null;
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `Firestore get ${collection}/${docId} error (${res.status}): ${text.slice(0, 200)}`,
      );
    }
    const docJson = (await res.json()) as FsDocument;
    const parsed = fromFsFields(docJson.fields);
    this.lastKnownDocs.set(`${collection}/${safeDocId(docId)}`, JSON.stringify(parsed));
    return parsed;
  }

  private async commitWrites(
    writes: Array<Record<string, unknown>>,
    token: string,
    transaction?: string,
  ): Promise<void> {
    if (writes.length === 0) return;
    const url = `https://firestore.googleapis.com/v1/${this.dbRootPath}/documents:commit`;
    // Batch into chunks of 400 when not inside explicit transaction
    const chunkSize = transaction ? writes.length : 400;
    for (let i = 0; i < writes.length; i += chunkSize) {
      const chunk = writes.slice(i, i + chunkSize);
      const body: Record<string, unknown> = { writes: chunk };
      if (transaction) body.transaction = transaction;
      const res = await fetch(url, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const err = new Error(`Firestore commit error (${res.status}): ${text.slice(0, 300)}`);
        (err as Error & { statusCode?: number }).statusCode = res.status;
        throw err;
      }
    }
  }

  // Old bookings use ORD document IDs. Exact indexed lookup avoids migration.
  private async findBookingDocument(code:string,token:string):Promise<FsDocument|null>{
    const res=await fetch(this.docsBaseUrl+':runQuery',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({structuredQuery:{from:[{collectionId:'bookings'}],where:{fieldFilter:{field:{fieldPath:'bookingCode'},op:'EQUAL',value:{stringValue:code}}},limit:1}})});
    if(!res.ok){const err=new Error('Pencarian kode booking gagal ('+res.status+').');Object.assign(err,{statusCode:res.status});throw err;}
    const rows=await res.json() as {document?:FsDocument}[];
    const d=rows.find(row=>row.document)?.document;
    return d?.name&&d.updateTime?d:null;
  }
  async readBookingByCode(code:string,markArrival=false):Promise<BookingRecord|null>{
    const token=await this.getToken();
    const d=await this.findBookingDocument(code,token);
    if(!d?.name||!d.updateTime)return null;
    const b=fromFsFields(d.fields) as unknown as BookingRecord;
    if(b.archived||b.bookingCode?.toUpperCase()!==code)return null;
    if(markArrival&&canMarkArrival(b)&&!b.arrivalRequestedAt){
      const arrivalRequestedAt=new Date().toISOString();
      // Preserve versioned financial mutations: arrival and fence commit together.
      await this.commitWrites([
        {update:{name:d.name,fields:toFsFields({arrivalRequestedAt})},updateMask:{fieldPaths:['arrivalRequestedAt']},currentDocument:{updateTime:d.updateTime}},
        {update:{name:this.docResourceName('bus_state_fence','global'),fields:toFsFields({revision:randomHex(16)})}}
      ],token);
      b.arrivalRequestedAt=arrivalRequestedAt;
      this.lastKnownDocs.delete('bookings/'+b.id);
    }
    return b;
  }
  // Financial action state: load only the target booking, current armada and
  // original commission owner (for refunds). Legacy token bookings retain
  // their established settlement path until they are completed.
  async readBookingActionState(code:string,action:'pay'|'checkin'|'reject'):Promise<StoreData>{
    const token=await this.getToken();
    const fence=await this.readVersioned('bus_state_fence','global',token);
    const document=await this.findBookingDocument(code,token);
    const b=document?fromFsFields(document.fields) as unknown as BookingRecord:null;
    const state=createCleanBootstrapStore();
    state.bookings=[];state.buses=[];state.bosses=[];state.routes=[];state.drivers=[];
    state.bossTopups=[];state.walletTransactions=[];state.paymentQrHistory=[];state.seatBlocks=[];state.auditLogs=[];state.backups=[];
    if(!document||!b||b.archived||b.bookingCode?.toUpperCase()!==code)return state;
    if(!b.doorPayment||!b.commissionDebit||b.secondaryPaymentEmail)return this.readState();
    const bus=b.busId?await this.readVersioned('buses',b.busId,token):null;
    const boss=action==='reject'&&b.commissionDebit.bossId?await this.readVersioned('bosses',b.commissionDebit.bossId,token):null;
    state.bookings=[b];
    if(bus)state.buses=[fromFsFields(bus.fields) as unknown as BusUnit];
    if(boss)state.bosses=[fromFsFields(boss.fields) as unknown as BossAccount];
    this.bookingActionScopes.set(state,{booking:document,bus,boss,fence});
    return state;
  }
  async saveBookingActionState(next:StoreData,meta:SyncBroadcastMeta,seatChange?:'paid'|'release'):Promise<void>{
    const scope=this.bookingActionScopes.get(next);
    const b=next.bookings.find(x=>x.bookingCode===meta.bookingCode);
    if(!b)throw new RegionQuotaError('Booking tidak ditemukan.');
    if(!scope){
      const params={routeId:b.routeId,date:b.date,departureTime:b.departureTime,seatNumbers:b.seatNumbers,orderId:b.id};
      if(seatChange==='paid')await this.markSeatLocksPaid(params);
      if(seatChange==='release')await this.releaseSeatLocks(params);
      return this.saveState(next,{syncMeta:meta});
    }
    const token=await this.getToken();
    if(!scope.booking.name||!scope.booking.updateTime||next.bookings.length!==1)throw new RegionQuotaError('Snapshot booking tidak valid.');
    const writes:Array<Record<string,unknown>>=[
      {update:{name:scope.booking.name,fields:toFsFields(cleanPlain(b) as unknown as Record<string,unknown>)},currentDocument:{updateTime:scope.booking.updateTime}}
    ];
    // Only change wallets on refund; preserve all other fleet and owner fields.
    for(const [old,record] of [[scope.bus,next.buses[0]],[scope.boss,next.bosses[0]]] as const){
      if(old?.name&&old.updateTime&&record&&Number(fromFsFields(old.fields).walletBalance??0)!==Number(record.walletBalance??0)){
        writes.push({update:{name:old.name,fields:toFsFields({walletBalance:record.walletBalance??0})},updateMask:{fieldPaths:['walletBalance']},currentDocument:{updateTime:old.updateTime}});
      }
    }
    for(const tx of next.walletTransactions)writes.push(this.versionedWrite('wallet_transactions',tx.id,cleanPlain(tx) as unknown as Record<string,unknown>,null));
    for(const log of next.auditLogs)writes.push(this.versionedWrite('audit_logs',log.id,cleanPlain(log) as unknown as Record<string,unknown>,null));
    if(seatChange){
      for(const seat of b.seatNumbers){
        const id=this.seatLockDocId(b.routeId,b.date,b.departureTime,seat);
        const old=await this.readVersioned('seat_locks',id,token);
        if(!old||fromFsFields(old.fields).orderId!==b.id){
          if(seatChange==='paid')throw new RegionQuotaError('Kunci kursi tidak tersedia. Segarkan booking sebelum menerima pembayaran.');
          continue;
        }
        if(seatChange==='paid'){
          writes.push(this.versionedWrite('seat_locks',id,{...fromFsFields(old.fields),status:'paid',holdExpiresAt:'2099-12-31T23:59:59.000Z',updatedAt:new Date().toISOString()},old));
        }else if(old.updateTime){
          writes.push({delete:this.docResourceName('seat_locks',id),currentDocument:{updateTime:old.updateTime}});
        }
      }
    }
    // One atomic commit: one booking write, plus only necessary locks/ledger/
    // wallets/audit. Fence protects against other Workers' full-state writes.
    writes.push(this.versionedWrite('bus_state_fence','global',{revision:randomHex(16)},scope.fence));
    await this.commitWrites(writes,token);
    this.bookingActionScopes.delete(next);
    this.lastKnownDocs.delete('bookings/'+b.id);
    if(b.busId)this.lastKnownDocs.delete('buses/'+b.busId);
    if(b.commissionDebit?.bossId)this.lastKnownDocs.delete('bosses/'+b.commissionDebit.bossId);
  }
  async readBusById(id:string):Promise<BusUnit|null>{
    return await this.getDoc('buses',id,await this.getToken()) as unknown as BusUnit|null;
  }
  async readBookingPage(busId?:string,cursor?:string):Promise<{bookings:BookingRecord[];nextCursor:string|null}>{
    const token=await this.getToken();
    const structuredQuery:Record<string,unknown>={from:[{collectionId:'bookings'}],orderBy:[{field:{fieldPath:'__name__'},direction:'ASCENDING'}],limit:20};
    if(busId)structuredQuery.where={fieldFilter:{field:{fieldPath:'busId'},op:'EQUAL',value:{stringValue:busId}}};
    if(cursor)structuredQuery.startAt={values:[{referenceValue:this.docResourceName('bookings',cursor)}],before:false};
    const res=await fetch(this.docsBaseUrl+':runQuery',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({structuredQuery})});
    if(!res.ok){const err=new Error('Daftar booking gagal ('+res.status+').');Object.assign(err,{statusCode:res.status});throw err;}
    const rows=await res.json() as {document?:FsDocument}[];
    const docs=rows.flatMap(row=>row.document?[row.document]:[]);
    return {bookings:docs.map(d=>fromFsFields(d.fields) as unknown as BookingRecord),nextCursor:docs.length===20?(docs[19].name?.split('/').pop()||null):null};
  }
  async readState(scope:'full'|'identity'|'public'='full'):Promise<StoreData>{
    const token=await this.getToken();
    const full=scope==='full';
    const fence=full?await this.readVersioned('bus_state_fence','global',token):null;
    const [
      routesRaw,
      busesRaw,
      bossesRaw,
      driversRaw,
      bookingsRaw,
      topupsRaw,
      walletTxRaw,
      qrRaw,
      seatBlocksRaw,
      auditLogsRaw,
      backupsRaw,
      settingsDoc,
      syncDoc,
    ] = await Promise.all([
      this.listCollection('routes', token),
      this.listCollection('buses', token),
      scope==='public'?Promise.resolve([]):this.listCollection('bosses', token),
      full?this.listCollection('drivers', token):Promise.resolve([]),
      full?this.listCollection('bookings', token):Promise.resolve([]),
      full?this.listCollection('boss_topups', token):Promise.resolve([]),
      full?this.listCollection('wallet_transactions', token):Promise.resolve([]),
      full?this.listCollection('payment_qr', token):Promise.resolve([]),
      full?this.listCollection('seat_blocks', token):Promise.resolve([]),
      full?this.listCollection('audit_logs', token):Promise.resolve([]),
      full?this.listCollection('backups', token):Promise.resolve([]),
      this.getDoc('system_settings', 'global', token),
      full?this.getDoc('public_sync', 'state', token):Promise.resolve(null),
    ]);

    if (syncDoc && typeof syncDoc.version === 'number') {
      this.syncVersionCounter = Math.max(this.syncVersionCounter, syncDoc.version);
    }

    const isFreshDatabase =
      !settingsDoc && routesRaw.length === 0 && busesRaw.length === 0 && bossesRaw.length === 0;

    if (isFreshDatabase) {
      if(!full)return this.readState('full');
      const bootstrap = createCleanBootstrapStore();
      this.stateFences.set(bootstrap,fence);
      await this.saveState(bootstrap, {
        syncMeta: { eventType: 'bootstrap_initialized' },
      });
      return bootstrap;
    }

    const pricing: Partial<PricingSettings> = settingsDoc
      ? {
          m3carCommissionType:
            settingsDoc.m3carCommissionType === 'fixed' ? 'fixed' : 'percent',
          m3carCommissionValue: Number(settingsDoc.m3carCommissionValue ?? DEFAULT_PRICING.m3carCommissionValue),
          extraFeeName: String(settingsDoc.extraFeeName ?? DEFAULT_PRICING.extraFeeName),
          extraFeeAmount: Number(settingsDoc.extraFeeAmount ?? DEFAULT_PRICING.extraFeeAmount),
        }
      : {};

    const generalSettings: Partial<GeneralSettings> = settingsDoc
      ? {
          tripAnnouncement: String(
            settingsDoc.tripAnnouncement ?? DEFAULT_GENERAL_SETTINGS.tripAnnouncement,
          ),
          bookingEnabled: settingsDoc.bookingEnabled !== false,
          maxSeatsPerBooking: Number(
            settingsDoc.maxSeatsPerBooking ?? DEFAULT_GENERAL_SETTINGS.maxSeatsPerBooking,
          ),
          allowSameDayBooking: settingsDoc.allowSameDayBooking !== false,
          requireWhatsappValidation: settingsDoc.requireWhatsappValidation !== false,
          defaultPriceFallback: Number(
            settingsDoc.defaultPriceFallback ?? DEFAULT_GENERAL_SETTINGS.defaultPriceFallback,
          ),
        }
      : {};

    const auditSorted = (auditLogsRaw as unknown as AuditLogEntry[]).sort(
      (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime(),
    );
    const backupsSorted = (backupsRaw as unknown as BackupSnapshotMeta[]).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    const walletSorted = (walletTxRaw as unknown as WalletTransactionRecord[]).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );
    const topupsSorted = (topupsRaw as unknown as BossTopupRecord[]).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
    );

    const hydrated = hydrateStore({
      routes: routesRaw as unknown as RouteDefinition[],
      buses: busesRaw as unknown as BusUnit[],
      bosses: bossesRaw as unknown as BossAccount[],
      drivers: driversRaw as unknown as DriverMember[],
      bookings: bookingsRaw as unknown as BookingRecord[],
      bossTopups: topupsSorted,
      walletTransactions: walletSorted,
      paymentQrHistory: qrRaw as unknown as PaymentQrConfig[],
      seatBlocks: seatBlocksRaw as unknown as SeatBlockRule[],
      auditLogs: auditSorted,
      backups: backupsSorted,
      pricing: { ...DEFAULT_PRICING, ...pricing },
      generalSettings: { ...DEFAULT_GENERAL_SETTINGS, ...generalSettings },
    });

    if(!full)return hydrated;
    const afterFence=await this.readVersioned('bus_state_fence','global',token);
    if(afterFence?.updateTime!==fence?.updateTime)throw new RegionQuotaError('Data berubah saat dibaca; coba lagi.');
    this.stateFences.set(hydrated,fence);
    this.bookingBaselines.set(hydrated,new Map(hydrated.bookings.map(b=>[b.id,cleanPlain(b)])));
    return hydrated;
  }

  private stageCollectionWrites(
    collection: string,
    items: Array<Record<string, unknown>>,
    writes: Array<Record<string, unknown>>,
    nextCacheEntries: Map<string, string>,
  ) {
    for (const rawItem of items) {
      const cleaned = cleanPlain(rawItem);
      const id = safeDocId(String(cleaned.id || 'item'));
      cleaned.id = id;
      const cacheKey = `${collection}/${id}`;
      const serialized = JSON.stringify(cleaned);
      nextCacheEntries.set(cacheKey, serialized);
      if (this.lastKnownDocs.get(cacheKey) !== serialized) {
        writes.push({
          update: {
            name: this.docResourceName(collection, id),
            fields: toFsFields(cleaned),
          },
        });
      }
    }
  }

  async saveState(
    next: StoreData,
    options?: {
      syncMeta?: SyncBroadcastMeta;
      deletedDocs?: Array<{ collection: string; id: string }>;
    },
  ): Promise<void> {
    const token = await this.getToken();
    const writes: Array<Record<string, unknown>> = [];
    const nextCacheEntries = new Map<string, string>();
    if(!this.stateFences.has(next))throw new RegionQuotaError('Snapshot tidak sah; muat ulang.');
    const fence=this.stateFences.get(next)??null;
    const baseline=this.bookingBaselines.get(next) ?? new Map<string,BookingRecord>();
    if(next.bookings.some(b=>!baseline.has(b.id))){
      const purged=await this.getPurgedIdentifiers();
      for(const b of next.bookings)if(!baseline.has(b.id)&&(await Promise.all(bookingIdentifiers(b).map(k=>sha256Hex(k)))).some(k=>purged.has(k)))throw new RegionQuotaError('Transaksi yang dihapus tidak dapat dipulihkan.');
    }
    const quotaUpdates=new Map<string,{id:string,old:FsDocument|null,q:RegionQuota}>();
    for(const b of next.bookings){
      if(!b.secondaryPaymentEmail)continue;
      const old=baseline.get(b.id);
      if(old?.paymentStatus===b.paymentStatus)continue;
      let entry=quotaUpdates.get(b.secondaryPaymentEmail);
      if(!entry){const id=await sha256Hex(b.secondaryPaymentEmail);const doc=await this.readVersioned('bus_region_tokens',id,token);entry={id,old:doc,q:quotaFrom(fromFsFields(doc?.fields))};quotaUpdates.set(b.secondaryPaymentEmail,entry);}
      applyQuotaChanges(entry.q,old,b);
    }
    for(const [email,entry] of quotaUpdates)writes.push(this.versionedWrite('bus_region_tokens',entry.id,{...entry.q,email},entry.old));

    this.stageCollectionWrites('routes', next.routes as unknown as Array<Record<string, unknown>>, writes, nextCacheEntries);
    this.stageCollectionWrites('buses', next.buses as unknown as Array<Record<string, unknown>>, writes, nextCacheEntries);
    this.stageCollectionWrites('bosses', next.bosses as unknown as Array<Record<string, unknown>>, writes, nextCacheEntries);
    this.stageCollectionWrites('drivers', next.drivers as unknown as Array<Record<string, unknown>>, writes, nextCacheEntries);
    this.stageCollectionWrites('bookings', next.bookings as unknown as Array<Record<string, unknown>>, writes, nextCacheEntries);
    this.stageCollectionWrites('boss_topups', next.bossTopups as unknown as Array<Record<string, unknown>>, writes, nextCacheEntries);
    this.stageCollectionWrites(
      'wallet_transactions',
      next.walletTransactions.slice(0, 250) as unknown as Array<Record<string, unknown>>,
      writes,
      nextCacheEntries,
    );
    this.stageCollectionWrites('payment_qr', next.paymentQrHistory as unknown as Array<Record<string, unknown>>, writes, nextCacheEntries);
    this.stageCollectionWrites('seat_blocks', next.seatBlocks as unknown as Array<Record<string, unknown>>, writes, nextCacheEntries);
    this.stageCollectionWrites(
      'audit_logs',
      next.auditLogs.slice(0, 200) as unknown as Array<Record<string, unknown>>,
      writes,
      nextCacheEntries,
    );
    this.stageCollectionWrites('backups', next.backups as unknown as Array<Record<string, unknown>>, writes, nextCacheEntries);

    const nowIso = new Date().toISOString();
    const globalSettingsDoc: Record<string, unknown> = cleanPlain({
      id: 'global',
      tripAnnouncement: next.generalSettings.tripAnnouncement,
      bookingEnabled: next.generalSettings.bookingEnabled,
      maxSeatsPerBooking: next.generalSettings.maxSeatsPerBooking,
      allowSameDayBooking: next.generalSettings.allowSameDayBooking,
      requireWhatsappValidation: next.generalSettings.requireWhatsappValidation,
      defaultPriceFallback: next.generalSettings.defaultPriceFallback,
      m3carCommissionType: next.pricing.m3carCommissionType,
      m3carCommissionValue: next.pricing.m3carCommissionValue,
      extraFeeName: next.pricing.extraFeeName,
      extraFeeAmount: next.pricing.extraFeeAmount,
      updatedAt: nowIso,
    });
    const settingsCacheKey = 'system_settings/global';
    const settingsSerialized = JSON.stringify(globalSettingsDoc);
    nextCacheEntries.set(settingsCacheKey, settingsSerialized);
    if (this.lastKnownDocs.get(settingsCacheKey) !== settingsSerialized) {
      writes.push({
        update: {
          name: this.docResourceName('system_settings', 'global'),
          fields: toFsFields(globalSettingsDoc),
        },
      });
    }

    if (options?.deletedDocs) {
      for (const del of options.deletedDocs) {
        const cleanId = safeDocId(del.id);
        writes.push({ delete: this.docResourceName(del.collection, cleanId) });
        this.lastKnownDocs.delete(`${del.collection}/${cleanId}`);
      }
    }

    if (options?.syncMeta || writes.length > 0) {
      this.syncVersionCounter = Math.max(Date.now(), this.syncVersionCounter + 1);
      const syncPayload: Record<string, unknown> = {
        id: 'state',
        version: this.syncVersionCounter,
        lastEvent: options?.syncMeta?.eventType || 'state_updated',
        routeId: options?.syncMeta?.routeId || '',
        date: options?.syncMeta?.date || '',
        departureTime: options?.syncMeta?.departureTime || '',
        updatedAt: nowIso,
      };
      writes.push({
        update: {
          name: this.docResourceName('public_sync', 'state'),
          fields: toFsFields(syncPayload),
        },
      });
    }

    const revision=randomHex(16);
    writes.push(this.versionedWrite('bus_state_fence','global',{revision},fence));
    if(writes.length>400)throw new RegionQuotaError('Operasi terlalu besar untuk commit atomik; tidak ada data diubah.');
    await this.commitWrites(writes, token);
    const committedFence=await this.readVersioned('bus_state_fence','global',token);
    if(fromFsFields(committedFence?.fields).revision===revision)this.stateFences.set(next,committedFence);else this.stateFences.delete(next);
    this.bookingBaselines.set(next,new Map(next.bookings.map(b=>[b.id,cleanPlain(b)])));
    for (const [k, v] of nextCacheEntries.entries()) {
      this.lastKnownDocs.set(k, v);
    }
  }

  withLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.lockChain.then(fn, fn);
    this.lockChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  private seatLockDocId(routeId: string, date: string, departureTime: string, seat: number): string {
    return `${safeDocId(routeId)}__${date}__${departureTime.replace(':', '')}__S${seat}`;
  }

  async acquireSeatLocks(
    params: SeatLockAcquireParams,
  ): Promise<{ ok: true } | { ok: false; conflictedSeats: number[] }> {
    const token = await this.getToken();
    const nowMs = params.nowMs ?? Date.now();
    const beginUrl = `https://firestore.googleapis.com/v1/${this.dbRootPath}/documents:beginTransaction`;
    const beginRes = await fetch(beginUrl, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ options: { readWrite: {} } }),
    });
    if (!beginRes.ok) {
      const txt = await beginRes.text().catch(() => '');
      throw new Error(`Firestore beginTransaction failed (${beginRes.status}): ${txt.slice(0, 200)}`);
    }
    const { transaction } = (await beginRes.json()) as { transaction: string };
    const rollback = async () => {
      await fetch(`https://firestore.googleapis.com/v1/${this.dbRootPath}/documents:rollback`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ transaction }),
      }).catch(() => undefined);
    };

    try {
      const docNames = params.seatNumbers.map((seat) =>
        this.docResourceName(
          'seat_locks',
          this.seatLockDocId(params.routeId, params.date, params.departureTime, seat),
        ),
      );
      const batchGetRes = await fetch(
        `https://firestore.googleapis.com/v1/${this.dbRootPath}/documents:batchGet`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ documents: docNames, transaction }),
        },
      );
      if (!batchGetRes.ok) {
        throw new Error(`Firestore batchGet failed (${batchGetRes.status})`);
      }

      const textBody = await batchGetRes.text();
      const parsedResponses = JSON.parse(textBody) as Array<{
        found?: FsDocument;
        missing?: string;
      }>;

      const conflicts: number[] = [];
      const existingUpdateTimes = new Map<string, string | undefined>();
      for (const entry of parsedResponses) {
        if (entry.found?.name) {
          const lockData = fromFsFields(entry.found.fields);
          const seatNum = Number(lockData.seatNumber);
          const status = String(lockData.status || 'pending');
          const expMs = new Date(String(lockData.holdExpiresAt || '')).getTime();
          if (status === 'paid' || (status === 'pending' && Number.isFinite(expMs) && expMs > nowMs)) {
            if (Number.isInteger(seatNum)) conflicts.push(seatNum);
          } else {
            existingUpdateTimes.set(entry.found.name, entry.found.updateTime);
          }
        }
      }

      if (conflicts.length > 0) {
        await rollback();
        return { ok: false, conflictedSeats: conflicts.sort((a, b) => a - b) };
      }

      const nowIso = new Date(nowMs).toISOString();
      const writes = params.seatNumbers.map((seat) => {
        const docId = this.seatLockDocId(params.routeId, params.date, params.departureTime, seat);
        const name = this.docResourceName('seat_locks', docId);
        const existingUt = existingUpdateTimes.get(name);
        return {
          update: {
            name,
            fields: toFsFields({
              id: docId,
              routeId: params.routeId,
              date: params.date,
              departureTime: params.departureTime,
              seatNumber: seat,
              orderId: params.orderId,
              status: 'pending',
              holdExpiresAt: params.holdExpiresAt,
              updatedAt: nowIso,
            }),
          },
          currentDocument: existingUt ? { updateTime: existingUt } : { exists: false },
        };
      });

      await this.commitWrites(writes, token, transaction);
      return { ok: true };
    } catch (err) {
      await rollback();
      const status = (err as Error & { statusCode?: number }).statusCode;
      if (status === 409 || status === 400) {
        return { ok: false, conflictedSeats: [...params.seatNumbers] };
      }
      throw err;
    }
  }

  async markSeatLocksPaid(params: {routeId:string;date:string;departureTime:string;seatNumbers:number[];orderId:string}):Promise<void>{
    const token=await this.getToken();
    const writes:Array<Record<string,unknown>>=[];
    for(const seat of params.seatNumbers){
      const id=this.seatLockDocId(params.routeId,params.date,params.departureTime,seat);
      const old=await this.readVersioned('seat_locks',id,token);
      if(!old)continue;
      const fields=fromFsFields(old.fields);
      if(fields.orderId!==params.orderId)throw new RegionQuotaError('Kursi sudah dipakai pesanan lain.');
      writes.push(this.versionedWrite('seat_locks',id,{...fields,status:'paid',holdExpiresAt:'2099-12-31T23:59:59.000Z',updatedAt:new Date().toISOString()},old));
    }
    await this.commitWrites(writes,token);
  }
  async releaseSeatLocks(params:SeatLockReleaseParams):Promise<void>{
    const token=await this.getToken();
    const writes:Array<Record<string,unknown>>=[];
    for(const seat of params.seatNumbers){
      const id=this.seatLockDocId(params.routeId,params.date,params.departureTime,seat);
      const old=await this.readVersioned('seat_locks',id,token);
      if(!old|| (params.orderId&&fromFsFields(old.fields).orderId!==params.orderId))continue;
      writes.push({delete:this.docResourceName('seat_locks',id),currentDocument:{updateTime:old.updateTime}});
    }
    await this.commitWrites(writes,token);
  }

  async saveBackupPayload(backupId: string, jsonText: string,snapshot?:StoreData): Promise<void> {
    const token = await this.getToken();
    if(!snapshot||!this.stateFences.has(snapshot))throw new RegionQuotaError('Snapshot tidak sah.');
    const fence=this.stateFences.get(snapshot)??null;
    const docId = safeDocId(backupId);
    const revision=randomHex(16);
    await this.commitWrites(
      [
        {
          update: {
            name: this.docResourceName('backup_payloads', docId),
            fields: toFsFields({
              id: docId,
              payloadJson: jsonText,
              createdAt: new Date().toISOString(),
            }),
          },
        },
        this.versionedWrite('bus_state_fence','global',{revision},fence),
      ],
      token,
    );
    const committedFence=await this.readVersioned('bus_state_fence','global',token);
    if(fromFsFields(committedFence?.fields).revision===revision)this.stateFences.set(snapshot,committedFence);else this.stateFences.delete(snapshot);
  }

  async readBackupPayload(backupId: string): Promise<string | null> {
    const token = await this.getToken();
    const doc = await this.getDoc('backup_payloads', backupId, token);
    if (!doc || typeof doc.payloadJson !== 'string') return null;
    return doc.payloadJson;
  }
}

export function createStoreFromEnv(env: AppEnv): StoreAdapter {
  const hasServiceAccount = Boolean(
    (env.FIREBASE_CLIENT_EMAIL || '').trim() && (env.FIREBASE_PRIVATE_KEY || '').trim(),
  );
  if (hasServiceAccount) {
    return new FirestoreRestStore(env);
  }
  return new MemoryStore();
}

// Lazy version tag: module initialization must never call Web Crypto.
// Call only inside a Worker request or scheduled handler.
let systemVersionTag: string | undefined;
export function getSystemVersionTag(): string {
  return (systemVersionTag ??= randomHex(2));
}
