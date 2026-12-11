import {
  BUS_BRAND,
  CENTRAL_ADMIN_EMAIL,
  DEFAULT_BUSES,
  DEFAULT_PAYMENT_QR,
  DEFAULT_ROUTE_ID,
  DEFAULT_SCHEDULES,
  TICKET_PRICE,
  TOTAL_SEATS,
  computeRouteSeatFare,
  getLocalTodayDate,
  isValidWhatsapp,
  normalizeWhatsapp,
} from '../constants/busConfig.ts';
import type {
  AdminOverviewResponse,
  AuditLogEntry,
  AuthMeResponse,
  BackupSnapshotMeta,
  BookingRecord,
  BosOverviewResponse,
  BossAccount,
  BossFinanceSummary,
  BossTopupRecord,
  BusUnit,
  ConductorManifestResponse,
  ConductorSeatDetail,
  DriverMember,
  PaymentQrConfig,
  PublicSeatState,
  PublicSystemConfig,
  RecoveryAuditEntry,
  RouteDefinition,
  ScheduleSlot,
  SeatBlockRule,
  SecondaryPaymentDestination,
  SeatLayoutType,
  SeatsSnapshotResponse,
  SegmentFareRule,
  WalletTransactionRecord,
} from '../types/bus.ts';
import {
  type AppEnv,
  getFirebaseProjectId,
  getMidtransApiBaseUrl,
  getMidtransClientKey,
  getMidtransServerKey,
  getMidtransSnapBaseUrl,
  getPaymentWebhookSecret,
  isMidtransProduction,
} from './env.ts';
import {
  type StoreAdapter,
  type StoreData,
  type SyncBroadcastMeta,
  expirePendingBookings,
  normalizeBookingRecord,
  safeDocId,
  availableTokens,
  RegionQuotaError,
} from './store.ts';
import {
  type VerifiedFirebaseCaller,
  hmacSha256Hex,
  randomHex,
  sha256Hex,
  sha512Hex,
  stringToBase64,
  timingSafeHexEqual,
  verifyFirebaseIdToken,
  verifyImageProofDataUrl,
} from './webCrypto.ts';

const PAYMENT_HOLD_MINUTES = 15;

export interface ApiHandlerOptions {
  verifyCaller?: (token: string) => Promise<VerifiedFirebaseCaller | null>;
}

function jsonResponse(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      ...extraHeaders,
    },
  });
}

async function parseJsonBody(request: Request): Promise<Record<string, unknown>> {
  try {
    const text = await request.text();
    if (!text.trim()) return {};
    const parsed = JSON.parse(text);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function extractBearerToken(request: Request): string | null {
  const header = request.headers.get('authorization') || request.headers.get('Authorization');
  if (!header || !header.startsWith('Bearer ')) return null;
  return header.slice(7).trim() || null;
}

async function resolveCaller(
  request: Request,
  env: AppEnv,
  options?: ApiHandlerOptions,
): Promise<VerifiedFirebaseCaller | null> {
  const token = extractBearerToken(request);
  if (!token) return null;
  if (options?.verifyCaller) {
    return options.verifyCaller(token);
  }
  const projectId = getFirebaseProjectId(env);
  if (!projectId) return null;
  return verifyFirebaseIdToken(token, projectId, CENTRAL_ADMIN_EMAIL);
}

function slugifyId(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function appendAudit(
  store: StoreData,
  actor: string,
  category: AuditLogEntry['category'],
  action: string,
  summary: string,
) {
  const entry: AuditLogEntry = {
    id: `LOG-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`,
    timestamp: new Date().toISOString(),
    actor,
    category,
    action,
    summary,
  };
  store.auditLogs.unshift(entry);
  if (store.auditLogs.length > 250) {
    store.auditLogs = store.auditLogs.slice(0, 250);
  }
}

function appendWalletTx(store: StoreData, tx: WalletTransactionRecord) {
  store.walletTransactions.unshift(tx);
  if (store.walletTransactions.length > 400) {
    store.walletTransactions = store.walletTransactions.slice(0, 400);
  }
}

function generateOrderId(date: string): string {
  const compact = date.replace(/-/g, '').slice(2);
  return `ORD-${compact}-${randomHex(3).toUpperCase()}`;
}

function generateBookingCode(date: string): string {
  const compact = date.replace(/-/g, '').slice(2);
  return `M3C-${compact}-${randomHex(2).toUpperCase()}`;
}

function issueUniqueBookingCode(store: StoreData, date: string): string {
  const used = new Set<string>();
  for (const b of store.bookings) {
    if (b.id) used.add(b.id.toUpperCase());
    if (b.bookingCode) used.add(b.bookingCode.toUpperCase());
  }
  let code = generateBookingCode(date);
  while (used.has(code.toUpperCase())) {
    code = generateBookingCode(date);
  }
  return code;
}

function generateTxId(date: string): string {
  const compact = date.replace(/-/g, '').slice(2);
  return `TRX-${compact}-${randomHex(3).toUpperCase()}`;
}

function isBookingPaymentSettled(
  b: Pick<BookingRecord, 'paymentStatus' | 'bookingCode'>,
): boolean {
  return (b.paymentStatus === 'paid' || b.paymentStatus === 'recovered') && Boolean(b.bookingCode);
}

function isSeatOccupiedByBooking(b: BookingRecord, nowMs = Date.now()): boolean {
  if (b.archived) return false;
  if (b.paymentStatus === 'failed' || b.paymentStatus === 'cancelled') return false;
  if (b.paymentStatus === 'pending') {
    if (!b.paymentHoldExpiresAt) return true;
    const exp = new Date(b.paymentHoldExpiresAt).getTime();
    return Number.isFinite(exp) ? exp > nowMs : false;
  }
  return true;
}

function sanitizePublicBooking(b: BookingRecord): BookingRecord {
  const settled = isBookingPaymentSettled(b);
  const sanitizedProof = b.paymentProof
    ? {
        proofHash: b.paymentProof.proofHash,
        payerReference: b.paymentProof.payerReference,
        claimedAmount: b.paymentProof.claimedAmount,
        channel: b.paymentProof.channel,
        mimeType: b.paymentProof.mimeType,
        submittedAt: b.paymentProof.submittedAt,
      }
    : undefined;
  return {
    ...b,
    bookingCode: settled || b.doorPayment ? b.bookingCode : null,
    qrToken: settled && !b.doorPayment ? b.qrToken : null,
    paymentProof: sanitizedProof,
  };
}

function sanitizeBossTopup(t: BossTopupRecord): BossTopupRecord {
  const { proofDataUrl: _omit, ...rest } = t;
  return rest;
}

async function generateQrToken(booking: {
  id: string;
  routeId: string;
  route: string;
  date: string;
  departureTime: string;
  seatNumbers: number[];
  passengerName: string;
}): Promise<string> {
  const digest = await sha256Hex(
    `${booking.id}|${booking.routeId}|${booking.date}|${booking.departureTime}|${booking.seatNumbers.join(',')}`,
  );
  const sig = digest.slice(0, 10).toUpperCase();

  return JSON.stringify({
    brand: BUS_BRAND,
    code: booking.id,
    routeId: booking.routeId,
    route: booking.route,
    date: booking.date,
    time: booking.departureTime,
    seats: booking.seatNumbers,
    name: booking.passengerName,
    sig,
  });
}

function findBossForBus(store: StoreData, bus?: BusUnit, fallbackEmail?: string): BossAccount | undefined {
  if (bus?.ownerBossId) {
    const byId = store.bosses.find((bs) => bs.id === bus.ownerBossId);
    if (byId) return byId;
  }
  const emailLower = (bus?.ownerBossEmail || fallbackEmail || '').trim().toLowerCase();
  if (emailLower) {
    return store.bosses.find((bs) => bs.ownerEmail.toLowerCase() === emailLower);
  }
  return undefined;
}

function adjustBusAndBossBalance(
  store: StoreData,
  bus: BusUnit | undefined,
  boss: BossAccount | undefined,
  delta: number,
) {
  if (bus) {
    bus.walletBalance = Math.max(0, Math.round((bus.walletBalance ?? 0) + delta));
  }
  if (boss) {
    boss.walletBalance = Math.max(0, Math.round((boss.walletBalance ?? 0) + delta));
  }
}

// A door reservation uses prepaid commission funds, not the passenger's cash fare.
function debitBookingCommission(data: StoreData, booking: BookingRecord, bus: BusUnit, boss: BossAccount) {
  const amount = Math.max(0, Math.round(booking.commissionAmount ?? 0));
  if (booking.commissionDebit) return;
  const before = Math.round(bus.walletBalance ?? 0);
  if (before < amount || Math.round(boss.walletBalance ?? 0) < amount) {
    throw new RegionQuotaError('Saldo komisi armada tidak cukup. Isi saldo terverifikasi dahulu.');
  }
  booking.commissionDebit = { amount, busId: bus.id, bossId: boss.id, ownerEmail: boss.ownerEmail };
  if (!amount) return;
  adjustBusAndBossBalance(data, bus, boss, -amount);
  appendWalletTx(data, {
    id: 'COM-' + booking.id, busId: bus.id, busName: bus.name,
    bossId: boss.id, ownerEmail: boss.ownerEmail, type: 'commission_deduction',
    direction: 'debit', amount, balanceBefore: before, balanceAfter: before - amount,
    referenceId: booking.id, description: 'Potongan komisi booking ' + booking.bookingCode,
    actor: 'Sistem Otomatis', createdAt: new Date().toISOString(),
  });
}

function refundCancelledCommissions(data: StoreData) {
  for (const order of data.bookings) {
    const debit = order.commissionDebit;
    if (!debit || debit.refunded || order.walletCredited ||
        (order.paymentStatus !== 'cancelled' && order.paymentStatus !== 'failed')) continue;
    const boss = data.bosses.find(b => b.id === debit.bossId && b.ownerEmail.toLowerCase() === debit.ownerEmail.toLowerCase());
    if (!boss) throw new RegionQuotaError('Pemilik saldo asli tidak ditemukan; pengembalian komisi perlu rekonsiliasi.');
    const bus = data.buses.find(b => b.id === debit.busId && b.ownerBossId === debit.bossId && (b.ownerBossEmail || '').toLowerCase() === debit.ownerEmail.toLowerCase());
    const before = Math.round(bus?.walletBalance ?? boss.walletBalance ?? 0);
    const amount = debit.amount;
    debit.refunded = true;
    if (!amount) continue;
    adjustBusAndBossBalance(data, bus, boss, amount);
    appendWalletTx(data, {
      id: 'REF-' + order.id, busId: bus?.id ?? null, busName: order.busName,
      bossId: boss.id, ownerEmail: debit.ownerEmail, type: 'commission_refund',
      direction: 'credit', amount, balanceBefore: before, balanceAfter: before + amount,
      referenceId: order.id, description: 'Pengembalian komisi booking batal/hangus ' + order.bookingCode,
      actor: 'Sistem Otomatis', createdAt: new Date().toISOString(),
    });
  }
}

async function settleOrderAsPaid(
  store: StoreData,
  order: BookingRecord,
  verifiedBy: string,
  opts?: { gatewayTransactionId?: string; gatewayStatus?: string; keepRecoveredStatus?: boolean },
): Promise<string> {
  const code = order.bookingCode || issueUniqueBookingCode(store, order.date);
  order.bookingCode = code;
  order.qrToken = order.doorPayment ? null : await generateQrToken({
    id: code,
    routeId: order.routeId,
    route: order.route,
    date: order.date,
    departureTime: order.departureTime,
    seatNumbers: order.seatNumbers,
    passengerName: order.passengerName,
  });
  order.paymentStatus = opts?.keepRecoveredStatus ? 'recovered' : 'paid';
  order.paymentVerifiedAt = order.paymentVerifiedAt || new Date().toISOString();
  order.paymentVerifiedBy = verifiedBy;
  order.paymentFailureReason = undefined;
  if (opts?.gatewayTransactionId) order.gatewayTransactionId = opts.gatewayTransactionId;
  if (opts?.gatewayStatus) order.gatewayStatus = opts.gatewayStatus;

  // New door bookings already debit commission at reservation. Cash/transfer is
  // collected at the bus, so never add its gross fare to the prepaid wallet.
  if (order.doorPayment && order.commissionDebit) {
    if (order.commissionDebit.refunded) throw new RegionQuotaError('Booking sudah hangus; pesan ulang.');
    order.walletCredited = true;
    return code;
  }

  // Legacy / online payment settlement remains unchanged.
  if (!order.walletCredited) {
    order.walletCredited = true;
    const bus = store.buses.find((b) => b.id === order.busId);
    const boss = findBossForBus(store, bus, order.ownerBossEmail);
    const gross = Math.max(0, Math.round(order.totalPrice));
    const comm = Math.max(0, Math.round(order.commissionAmount ?? 0));
    const net = Math.max(0, Math.round(order.netBusRevenue ?? gross - comm));
    const nowIso = new Date().toISOString();
    const beforeBal = Math.max(0, Math.round(bus?.walletBalance ?? boss?.walletBalance ?? 0));
    const afterGrossBal = beforeBal + gross;
    const afterNetBal = Math.max(0, beforeBal + net);

    if (gross > 0) {
      appendWalletTx(store, {
        id: `WTX-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`,
        busId: bus?.id ?? order.busId ?? null,
        busName: bus?.name ?? order.busName,
        bossId: boss?.id ?? '',
        ownerEmail: boss?.ownerEmail ?? order.ownerBossEmail ?? CENTRAL_ADMIN_EMAIL,
        type: 'ticket_credit',
        direction: 'credit',
        amount: gross,
        balanceBefore: beforeBal,
        balanceAfter: afterGrossBal,
        referenceId: order.id,
        description: `Pemasukan tiket ${code} (${order.seatNumbers.length} kursi · ${order.route})`,
        actor: verifiedBy,
        createdAt: nowIso,
      });
    }

    if (comm > 0) {
      appendWalletTx(store, {
        id: `WTX-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`,
        busId: bus?.id ?? order.busId ?? null,
        busName: bus?.name ?? order.busName,
        bossId: boss?.id ?? '',
        ownerEmail: boss?.ownerEmail ?? order.ownerBossEmail ?? CENTRAL_ADMIN_EMAIL,
        type: 'commission_deduction',
        direction: 'debit',
        amount: comm,
        balanceBefore: afterGrossBal,
        balanceAfter: afterNetBal,
        referenceId: order.id,
        description: `Potongan komisi M3CAR untuk tiket ${code}`,
        actor: verifiedBy,
        createdAt: nowIso,
      });
    }

    adjustBusAndBossBalance(store, bus, boss, net);
  }

  return code;
}

function settleTopupAsPaid(
  store: StoreData,
  topup: BossTopupRecord,
  verifiedBy: string,
  opts?: { gatewayTransactionId?: string; gatewayStatus?: string },
): boolean {
  const alreadyCredited = Boolean(topup.walletCredited);
  topup.status = 'paid';
  topup.verifiedAt = topup.verifiedAt || new Date().toISOString();
  topup.verifiedBy = verifiedBy;
  topup.failureReason = undefined;
  if (opts?.gatewayTransactionId) topup.gatewayTransactionId = opts.gatewayTransactionId;
  if (opts?.gatewayStatus) topup.gatewayStatus = opts.gatewayStatus;

  if (alreadyCredited) return false;
  topup.walletCredited = true;

  const boss = store.bosses.find((b) => b.id === topup.bossId);
  const bus = topup.busId ? store.buses.find((b) => b.id === topup.busId) : undefined;
  const beforeBal = Math.max(0, Math.round(bus?.walletBalance ?? boss?.walletBalance ?? 0));
  const afterBal = beforeBal + topup.amount;

  adjustBusAndBossBalance(store, bus, boss, topup.amount);

  appendWalletTx(store, {
    id: `WTX-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`,
    busId: bus?.id ?? topup.busId ?? null,
    busName: bus?.name ?? topup.busName ?? 'Dompet Bos Utama',
    bossId: topup.bossId,
    ownerEmail: topup.ownerEmail,
    type: 'topup',
    direction: 'credit',
    amount: topup.amount,
    balanceBefore: beforeBal,
    balanceAfter: afterBal,
    referenceId: topup.id,
    description: `Top-up saldo terverifikasi via ${topup.method}${topup.note ? ` (${topup.note})` : ''}`,
    actor: verifiedBy,
    createdAt: new Date().toISOString(),
  });

  return true;
}

function markOrderUnpaidInvalid(
  order: BookingRecord,
  targetStatus: 'failed' | 'cancelled',
  reason: string,
  actor: string,
  gatewayStatus?: string,
) {
  order.paymentStatus = targetStatus;
  if(!order.doorPayment)order.bookingCode = null;
  order.qrToken = null;
  order.status = 'booked';
  order.paymentFailureReason = reason;
  order.paymentVerifiedAt = new Date().toISOString();
  order.paymentVerifiedBy = actor;
  if (gatewayStatus) order.gatewayStatus = gatewayStatus;
}

// EMV QRIS static payload: validate TLV structure and CRC; merchant ownership still requires external verification.
function validStaticQris(payload: string): boolean {
  if (!payload.startsWith('000201') || !/6304[0-9A-Fa-f]{4}$/.test(payload)) return false;
  const fields = new Map<string,string>();
  let pos = 0;
  while (pos < payload.length) {
    const tag = payload.slice(pos,pos+2), len = payload.slice(pos+2,pos+4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(len) || fields.has(tag)) return false;
    const n = Number(len);
    if (pos+4+n > payload.length) return false;
    fields.set(tag,payload.slice(pos+4,pos+4+n)); pos+=4+n;
  }
  if (fields.get('01') !== '11' || fields.get('53') !== '360' || fields.get('58') !== 'ID' || fields.has('54')) return false;
  let crc = 0xffff;
  for (const byte of new TextEncoder().encode(payload.slice(0,-4))) {
    crc ^= byte << 8;
    for (let j=0;j<8;j++) crc = ((crc & 0x8000) ? (crc << 1) ^ 0x1021 : crc << 1) & 0xffff;
  }
  return crc.toString(16).padStart(4,'0').toUpperCase() === payload.slice(-4).toUpperCase();
}

function getActivePaymentQr(store: StoreData): PaymentQrConfig | null {
  return store.paymentQrHistory.find((q) => q.active && q.verified && q.id !== 'qr-m3car-default' && validStaticQris(q.qrPayload)) ?? null;
}

function validateDate(date: unknown): string | null {
  if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return null;
  }
  return date;
}

function validateTimeFormat(time: unknown): string | null {
  if (typeof time !== 'string' || !/^\d{2}:\d{2}$/.test(time.trim())) {
    return null;
  }
  return time.trim();
}

function resolveRouteAndBus(store: StoreData, routeIdRaw?: string) {
  const route =
    (routeIdRaw ? store.routes.find((r) => r.id === routeIdRaw) : undefined) ??
    store.routes.find((r) => r.active) ??
    store.routes[0];
  const bus =
    store.buses.find((b) => b.id === route.busId) ??
    store.buses.find((b) => b.active) ??
    store.buses[0];
  return { route, bus };
}

function getBlockedSeatsMap(
  store: StoreData,
  routeId: string,
  date: string,
  departureTime: string,
): Map<number, string> {
  const blocked = new Map<number, string>();
  for (const rule of store.seatBlocks) {
    if (rule.routeId !== routeId) continue;
    if (rule.date !== '*' && rule.date !== date) continue;
    if (rule.departureTime !== '*' && rule.departureTime !== departureTime) continue;
    for (const s of rule.seatNumbers) {
      blocked.set(s, rule.reason || 'Ditutup Administrator');
    }
  }
  return blocked;
}

function buildPublicConfig(store: StoreData, env: AppEnv): PublicSystemConfig {
  const activeQr = null as PaymentQrConfig | null; // Ticket payments are bound to the registered secondary admin at checkout.
  return {
    routes: store.routes.filter((r) => r.active),
    buses: store.buses
      .filter((b) => b.active)
      .map((b) => ({
        id: b.id,
        name: b.name,
        codeNumber: b.codeNumber,
        poName: b.poName, vehicleCode: b.vehicleCode,
        seatCount: b.seatCount,
        seatLayout: b.seatLayout,
        schedules: b.schedules,
        active: b.active,
      })),
    pricing: store.pricing,
    generalSettings: store.generalSettings,
    activePaymentQr: activeQr
      ? {
          id: activeQr.id,
          label: activeQr.label,
          qrPayload: activeQr.qrPayload,
          activatedAt: activeQr.activatedAt,
        }
      : null,
    paymentGateway: {
      midtransConfigured: Boolean(getMidtransServerKey(env)),
      midtransMode: isMidtransProduction(env) ? 'production' : 'sandbox',
      hasClientKey: Boolean(getMidtransClientKey(env)),
    },
  };
}

function buildPublicSeats(
  store: StoreData,
  routeIdRaw: string | undefined,
  date: string,
  departureTimeRaw: string | undefined,
): SeatsSnapshotResponse {
  const { route, bus } = resolveRouteAndBus(store, routeIdRaw);
  const activeSchedules = route.schedules.filter((s) => s.active);
  const departureTime =
    (departureTimeRaw && activeSchedules.some((s) => s.time === departureTimeRaw)
      ? departureTimeRaw
      : activeSchedules[0]?.time) ||
    route.schedules[0]?.time ||
    DEFAULT_SCHEDULES[0].time;

  const seatCount = bus?.seatCount ?? TOTAL_SEATS;
  const seatLayout: SeatLayoutType = bus?.seatLayout ?? '2-2';
  const fare = computeRouteSeatFare(route, store.pricing, route.origin, route.destination);
  const blockedMap = getBlockedSeatsMap(store, route.id, date, departureTime);

  const seatStatusMap = new Map<number, 'booked' | 'checked_in'>();
  for (const b of store.bookings) {
    if (!isSeatOccupiedByBooking(b)) continue;
    if (b.routeId === route.id && b.date === date && b.departureTime === departureTime) {
      for (const s of b.seatNumbers) {
        seatStatusMap.set(s, b.status);
      }
    }
  }

  const seats: PublicSeatState[] = [];
  let bookedCount = 0;
  let blockedCount = 0;
  for (let i = 1; i <= seatCount; i++) {
    const bookedStatus = seatStatusMap.get(i);
    if (bookedStatus) {
      bookedCount++;
      seats.push({ seatNumber: i, status: bookedStatus });
    } else if (blockedMap.has(i)) {
      blockedCount++;
      seats.push({ seatNumber: i, status: 'blocked' });
    } else {
      seats.push({ seatNumber: i, status: 'available' });
    }
  }

  return {
    routeId: route.id,
    route: route.name,
    origin: route.origin,
    destination: route.destination,
    stops: route.stops,
    busId: bus?.id ?? route.busId,
    seatCount,
    seatLayout,
    basePrice: fare.baseFare,
    extraFeeName: store.pricing.extraFeeName,
    extraFeeAmount: fare.extraFee,
    pricePerSeat: fare.pricePerSeat,
    segmentPrices: route.segmentPrices,
    tripInfo: route.tripInfo,
    date,
    departureTime,
    seats,
    availableCount: Math.max(0, seatCount - bookedCount - blockedCount),
    bookedCount,
    blockedCount,
  };
}

function buildConductorManifest(
  store: StoreData,
  routeIdRaw: string | undefined,
  date: string,
  departureTimeRaw: string | undefined,
): ConductorManifestResponse {
  const { route, bus } = resolveRouteAndBus(store, routeIdRaw);
  const departureTime =
    departureTimeRaw || route.schedules[0]?.time || DEFAULT_SCHEDULES[0].time;
  const seatCount = bus?.seatCount ?? TOTAL_SEATS;
  const seatLayout: SeatLayoutType = bus?.seatLayout ?? '2-2';
  const fare = computeRouteSeatFare(route, store.pricing, route.origin, route.destination);
  const blockedMap = getBlockedSeatsMap(store, route.id, date, departureTime);

  const tripBookings = store.bookings
    .filter(
      (b) =>
        !b.archived &&
        b.routeId === route.id && b.busId===bus?.id &&
        b.date === date &&
        b.departureTime === departureTime &&
        (isBookingPaymentSettled(b) || (b.doorPayment && b.paymentStatus==='pending' && isSeatOccupiedByBooking(b))),
    )
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const pendingHoldSeats = new Set<number>();
  for (const b of store.bookings) {
    if (
      !b.archived &&
      b.paymentStatus === 'pending' &&
      isSeatOccupiedByBooking(b) &&
      b.routeId === route.id &&
      b.date === date &&
      b.departureTime === departureTime
    ) {
      for (const s of b.seatNumbers) {
        pendingHoldSeats.add(s);
      }
    }
  }

  const seatBookingMap = new Map<number, BookingRecord>();
  for (const b of tripBookings) {
    for (const s of b.seatNumbers) {
      seatBookingMap.set(s, b);
    }
  }

  const seats: ConductorSeatDetail[] = [];
  let bookedCount = 0;
  let checkedInCount = 0;
  let blockedCount = 0;

  for (let i = 1; i <= seatCount; i++) {
    const booking = seatBookingMap.get(i) ?? null;
    const blockReason = blockedMap.get(i);
    if (booking) {
      bookedCount++;
      if (booking.status === 'checked_in') {
        checkedInCount++;
      }
      seats.push({ seatNumber: i, status: booking.status, booking });
    } else if (pendingHoldSeats.has(i)) {
      blockedCount++;
      seats.push({
        seatNumber: i,
        status: 'blocked',
        booking: null,
        blockReason: 'Menunggu Pembayaran (Belum PAID - Belum Dapat Diterima Driver)',
      });
    } else if (blockReason) {
      blockedCount++;
      seats.push({ seatNumber: i, status: 'blocked', booking: null, blockReason });
    } else {
      seats.push({ seatNumber: i, status: 'available', booking: null });
    }
  }

  const revenue = tripBookings.filter(isBookingPaymentSettled).reduce((sum, b) => sum + b.totalPrice, 0);

  return {
    routeId: route.id,
    route: route.name,
    origin: route.origin,
    destination: route.destination,
    stops: route.stops,
    busId: bus?.id ?? route.busId,
    busName: bus?.name ?? 'M3CAR Executive',
    busCodeNumber: bus?.codeNumber ?? 'M3C-01',
    conductorName: bus?.conductorName ?? 'Kondektur Bertugas',
    seatCount,
    seatLayout,
    pricePerSeat: fare.pricePerSeat,
    date,
    departureTime,
    seats,
    bookings: tripBookings,
    stats: {
      totalSeats: seatCount,
      availableCount: Math.max(0, seatCount - bookedCount - blockedCount),
      bookedCount,
      checkedInCount,
      blockedCount,
      revenue,
    },
  };
}

function buildAdminOverview(store: StoreData, env: AppEnv): AdminOverviewResponse {
  const routeBusMap = new Map<string, string>();
  for (const r of store.routes) {
    routeBusMap.set(r.id, r.busId);
  }

  const settledBookings = store.bookings.filter(
    (b) => !b.archived && isBookingPaymentSettled(b),
  );

  const bossSummaries: BossFinanceSummary[] = store.bosses.map((boss) => {
    const bossBusIds = new Set(
      store.buses.filter((b) => b.ownerBossId === boss.id).map((b) => b.id),
    );
    const bossBookings = settledBookings.filter((bk) => {
      const busId = bk.busId || routeBusMap.get(bk.routeId);
      return busId ? bossBusIds.has(busId) : false;
    });

    const grossRevenue = bossBookings.reduce((acc, bk) => acc + bk.totalPrice, 0);
    const commissionTotal = bossBookings.reduce((acc, bk) => acc + (bk.commissionAmount ?? 0), 0);
    const netBalance = bossBookings.reduce(
      (acc, bk) => acc + (bk.netBusRevenue ?? bk.totalPrice - (bk.commissionAmount ?? 0)),
      0,
    );
    const seatCount = bossBookings.reduce((acc, bk) => acc + bk.seatNumbers.length, 0);

    return {
      bossId: boss.id,
      bossName: boss.name,
      ownerEmail: boss.ownerEmail,
      companyLabel: boss.companyLabel,
      walletBalance: boss.walletBalance ?? 0,
      active: boss.active,
      busCount: bossBusIds.size,
      bookingCount: bossBookings.length,
      seatCount,
      grossRevenue,
      commissionTotal,
      netBalance,
    };
  });

  const grossRevenue = settledBookings.reduce((sum, b) => sum + b.totalPrice, 0);
  const commissionTotal = settledBookings.reduce((sum, b) => sum + (b.commissionAmount ?? 0), 0);
  const netBossBalance = settledBookings.reduce(
    (sum, b) => sum + (b.netBusRevenue ?? b.totalPrice - (b.commissionAmount ?? 0)),
    0,
  );

  const sortedAll = [...store.bookings].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );

  return {
    routes: store.routes,
    buses: store.buses,
    pricing: store.pricing,
    bosses: store.bosses,
    bossSummaries,
    drivers: store.drivers,
    bossTopups: store.bossTopups.slice(0, 100),
    walletTransactions: store.walletTransactions.slice(0, 200),
    paymentQrHistory: store.paymentQrHistory,
    activePaymentQr: getActivePaymentQr(store),
    generalSettings: store.generalSettings,
    seatBlocks: store.seatBlocks,
    auditLogs: store.auditLogs,
    recentBookings: sortedAll.filter((b) => !b.archived).slice(0, 60),
    allTransactions: sortedAll,
    backups: store.backups,
    totals: {
      activeRoutes: store.routes.filter((r) => r.active).length,
      totalRoutes: store.routes.length,
      activeBuses: store.buses.filter((b) => b.active).length,
      totalBookings: settledBookings.length,
      grossRevenue,
      commissionTotal,
      netBossBalance,
    },
    gatewayStatus: {
      midtransServerKeyConfigured: Boolean(getMidtransServerKey(env)),
      midtransClientKeyConfigured: Boolean(getMidtransClientKey(env)),
      webhookSecretConfigured: Boolean(getPaymentWebhookSecret(env)),
      midtransMode: isMidtransProduction(env) ? 'production' : 'sandbox',
      webhookPath: '/api/payments/webhook',
    },
  };
}

function buildBosOverview(store: StoreData, boss: BossAccount, env: AppEnv): BosOverviewResponse {
  const ownedBuses = store.buses.filter(
    (b) =>
      b.ownerBossId === boss.id ||
      (b.ownerBossEmail || '').toLowerCase() === boss.ownerEmail.toLowerCase(),
  );
  const ownedBusIds = new Set(ownedBuses.map((b) => b.id));
  const canViewManifest = boss.permissions?.canViewManifest !== false;

  const ownedBookings = canViewManifest
    ? store.bookings
        .filter(
          (bk) =>
            !bk.archived &&
            (isBookingPaymentSettled(bk) || bk.doorPayment === true) &&
            bk.busId &&
            ownedBusIds.has(bk.busId),
        )
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    : [];

  const allSettledBookingsForStats = store.bookings.filter(
    (bk) =>
      !bk.archived &&
      isBookingPaymentSettled(bk) &&
      bk.busId &&
      ownedBusIds.has(bk.busId),
  );

  const ownedDrivers = store.drivers.filter(
    (d) => d.ownerBossId === boss.id || ownedBusIds.has(d.busId),
  );
  const ownedTopups = store.bossTopups
    .filter((t) => t.bossId === boss.id)
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map(sanitizeBossTopup);

  const ownedWalletTx = store.walletTransactions
    .filter((wt) => wt.bossId === boss.id || (wt.busId && ownedBusIds.has(wt.busId)))
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .slice(0, 100);

  const grossRevenue = allSettledBookingsForStats.reduce((sum, b) => sum + b.totalPrice, 0);
  const commissionTotal = allSettledBookingsForStats.reduce(
    (sum, b) => sum + (b.commissionAmount ?? 0),
    0,
  );
  const netEarnings = allSettledBookingsForStats.reduce(
    (sum, b) => sum + (b.netBusRevenue ?? b.totalPrice - (b.commissionAmount ?? 0)),
    0,
  );
  const busWalletTotal = ownedBuses.reduce((sum, b) => sum + Math.max(0, b.walletBalance ?? 0), 0);
  const activeQr = getActivePaymentQr(store);

  return {
    boss,
    buses: ownedBuses,
    drivers: ownedDrivers,
    topups: ownedTopups,
    walletTransactions: ownedWalletTx,
    bookings: ownedBookings,
    activePaymentQr: activeQr
      ? {
          id: activeQr.id,
          label: activeQr.label,
          qrPayload: activeQr.qrPayload,
          activatedAt: activeQr.activatedAt,
        }
      : null,
    paymentGateway: {
      midtransConfigured: Boolean(getMidtransServerKey(env)),
      midtransMode: isMidtransProduction(env) ? 'production' : 'sandbox',
      hasClientKey: Boolean(getMidtransClientKey(env)),
    },
    totals: {
      walletBalance: boss.walletBalance ?? 0,
      busWalletTotal,
      grossRevenue,
      commissionTotal,
      netEarnings,
      totalBookings: allSettledBookingsForStats.length,
      activeDrivers: ownedDrivers.filter((d) => d.active).length,
    },
  };
}

function sanitizeSchedules(input: unknown, fallback: ScheduleSlot[]): ScheduleSlot[] {
  if (!Array.isArray(input)) return fallback;
  const cleaned: ScheduleSlot[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const t = validateTimeFormat(obj.time);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    const label =
      typeof obj.label === 'string' && obj.label.trim() ? obj.label.trim().slice(0, 50) : `${t} WIB`;
    cleaned.push({
      time: t,
      label,
      active: obj.active !== false,
    });
  }
  return cleaned.length > 0 ? cleaned.sort((a, b) => a.time.localeCompare(b.time)) : fallback;
}

function sanitizeSegments(input: unknown): SegmentFareRule[] {
  if (!Array.isArray(input)) return [];
  const out: SegmentFareRule[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const fromStop = typeof obj.fromStop === 'string' ? obj.fromStop.trim() : '';
    const toStop = typeof obj.toStop === 'string' ? obj.toStop.trim() : '';
    const price = Number(obj.price);
    if (!fromStop || !toStop || fromStop.toLowerCase() === toStop.toLowerCase()) continue;
    if (!Number.isFinite(price) || price < 0 || price > 10_000_000) continue;
    out.push({
      id: typeof obj.id === 'string' && obj.id ? obj.id : `SEG-${randomHex(3)}`,
      fromStop,
      toStop,
      price: Math.round(price),
    });
  }
  return out;
}

export async function expireOneBookingCode(store:StoreAdapter,code:string):Promise<void>{
  await store.withLock(async()=>{
    const data=await store.readBookingActionState(code,'reject');
    const b=data.bookings.find(x=>x.bookingCode===code&&!x.archived);
    if(!b||b.paymentStatus!=='pending')return;
    const expiry=Date.parse(b.paymentHoldExpiresAt||'');
    if(!Number.isFinite(expiry)||Date.now()<expiry)return;
    b.paymentStatus='cancelled';b.qrToken=null;b.status='booked';
    b.paymentFailureReason='Booking hangus: batas kedatangan/pembayaran terlewati.';
    refundCancelledCommissions(data);
    appendAudit(data,'Sistem Otomatis','transaksi','ORDER_KADALUARSA_OTOMATIS',`Kode ${code}; kursi dilepas dan komisi dikembalikan jika ada.`);
    await store.saveBookingActionState(data,{bookingCode:code,eventType:'booking_cancelled',routeId:b.routeId,date:b.date,departureTime:b.departureTime},'release');
  });
}

export async function sweepExpiredPendingHolds(store: StoreAdapter, data: StoreData): Promise<boolean> {
  const beforePendingIds = new Set(
    data.bookings.filter((b) => b.paymentStatus === 'pending').map((b) => b.id),
  );
  const changed = expirePendingBookings(data);
  if (!changed) return false;
  refundCancelledCommissions(data);

  const expiredList = data.bookings.filter(
    (b) => beforePendingIds.has(b.id) && b.paymentStatus === 'cancelled',
  );
  for (const b of expiredList) {
    await store.releaseSeatLocks({
      routeId: b.routeId,
      date: b.date,
      departureTime: b.departureTime,
      seatNumbers: b.seatNumbers,
      orderId: b.id,
    });
  }
  if (expiredList.length > 0) {
    appendAudit(
      data,
      'Sistem Otomatis',
      'transaksi',
      'ORDER_KADALUARSA_OTOMATIS',
      `${expiredList.length} pesanan pending melewati batas waktu dan kursi otomatis dikembalikan.`,
    );
  }
  return true;
}

async function saveWithSync(
  store: StoreAdapter,
  data: StoreData,
  syncMeta?: SyncBroadcastMeta,
  deletedDocs?: Array<{ collection: string; id: string }>,
) {
  refundCancelledCommissions(data);
  await store.saveState(data, { syncMeta, deletedDocs });
}

async function requireAdmin(
  request: Request,
  env: AppEnv,
  options?: ApiHandlerOptions,
): Promise<{ ok: true; caller: VerifiedFirebaseCaller } | { ok: false; response: Response }> {
  const caller = await resolveCaller(request, env, options);
  if (!caller) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Sesi Firebase tidak valid atau belum masuk. Silakan login dengan Google.' },
        401,
      ),
    };
  }
  if (!caller.isAdmin) {
    return {
      ok: false,
      response: jsonResponse(
        { error: `Akses ditolak. Hanya Administrator Pusat (${CENTRAL_ADMIN_EMAIL}) yang berwenang.` },
        403,
      ),
    };
  }
  return { ok: true, caller };
}

async function requireBoss(
  request: Request,
  store: StoreAdapter,
  env: AppEnv,
  options?: ApiHandlerOptions,
  requestedBossId?: string,
): Promise<
  | { ok: true; caller: VerifiedFirebaseCaller; boss: BossAccount; data: StoreData }
  | { ok: false; response: Response }
> {
  const caller = await resolveCaller(request, env, options);
  if (!caller) {
    return {
      ok: false,
      response: jsonResponse({ error: 'Silakan login menggunakan akun Google Bos Bus yang terdaftar.' }, 401),
    };
  }
  // Operational BOS authorization depends on the registered owner, not a region.
  const data = await store.readState();
  let matched = data.bosses.find(
    (b) => b.active && b.ownerEmail.toLowerCase() === caller.emailLower,
  );
  if (!matched && caller.isAdmin) {
    matched =
      (requestedBossId ? data.bosses.find((b) => b.id === requestedBossId) : undefined) ??
      data.bosses[0];
  }
  if (!matched) {
    return {
      ok: false,
      response: jsonResponse(
        { error: `Email ${caller.email} belum terdaftar sebagai Bos Bus aktif pada sistem.` },
        403,
      ),
    };
  }
  return { ok: true, caller, boss: matched, data };
}

async function requireConductor(
  request: Request,
  store: StoreAdapter,
  env: AppEnv,
  options?: ApiHandlerOptions,
): Promise<
  | { ok: true; caller: VerifiedFirebaseCaller; assignedBusIds: string[]; data: StoreData }
  | { ok: false; response: Response }
> {
  const caller = await resolveCaller(request, env, options);
  if (!caller) {
    return {
      ok: false,
      response: jsonResponse(
        { error: 'Kondektur wajib login menggunakan akun Google yang ditugaskan Admin.' },
        401,
      ),
    };
  }
  // A verified assigned conductor may work regardless of regional registration.
  const data = await store.readState();
  const assignedBuses = data.buses.filter(
    (b) =>
      b.active &&
      (caller.isAdmin || (b.conductorEmail || '').toLowerCase() === caller.emailLower),
  );
  if (assignedBuses.length === 0) {
    return {
      ok: false,
      response: jsonResponse(
        { error: `Email ${caller.email} belum ditugaskan sebagai Kondektur pada armada mana pun.` },
        403,
      ),
    };
  }
  return { ok: true, caller, assignedBusIds: assignedBuses.map((b) => b.id), data };
}

// =========================================================================
// MAIN ROUTE HANDLER (CLOUDFLARE PAGES FUNCTIONS + EXPRESS ADAPTER)
// =========================================================================

export async function handleApiRequest(
  request: Request,
  store: StoreAdapter,
  env: AppEnv,
  options?: ApiHandlerOptions,
): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method.toUpperCase();

  try {
    // 1. Health & Identity
    if (method === 'GET' && path === '/api/health') {
      return jsonResponse({
        ok: true,
        service: 'M3CAR ECOSYSTEM',
        storageMode: store.mode,
      });
    }

    if (method === 'GET' && path === '/api/auth/me') {
      const caller = await resolveCaller(request, env, options);
      if (!caller) {
        const empty: AuthMeResponse = {
          authenticated: false,
          uid: null,
          email: null,
          emailVerified: false,
          roles: { isAdmin: false, isBoss: false, isConductor: false },
          bossId: null,
          assignedBusIds: [],
          assignedRouteIds: [],
        };
        return jsonResponse(empty);
      }

      const data = await store.readState('identity');
      const boss = data.bosses.find(
        (b) => b.active && b.ownerEmail.toLowerCase() === caller.emailLower,
      );
      const assignedBuses = data.buses.filter(
        (b) =>
          b.active &&
          (caller.isAdmin || (b.conductorEmail || '').toLowerCase() === caller.emailLower),
      );
      const assignedBusIds = assignedBuses.map((b) => b.id);
      const assignedRouteIds = data.routes
        .filter((r) => caller.isAdmin || assignedBusIds.includes(r.busId))
        .map((r) => r.id);

      // Regional admin lookup is supplementary: an explicitly assigned operational
      // role must not depend on it. Never grant the regional role on a failed lookup.
      const secondaryRole = caller.isAdmin ? null : await store.getSecondaryAdmin(caller.emailLower).catch(err => {
        if (boss || assignedBuses.length) return null;
        throw err;
      });
      const payload: AuthMeResponse = {
        authenticated: true,
        uid: caller.uid,
        email: caller.email,
        emailVerified: caller.emailVerified,
        roles: {
          isAdmin: caller.isAdmin,
          isSecondaryAdmin: caller.emailVerified && secondaryRole?.active === true,
          isBoss: Boolean(boss) || caller.isAdmin,
          isConductor: assignedBuses.length > 0 || caller.isAdmin,
        },
        bossId: boss?.id ?? (caller.isAdmin ? data.bosses[0]?.id ?? null : null),
        assignedBusIds,
        assignedRouteIds,
      };
      return jsonResponse(payload);
    }

    // 2. Public Passenger Endpoints
    if (method === 'GET' && path === '/api/config/public') {
      const data = await store.readState('public');
      return jsonResponse(buildPublicConfig(data, env));
    }

    if (method === 'GET' && path === '/api/payment-qr/active') {
      const data = await store.readState();
      const activeQr = null as PaymentQrConfig | null;
      return jsonResponse({
        activePaymentQr: activeQr
          ? {
              id: activeQr.id,
              label: activeQr.label,
              qrPayload: activeQr.qrPayload,
              activatedAt: activeQr.activatedAt,
            }
          : null,
      });
    }

    if (method === 'GET' && path === '/api/seats') {
      const routeId = url.searchParams.get('routeId') ?? undefined;
      const date = validateDate(url.searchParams.get('date')) ?? getLocalTodayDate();
      const departureTime = validateTimeFormat(url.searchParams.get('time')) ?? undefined;

      const snapshot = await store.withLock(async () => {
        const data = await store.readState();
        const swept = await sweepExpiredPendingHolds(store, data);
        if (swept) {
          await saveWithSync(store, data, { eventType: 'booking_cancelled' });
        }
        return buildPublicSeats(data, routeId, date, departureTime);
      });
      return jsonResponse(snapshot);
    }

    if(method==='GET'&&path==='/api/bookings/lookup'){
      const code=(url.searchParams.get('code')||'').trim().toUpperCase();
      if(!/^M3C-[A-Z0-9-]{3,90}$/.test(code))return jsonResponse({error:'Masukkan kode booking M3C-...'},400);
      const order=await store.readBookingByCode(code);
      return jsonResponse({bookings:order?[sanitizePublicBooking(order)]:[]});
    }
    if(method==='POST'&&path==='/api/bookings/check-code'){
      const body=await parseJsonBody(request);
      const code=typeof body.code==='string'?body.code.trim().toUpperCase():'';
      if(!/^M3C-[A-Z0-9-]{3,90}$/.test(code))return jsonResponse({error:'Masukkan kode booking M3C-... yang valid.'},400);
      const order=await store.withLock(()=>store.readBookingByCode(code,true));
      if(!order)return jsonResponse({error:'Kode booking tidak ditemukan.'},404);
      return jsonResponse({booking:sanitizePublicBooking(order)});
    }
    if(method==='GET'&&(path==='/api/conductor/booking-detail'||path==='/api/admin/booking-detail'||path==='/api/bos/booking-detail')){
      const caller=await resolveCaller(request,env,options);
      if(!caller?.emailVerified)return jsonResponse({error:'Login Google wajib.'},401);
      if(path.includes('/admin/')&&!caller.isAdmin)return jsonResponse({error:'Akses ditolak.'},403);
      const code=(url.searchParams.get('code')||'').trim().toUpperCase();
      if(!/^M3C-[A-Z0-9-]{3,90}$/.test(code))return jsonResponse({error:'Kode booking tidak valid.'},400);
      const order=await store.readBookingByCode(code);
      if(!order)return jsonResponse({error:'Kode booking tidak ditemukan.'},404);
      if(!caller.isAdmin){
        const bus=order.busId?await store.readBusById(order.busId):null;
        const assigned=path.includes('/conductor/')?bus?.conductorEmail:bus?.ownerBossEmail;
        if(!bus?.active||assigned?.trim().toLowerCase()!==caller.emailLower)return jsonResponse({error:'Booking bukan armada Anda.'},403);
      }
      return jsonResponse({booking:sanitizePublicBooking(order)});
    }
    if(method==='GET'&&(path==='/api/conductor/booking-page'||path==='/api/admin/booking-page')){
      const caller=await resolveCaller(request,env,options);
      if(!caller?.emailVerified)return jsonResponse({error:'Login Google wajib.'},401);
      const busId=(url.searchParams.get('busId')||'').trim(),cursor=(url.searchParams.get('cursor')||'').trim();
      if((busId&&!/^[a-zA-Z0-9_-]{1,120}$/.test(busId))||(cursor&&!/^[a-zA-Z0-9_-]{1,120}$/.test(cursor)))return jsonResponse({error:'Parameter halaman tidak valid.'},400);
      if(path.includes('/admin/')&&!caller.isAdmin)return jsonResponse({error:'Akses ditolak.'},403);
      if(!caller.isAdmin){
        const bus=busId?await store.readBusById(busId):null;
        if(!bus?.active||bus.conductorEmail?.trim().toLowerCase()!==caller.emailLower)return jsonResponse({error:'Armada bukan penugasan Anda.'},403);
      }
      const page=await store.readBookingPage(busId||undefined,cursor||undefined);
      return jsonResponse({bookings:page.bookings.filter(b=>!b.archived).map(sanitizePublicBooking),nextCursor:page.nextCursor});
    }

    if (method === 'POST' && path === '/api/bookings') {
      const body = await parseJsonBody(request);
      const passengerName =
        typeof body.passengerName === 'string' ? body.passengerName.trim() : '';
      const whatsappRaw = typeof body.whatsapp === 'string' ? body.whatsapp.trim() : '';
      const routeIdInput = typeof body.routeId === 'string' ? body.routeId : undefined;
      const date = validateDate(body.date);
      const departureTime = validateTimeFormat(body.departureTime);
      const source = body.source === 'kondektur' ? 'kondektur' : 'penumpang';
      const boardingInput =
        typeof body.boardingStop === 'string' ? body.boardingStop.trim() : '';
      const alightingInput =
        typeof body.alightingStop === 'string' ? body.alightingStop.trim() : '';

      if (passengerName.length < 2 || passengerName.length > 80) {
        return jsonResponse({ error: 'Nama lengkap wajib diisi (minimal 2 karakter).' }, 400);
      }
      if (!date) {
        return jsonResponse({ error: 'Tanggal keberangkatan tidak valid.' }, 400);
      }
      if (!departureTime) {
        return jsonResponse({ error: 'Jam keberangkatan tidak valid.' }, 400);
      }

      let conductorCaller: VerifiedFirebaseCaller | null = null;
      if (source === 'kondektur') {
        conductorCaller = await resolveCaller(request, env, options);
        if (!conductorCaller) {
          return jsonResponse(
            {
              error:
                'Kondektur harus login dengan akun Google yang ditugaskan sebelum input on-spot.',
            },
            401,
          );
        }
      }

      type LockOutcome =
        | { ok: false; statusCode: number; error: string; conflict?: number[] }
        | { ok: true; booking: BookingRecord };

      const result = await store.withLock<LockOutcome>(async () => {
        const data = await store.readState();
        if(await sweepExpiredPendingHolds(store, data)) await saveWithSync(store,data,{eventType:'booking_cancelled'});

        if (data.generalSettings.requireWhatsappValidation && !isValidWhatsapp(whatsappRaw)) {
          return {
            ok: false,
            statusCode: 400,
            error: 'Nomor WhatsApp wajib diisi dengan format valid (contoh: 081234567890).',
          };
        }

        if (source === 'penumpang' && !data.generalSettings.bookingEnabled) {
          return {
            ok: false,
            statusCode: 403,
            error: 'Pemesanan penumpang sedang ditutup sementara oleh Administrator.',
          };
        }

        if (
          source === 'penumpang' &&
          !data.generalSettings.allowSameDayBooking &&
          date === getLocalTodayDate()
        ) {
          return {
            ok: false,
            statusCode: 400,
            error: 'Sesuai kebijakan admin, pemesanan hari yang sama saat ini ditutup.',
          };
        }

        const route = data.routes.find((r) => r.id === (routeIdInput || DEFAULT_ROUTE_ID));
        if (!route || !route.active) {
          return {
            ok: false,
            statusCode: 400,
            error: 'Rute yang dipilih sedang tidak aktif atau tidak tersedia.',
          };
        }

        const scheduleValid = route.schedules.some((s) => s.time === departureTime && s.active);
        if (!scheduleValid) {
          return {
            ok: false,
            statusCode: 400,
            error: `Jadwal ${departureTime} WIB tidak aktif untuk rute ${route.name}.`,
          };
        }

        const bus = data.buses.find((b) => b.id === route.busId);
        if (!bus || !bus.active) return { ok: false, statusCode: 400, error: 'Armada tidak aktif.' };
        const boss = findBossForBus(data, bus);
        if (!boss || !boss.active) return {ok:false,statusCode:403,error:'Pemilik armada belum aktif.'};
        // New door bookings are scoped by the actual fleet owner; no region
        // activation or quota is required. Legacy token reservations are retained.
        if (source === 'kondektur') {
          if (
            conductorCaller &&
            !conductorCaller.isAdmin &&
            (bus?.conductorEmail || '').toLowerCase() !== conductorCaller.emailLower
          ) {
            return {
              ok: false,
              statusCode: 403,
              error: `Anda tidak ditugaskan sebagai kondektur untuk armada ${bus?.name}.`,
            };
          }
        }

        const maxSeatNum = bus?.seatCount ?? TOTAL_SEATS;
        const rawSeats = Array.isArray(body.seatNumbers) ? body.seatNumbers : [];
        const uniqueSeats = Array.from(
          new Set(
            rawSeats
              .map((n) => Number(n))
              .filter((n) => Number.isInteger(n) && n >= 1 && n <= maxSeatNum),
          ),
        ).sort((a, b) => a - b);

        if (uniqueSeats.length === 0) {
          return { ok: false, statusCode: 400, error: 'Pilih minimal 1 kursi yang tersedia.' };
        }

        if (
          source === 'penumpang' &&
          uniqueSeats.length > data.generalSettings.maxSeatsPerBooking
        ) {
          return {
            ok: false,
            statusCode: 400,
            error: `Maksimal ${data.generalSettings.maxSeatsPerBooking} kursi per pemesanan.`,
          };
        }

        const wa=normalizeWhatsapp(whatsappRaw);
        if(!wa || !isValidWhatsapp(whatsappRaw))return {ok:false,statusCode:400,error:'Nomor WhatsApp wajib valid.'};
        const activeUnpaid=data.bookings.filter(b=>!b.archived&&b.paymentStatus==='pending'&&isSeatOccupiedByBooking(b)&&normalizeWhatsapp(b.whatsapp)===wa).reduce((n,b)=>n+b.seatNumbers.length,0);
        if(activeUnpaid+uniqueSeats.length>2)return {ok:false,statusCode:409,error:'Maksimal 2 kursi aktif belum bayar per nomor WhatsApp.'};
        const departureMs=Date.parse(date+'T'+departureTime+':00+07:00');
        const cutoffMs=departureMs-(source==='penumpang'?15:0)*60000;
        if(!Number.isFinite(cutoffMs)||Date.now()>=cutoffMs)return {ok:false,statusCode:409,error:source==='penumpang'?'Booking online sudah ditutup 15 menit sebelum berangkat. Silakan pesan langsung kepada kenek.':'Bus sudah memasuki waktu keberangkatan.'};
        const blockedMap = getBlockedSeatsMap(data, route.id, date, departureTime);
        const blockedHit = uniqueSeats.filter((s) => blockedMap.has(s));
        if (blockedHit.length > 0) {
          return {
            ok: false,
            statusCode: 409,
            error: `Kursi ${blockedHit.map((n) => String(n).padStart(2, '0')).join(', ')} ditutup sementara oleh Administrator.`,
            conflict: blockedHit,
          };
        }

        const occupiedSet = new Set<number>();
        for (const existing of data.bookings) {
          if (!isSeatOccupiedByBooking(existing)) continue;
          if (
            existing.routeId === route.id &&
            existing.date === date &&
            existing.departureTime === departureTime
          ) {
            for (const s of existing.seatNumbers) {
              occupiedSet.add(s);
            }
          }
        }

        const conflictedSeats = uniqueSeats.filter((s) => occupiedSet.has(s));
        if (conflictedSeats.length > 0) {
          return {
            ok: false,
            statusCode: 409,
            error: `Kursi ${conflictedSeats.map((n) => String(n).padStart(2, '0')).join(', ')} sudah dipesan atau sedang dalam proses pembayaran.`,
            conflict: conflictedSeats,
          };
        }

        const boardingStop =
          boardingInput && route.stops.includes(boardingInput) ? boardingInput : route.origin;
        const alightingStop =
          alightingInput && route.stops.includes(alightingInput) ? alightingInput : route.destination;

        const fare = computeRouteSeatFare(route, data.pricing, boardingStop, alightingStop);
        const whatsapp = normalizeWhatsapp(whatsappRaw) || whatsappRaw;

        const existingOrderIds = new Set(data.bookings.map((b) => b.id.toUpperCase()));
        let orderId = generateOrderId(date);
        while (existingOrderIds.has(orderId.toUpperCase())) {
          orderId = generateOrderId(date);
        }
        const txId = generateTxId(date);

        const totalPrice = uniqueSeats.length * fare.pricePerSeat;
        const commissionAmount = uniqueSeats.length * fare.commissionPerSeat;
        const netBusRevenue = totalPrice - commissionAmount;
        if ((bus.walletBalance ?? 0) < commissionAmount || (boss.walletBalance ?? 0) < commissionAmount) return {ok:false,statusCode:409,error:'Saldo komisi armada tidak cukup. Isi saldo terverifikasi dahulu.'};
        const now = new Date();
        const holdExpiresAt = new Date(cutoffMs).toISOString();
        const prefix=(bus.vehicleCode||bus.id).toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,32)||'BUS';
        const usedCodes=new Set(data.bookings.map(b=>b.bookingCode));
        let reservationCode=''; do {reservationCode='M3C-'+prefix+'-'+randomHex(5).toUpperCase();}while(usedCodes.has(reservationCode));

        // Acquire atomic seat lock across all Cloudflare workers / isolates
        const lockRes = await store.acquireSeatLocks({
          routeId: route.id,
          date,
          departureTime,
          seatNumbers: uniqueSeats,
          orderId,
          holdExpiresAt,
          nowMs: now.getTime(),
        });

        if (!lockRes.ok) {
          return {
            ok: false,
            statusCode: 409,
            error: `Kursi ${lockRes.conflictedSeats.map((n) => String(n).padStart(2, '0')).join(', ')} baru saja dikunci oleh pelanggan lain.`,
            conflict: lockRes.conflictedSeats,
          };
        }

        const booking: BookingRecord = {
          id: orderId,
          txId,
          bookingCode: reservationCode,
          qrToken: null,
          doorPayment:true,
          passengerName,
          whatsapp,
          routeId: route.id,
          route: route.name,
          origin: route.origin,
          destination: route.destination,
          stops: [...route.stops],
          boardingStop,
          alightingStop,
          busId: bus?.id ?? route.busId,
          busName: bus?.name ?? BUS_BRAND,
          busCodeNumber: bus?.codeNumber ?? 'M3C-01',
          busPoName: bus?.poName || '',
          busVehicleCode: bus?.vehicleCode || bus?.codeNumber || '',
          ownerBossEmail: bus?.ownerBossEmail || boss?.ownerEmail || CENTRAL_ADMIN_EMAIL,
          conductorEmail: bus?.conductorEmail || CENTRAL_ADMIN_EMAIL,
          date,
          departureTime,
          seatNumbers: uniqueSeats,
          pricePerSeat: fare.pricePerSeat,
          extraFee: fare.extraFee,
          commissionAmount,
          netBusRevenue,
          totalPrice,
          paymentQrLabel: 'Bayar di pintu bus',
          status: 'booked',
          paymentStatus: 'pending',
          paymentHoldExpiresAt: holdExpiresAt,
          walletCredited: false,
          archived: false,
          recoveryHistory: [],
          source,
          createdAt: now.toISOString(),
        };

        try {
          debitBookingCommission(data, booking, bus, boss);
          data.bookings.push(booking);
          appendAudit(
            data,
            source === 'kondektur' ? booking.conductorEmail || 'Kondektur' : passengerName,
            'transaksi',
            'ORDER_PENDING_DIBUAT',
            `Order ${orderId} (${txId}) dibuat berstatus PENDING. Kode booking diterbitkan; bayar di pintu bus Rp${totalPrice.toLocaleString('id-ID')}.`,
          );
          await saveWithSync(store, data, {
            eventType: 'booking_created',
            routeId: booking.routeId,
            date: booking.date,
            departureTime: booking.departureTime,
          });
        } catch (err) {
          await store.releaseSeatLocks({
            routeId: booking.routeId,
            date: booking.date,
            departureTime: booking.departureTime,
            seatNumbers: booking.seatNumbers,
            orderId: booking.id,
          });
          throw err;
        }

        return { ok: true, booking: sanitizePublicBooking(booking) };
      });

      if (!result.ok) {
        return jsonResponse(
          { error: result.error, conflictedSeats: result.conflict },
          result.statusCode,
        );
      }
      return jsonResponse({ booking: result.booking }, 201);
    }

    // 3. Payment Endpoints (Bookings)
    const snapMatch = /^\/api\/payments\/([^/]+)\/midtrans-snap$/.exec(path);
    if (method === 'POST' && snapMatch) {
      const serverKey = getMidtransServerKey(env);
      if (!serverKey) {
        return jsonResponse(
          {
            error:
              'Midtrans Gateway belum aktif karena MIDTRANS_SERVER_KEY belum dikonfigurasi pada Secrets server. Gunakan QRIS + bukti pembayaran atau hubungi Administrator.',
          },
          503,
        );
      }

      const targetId = decodeURIComponent(snapMatch[1]).trim().toUpperCase();
      if (!targetId) return jsonResponse({ error: 'ID pesanan wajib diisi.' }, 400);

      const preCheck = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; order: BookingRecord }
      >(async () => {
        const data = await store.readState();
        const order = data.bookings.find((b) => !b.archived && b.id.toUpperCase() === targetId);
        if (!order) return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' };
        if (order.paymentStatus === 'paid' || order.paymentStatus === 'recovered') {
          return { ok: false, status: 409, error: 'Pesanan ini sudah lunas (PAID).' };
        }
        if (order.paymentStatus !== 'pending') {
          return {
            ok: false,
            status: 400,
            error: `Pesanan berstatus ${order.paymentStatus.toUpperCase()} dan tidak dapat diproses ulang.`,
          };
        }
        return { ok: true, order: { ...order } };
      });

      if (!preCheck.ok) return jsonResponse({ error: preCheck.error }, preCheck.status);

      const order = preCheck.order;
      if (order.doorPayment || order.secondaryPayment) return jsonResponse({ error: 'Pembayaran online tidak tersedia untuk pesanan ini.' }, 409);
      const snapScriptUrl = `${getMidtransSnapBaseUrl(env)}/snap/snap.js`;
      const clientKey = getMidtransClientKey(env) || null;
      const mode: 'sandbox' | 'production' = isMidtransProduction(env) ? 'production' : 'sandbox';

      if (order.gatewaySnapToken && order.gatewayRedirectUrl) {
        return jsonResponse({
          ok: true,
          snapToken: order.gatewaySnapToken,
          redirectUrl: order.gatewayRedirectUrl,
          clientKey,
          snapScriptUrl,
          mode,
          booking: sanitizePublicBooking(order),
        });
      }

      const holdMs = order.paymentHoldExpiresAt
        ? Math.max(60_000, new Date(order.paymentHoldExpiresAt).getTime() - Date.now())
        : PAYMENT_HOLD_MINUTES * 60_000;
      const durationMinutes = Math.max(
        1,
        Math.min(PAYMENT_HOLD_MINUTES, Math.ceil(holdMs / 60_000)),
      );
      const authHeader = stringToBase64(`${serverKey}:`);
      const appUrlRaw = (env.APP_URL || '').trim();
      const validCallbackUrl =
        appUrlRaw.startsWith('https://') || appUrlRaw.startsWith('http://') ? appUrlRaw : undefined;

      const snapPayload: Record<string, unknown> = {
        transaction_details: {
          order_id: order.id,
          gross_amount: order.totalPrice,
        },
        item_details: [
          {
            id: order.routeId.slice(0, 48),
            price: order.pricePerSeat,
            quantity: order.seatNumbers.length,
            name: `${order.route} (${order.date} ${order.departureTime})`.slice(0, 50),
          },
        ],
        customer_details: {
          first_name: order.passengerName.slice(0, 50),
          phone: order.whatsapp.slice(0, 20),
        },
        credit_card: { secure: true },
        expiry: { unit: 'minutes', duration: durationMinutes },
      };
      if (validCallbackUrl) {
        snapPayload.callbacks = { finish: validCallbackUrl };
      }

      const snapRes = await fetch(`${getMidtransSnapBaseUrl(env)}/snap/v1/transactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Basic ${authHeader}`,
        },
        body: JSON.stringify(snapPayload),
      });

      const snapData = (await snapRes.json().catch(() => ({}))) as {
        token?: string;
        redirect_url?: string;
        error_messages?: string[];
      };

      if (!snapRes.ok || !snapData.token || !snapData.redirect_url) {
        return jsonResponse(
          {
            error:
              'Gagal membuat sesi pembayaran Midtrans. Periksa konfigurasi Midtrans Server Key & mode Sandbox/Production.',
          },
          502,
        );
      }

      const updated = await store.withLock<BookingRecord | null>(async () => {
        const data = await store.readState();
        const target = data.bookings.find((b) => b.id === order.id);
        if (!target || target.paymentStatus !== 'pending') return target ? { ...target } : null;
        target.gatewaySnapToken = snapData.token;
        target.gatewayRedirectUrl = snapData.redirect_url;
        target.gatewayStatus = 'snap_created';
        appendAudit(
          data,
          target.passengerName,
          'transaksi',
          'MIDTRANS_SNAP_DIBUAT',
          `Sesi Midtrans ${mode.toUpperCase()} dibuat untuk order ${target.id} (Rp${target.totalPrice.toLocaleString('id-ID')}).`,
        );
        await saveWithSync(store, data, { eventType: 'payment_updated', routeId: target.routeId });
        return sanitizePublicBooking(target);
      });

      return jsonResponse({
        ok: true,
        snapToken: snapData.token,
        redirectUrl: snapData.redirect_url,
        clientKey,
        snapScriptUrl,
        mode,
        booking: updated ?? sanitizePublicBooking(order),
      });
    }

    const payStatusMatch = /^\/api\/payments\/([^/]+)\/status$/.exec(path);
    if (method === 'GET' && payStatusMatch) {
      const targetId = decodeURIComponent(payStatusMatch[1]).trim().toUpperCase();
      if (!targetId) return jsonResponse({ error: 'ID pesanan wajib diisi.' }, 400);

      const preCheck = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; booking: BookingRecord }
      >(async () => {
        const data = await store.readState();
        const swept = await sweepExpiredPendingHolds(store, data);
        if (swept) {
          await saveWithSync(store, data, { eventType: 'booking_cancelled' });
        }
        const order = data.bookings.find(
          (b) =>
            !b.archived &&
            (b.id.toUpperCase() === targetId ||
              b.txId.toUpperCase() === targetId ||
              (b.bookingCode && b.bookingCode.toUpperCase() === targetId)),
        );
        if (!order) return { ok: false, status: 404, error: 'Pesanan pembayaran tidak ditemukan.' };
        return { ok: true, booking: { ...order } };
      });

      if (!preCheck.ok) return jsonResponse({ error: preCheck.error }, preCheck.status);

      const serverKey = getMidtransServerKey(env);
      if (serverKey && !preCheck.booking.doorPayment && !preCheck.booking.secondaryPayment && preCheck.booking.paymentStatus === 'pending') {
        try {
          const authHeader = stringToBase64(`${serverKey}:`);
          const gwRes = await fetch(
            `${getMidtransApiBaseUrl(env)}/v2/${encodeURIComponent(preCheck.booking.id)}/status`,
            {
              headers: {
                Accept: 'application/json',
                Authorization: `Basic ${authHeader}`,
              },
            },
          );
          if (gwRes.ok) {
            const gwData = (await gwRes.json()) as {
              transaction_status?: string;
              fraud_status?: string;
              gross_amount?: string;
              transaction_id?: string;
            };
            const txStatus = (gwData.transaction_status || '').toLowerCase();
            const fraudOk = !gwData.fraud_status || gwData.fraud_status === 'accept';
            const grossAmt = Math.round(Number(gwData.gross_amount || 0));

            const updated = await store.withLock<BookingRecord | null>(async () => {
              const data = await store.readState();
              const order = data.bookings.find((b) => b.id === preCheck.booking.id);
              if (!order || order.paymentStatus !== 'pending') return order ? { ...order } : null;

              if (
                (txStatus === 'settlement' || (txStatus === 'capture' && fraudOk)) &&
                grossAmt === order.totalPrice
              ) {
                const issuedCode = await settleOrderAsPaid(data, order, 'Midtrans Gateway API', {
                  gatewayTransactionId: gwData.transaction_id,
                  gatewayStatus: txStatus,
                });
                await store.markSeatLocksPaid({
                  routeId: order.routeId,
                  date: order.date,
                  departureTime: order.departureTime,
                  seatNumbers: order.seatNumbers,
                  orderId: order.id,
                });
                appendAudit(
                  data,
                  'Midtrans Gateway API',
                  'transaksi',
                  'PEMBAYARAN_PAID_GATEWAY',
                  `Pembayaran ${order.id} diverifikasi PAID via Midtrans API -> Kode Booking ${issuedCode} diterbitkan.`,
                );
                await saveWithSync(store, data, {
                  eventType: 'payment_updated',
                  routeId: order.routeId,
                  date: order.date,
                  departureTime: order.departureTime,
                });
              } else if (
                txStatus === 'deny' ||
                txStatus === 'cancel' ||
                txStatus === 'expire' ||
                txStatus === 'failure'
              ) {
                markOrderUnpaidInvalid(
                  order,
                  txStatus === 'cancel' || txStatus === 'expire' ? 'cancelled' : 'failed',
                  `Status gateway Midtrans: ${txStatus.toUpperCase()}`,
                  'Midtrans Gateway API',
                  txStatus,
                );
                await store.releaseSeatLocks({
                  routeId: order.routeId,
                  date: order.date,
                  departureTime: order.departureTime,
                  seatNumbers: order.seatNumbers,
                  orderId: order.id,
                });
                appendAudit(
                  data,
                  'Midtrans Gateway API',
                  'transaksi',
                  'PEMBAYARAN_GAGAL_GATEWAY',
                  `Pesanan ${order.id} berstatus ${order.paymentStatus.toUpperCase()} dari Midtrans API (kursi dilepas, kode booking tidak terbit).`,
                );
                await saveWithSync(store, data, {
                  eventType: 'booking_cancelled',
                  routeId: order.routeId,
                  date: order.date,
                  departureTime: order.departureTime,
                });
              } else if (txStatus === 'pending') {
                order.gatewayStatus = 'pending';
                if (gwData.transaction_id) order.gatewayTransactionId = gwData.transaction_id;
                await saveWithSync(store, data);
              }
              return { ...order };
            });

            if (updated) {
              return jsonResponse({
                booking: sanitizePublicBooking(updated),
                gatewayConfigured: true,
                gatewayMode: isMidtransProduction(env) ? 'production' : 'sandbox',
              });
            }
          }
        } catch {
          // Ignore transient gateway polling error
        }
      }

      return jsonResponse({
        booking: sanitizePublicBooking(preCheck.booking),
        gatewayConfigured: Boolean(serverKey),
        gatewayMode: isMidtransProduction(env) ? 'production' : 'sandbox',
      });
    }

    const submitProofMatch = /^\/api\/payments\/([^/]+)\/submit-proof$/.exec(path);
    if (method === 'POST' && submitProofMatch) {
      return jsonResponse({error:'M3CAR BUS hanya menerima pembayaran di pintu bus. Upload bukti tidak tersedia.'},410);
    }
    const cancelPayMatch = /^\/api\/payments\/([^/]+)\/cancel$/.exec(path);
    if (method === 'POST' && cancelPayMatch) {
      const targetId = decodeURIComponent(cancelPayMatch[1]).trim().toUpperCase();
      const outcome = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; booking: BookingRecord }
      >(async () => {
        const data = await store.readState();
        const order = data.bookings.find((b) => !b.archived && b.id.toUpperCase() === targetId);
        if (!order) return { ok: false, status: 404, error: 'Pesanan tidak ditemukan.' };
        if (order.paymentStatus === 'paid' || order.paymentStatus === 'recovered') {
          return {
            ok: false,
            status: 400,
            error: 'Pesanan yang sudah dibayar (PAID) tidak dapat dibatalkan oleh pelanggan.',
          };
        }
        markOrderUnpaidInvalid(
          order,
          'cancelled',
          'Dibatalkan oleh pelanggan sebelum pembayaran terverifikasi.',
          order.passengerName,
          'cancel',
        );
        await store.releaseSeatLocks({
          routeId: order.routeId,
          date: order.date,
          departureTime: order.departureTime,
          seatNumbers: order.seatNumbers,
          orderId: order.id,
        });
        appendAudit(
          data,
          order.passengerName,
          'transaksi',
          'BATAL_ORDER_PENDING',
          `Order ${order.id} dibatalkan sebelum PAID; kursi dilepas dan tidak ada kode booking yang diterbitkan.`,
        );
        await saveWithSync(store, data, {
          eventType: 'booking_cancelled',
          routeId: order.routeId,
          date: order.date,
          departureTime: order.departureTime,
        });
        return { ok: true, booking: sanitizePublicBooking(order) };
      });

      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);

      const serverKey = getMidtransServerKey(env);
      if (serverKey && (outcome.booking.gatewaySnapToken || outcome.booking.gatewayTransactionId)) {
        try {
          const authHeader = stringToBase64(`${serverKey}:`);
          await fetch(
            `${getMidtransApiBaseUrl(env)}/v2/${encodeURIComponent(outcome.booking.id)}/cancel`,
            {
              method: 'POST',
              headers: { Accept: 'application/json', Authorization: `Basic ${authHeader}` },
            },
          );
        } catch {
          // Best effort
        }
      }
      return jsonResponse({ ok: true, booking: outcome.booking });
    }

    // 4. Server-to-Server Payment Webhook (Handles BOTH Bookings ORD-... and Boss Topups TOP-...)
    if (method === 'POST' && path === '/api/payments/webhook') {
      const body = await parseJsonBody(request);
      const orderId = String(body.order_id || body.orderId || '').trim().toUpperCase();
      const rawStatus = String(body.transaction_status || body.status || '').trim().toLowerCase();
      const grossAmountRaw = String(body.gross_amount ?? body.grossAmount ?? '').trim();
      const statusCode = String(body.status_code ?? '200').trim();
      const midtransSig = typeof body.signature_key === 'string' ? body.signature_key.trim() : '';
      const hmacSigHeader = (
        request.headers.get('x-m3car-signature') ||
        request.headers.get('X-M3CAR-Signature') ||
        request.headers.get('x-webhook-signature') ||
        request.headers.get('X-Webhook-Signature') ||
        ''
      ).trim();

      if (!orderId || !rawStatus) {
        return jsonResponse({ error: 'Payload webhook tidak lengkap.' }, 400);
      }

      const midtransServerKey = getMidtransServerKey(env);
      const webhookSecret = getPaymentWebhookSecret(env);

      if (!midtransServerKey && !webhookSecret) {
        return jsonResponse(
          {
            error:
              'Konfigurasi webhook pembayaran belum diatur (MIDTRANS_SERVER_KEY atau PAYMENT_WEBHOOK_SECRET masih kosong).',
          },
          503,
        );
      }

      let signatureVerified = false;
      let verifierLabel = 'Payment Gateway Webhook';

      if (midtransSig) {
        if (!midtransServerKey) {
          return jsonResponse({ error: 'MIDTRANS_SERVER_KEY belum diatur di server.' }, 503);
        }
        const expectedMidtrans = await sha512Hex(
          `${orderId}${statusCode}${grossAmountRaw}${midtransServerKey}`,
        );
        signatureVerified = timingSafeHexEqual(midtransSig, expectedMidtrans);
        verifierLabel = 'Midtrans Webhook';
      } else if (hmacSigHeader) {
        if (!webhookSecret) {
          return jsonResponse({ error: 'PAYMENT_WEBHOOK_SECRET belum diatur di server.' }, 503);
        }
        const expectedHmac = await hmacSha256Hex(
          webhookSecret,
          `${orderId}|${rawStatus}|${grossAmountRaw}`,
        );
        signatureVerified = timingSafeHexEqual(hmacSigHeader, expectedHmac);
        verifierLabel = 'Signed Payment Webhook';
      }

      if (!signatureVerified) {
        return jsonResponse(
          { error: 'Tanda tangan webhook pembayaran tidak valid atau tidak terotorisasi.' },
          401,
        );
      }

      const fraudStatus = String(body.fraud_status || 'accept').toLowerCase();
      const isSuccess =
        rawStatus === 'paid' ||
        rawStatus === 'settlement' ||
        (rawStatus === 'capture' && fraudStatus === 'accept');
      const isCancelled = rawStatus === 'cancel' || rawStatus === 'cancelled' || rawStatus === 'expire';
      const isFailed = rawStatus === 'deny' || rawStatus === 'failure' || rawStatus === 'failed';
      const grossAmountNum = Math.round(Number(grossAmountRaw) || 0);

      // Handle Boss Top-up Webhook
      if (orderId.startsWith('TOP-')) {
        const topupOutcome = await store.withLock<
          { ok: false; status: number; error: string } | { ok: true; topup: BossTopupRecord }
        >(async () => {
          const data = await store.readState();
          const topup = data.bossTopups.find((t) => t.id.toUpperCase() === orderId);
          if (!topup) return { ok: false, status: 404, error: 'Order top-up tidak ditemukan.' };
          if (grossAmountNum !== topup.amount) {
            return {
              ok: false,
              status: 400,
              error: `Nominal webhook (${grossAmountNum}) tidak sesuai nominal top-up (${topup.amount}).`,
            };
          }

          if (isSuccess) {
            // Gateway confirmation is evidence only; only Admin Pusat may credit a BOS wallet.
            topup.gatewayTransactionId = typeof body.transaction_id === 'string' ? body.transaction_id : topup.gatewayTransactionId;
            topup.gatewayStatus = rawStatus;
          } else if ((isCancelled || isFailed) && !topup.walletCredited) {
            topup.status = isCancelled ? 'cancelled' : 'failed';
            topup.failureReason = `Webhook gateway: ${rawStatus.toUpperCase()}`;
            topup.verifiedAt = new Date().toISOString();
            topup.verifiedBy = verifierLabel;
            topup.gatewayStatus = rawStatus;
            appendAudit(
              data,
              verifierLabel,
              'bos',
              'WEBHOOK_TOPUP_GAGAL',
              `Webhook menandai top-up ${topup.id} berstatus ${topup.status.toUpperCase()}.`,
            );
          }

          await saveWithSync(store, data, { eventType: 'config_updated' });
          return { ok: true, topup: sanitizeBossTopup(topup) };
        });

        if (!topupOutcome.ok) return jsonResponse({ error: topupOutcome.error }, topupOutcome.status);
        return jsonResponse({ ok: true, topup: topupOutcome.topup });
      }

      // Handle Booking Order Webhook
      const outcome = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; booking: BookingRecord }
      >(async () => {
        const data = await store.readState();
        const order = data.bookings.find((b) => !b.archived && b.id.toUpperCase() === orderId);
        if (!order) return { ok: false, status: 404, error: 'Order tidak ditemukan.' };

        if (order.doorPayment || order.secondaryPayment) return { ok: false, status: 409, error: 'Pembayaran online tidak tersedia untuk pesanan ini.' };
        if (grossAmountNum !== order.totalPrice) {
          return {
            ok: false,
            status: 400,
            error: `Nominal webhook (${grossAmountNum}) tidak sesuai tagihan order (${order.totalPrice}).`,
          };
        }

        if (isSuccess) {
          const code = await settleOrderAsPaid(data, order, verifierLabel, {
            gatewayTransactionId:
              typeof body.transaction_id === 'string' ? body.transaction_id : undefined,
            gatewayStatus: rawStatus,
          });
          await store.markSeatLocksPaid({
            routeId: order.routeId,
            date: order.date,
            departureTime: order.departureTime,
            seatNumbers: order.seatNumbers,
            orderId: order.id,
          });
          appendAudit(
            data,
            verifierLabel,
            'transaksi',
            'WEBHOOK_PEMBAYARAN_PAID',
            `Webhook memverifikasi pembayaran ${order.id} -> Kode Booking unik ${code} diterbitkan.`,
          );
        } else if (isCancelled || isFailed) {
          markOrderUnpaidInvalid(
            order,
            isCancelled ? 'cancelled' : 'failed',
            `Webhook gateway: ${rawStatus.toUpperCase()}`,
            verifierLabel,
            rawStatus,
          );
          await store.releaseSeatLocks({
            routeId: order.routeId,
            date: order.date,
            departureTime: order.departureTime,
            seatNumbers: order.seatNumbers,
            orderId: order.id,
          });
          appendAudit(
            data,
            verifierLabel,
            'transaksi',
            'WEBHOOK_PEMBAYARAN_DITOLAK',
            `Webhook menandai ${order.id} berstatus ${order.paymentStatus.toUpperCase()} dan melepas kursi.`,
          );
        } else if (rawStatus === 'pending') {
          order.gatewayStatus = 'pending';
          if (typeof body.transaction_id === 'string') {
            order.gatewayTransactionId = body.transaction_id;
          }
          order.bookingCode = null;
          order.qrToken = null;
        }

        await saveWithSync(store, data, {
          eventType: isCancelled || isFailed ? 'booking_cancelled' : 'payment_updated',
          routeId: order.routeId,
          date: order.date,
          departureTime: order.departureTime,
        });
        return { ok: true, booking: sanitizePublicBooking(order) };
      });

      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);
      return jsonResponse({ ok: true, booking: outcome.booking });
    }

    // Booking-only flow: no payment gateway or proof uploads for door reservations.
    // 5. Kondektur Endpoints
    if (method === 'GET' && path === '/api/conductor/manifest') {
      const auth = await requireConductor(request, store, env, options);
      if (!auth.ok) return auth.response;

      const requestedRouteId = url.searchParams.get('routeId') ?? undefined;
      const date = validateDate(url.searchParams.get('date')) ?? getLocalTodayDate();
      const departureTime = validateTimeFormat(url.searchParams.get('time')) ?? undefined;

      const swept = await sweepExpiredPendingHolds(store, auth.data);
      if (swept) {
        await saveWithSync(store, auth.data, { eventType: 'booking_cancelled' });
      }

      const allowedRoutes = auth.data.routes.filter(
        (r) => auth.caller.isAdmin || auth.assignedBusIds.includes(r.busId),
      );
      if (allowedRoutes.length === 0) {
        return jsonResponse({ error: 'Tidak ada perjalanan yang ditugaskan untuk akun Anda.' }, 403);
      }
      const routeToCheck = requestedRouteId
        ? auth.data.routes.find((r) => r.id === requestedRouteId)
        : allowedRoutes[0];
      if (
        routeToCheck &&
        !auth.caller.isAdmin &&
        !auth.assignedBusIds.includes(routeToCheck.busId)
      ) {
        return jsonResponse(
          {
            error:
              'Akses ditolak. Kondektur hanya dapat melihat perjalanan armada yang ditugaskan.',
          },
          403,
        );
      }

      const effectiveRouteId = routeToCheck?.id || allowedRoutes[0].id;
      // Queue covers every assigned bus, including trips other than the selected manifest.
      const arrivalQueue = auth.data.bookings.filter(b => !b.archived && b.arrivalRequestedAt &&
        b.busId && auth.assignedBusIds.includes(b.busId) && b.status !== 'checked_in' &&
        (isBookingPaymentSettled(b) || (b.doorPayment && b.paymentStatus === 'pending' && isSeatOccupiedByBooking(b))))
        .sort((a,b)=>(b.arrivalRequestedAt || '').localeCompare(a.arrivalRequestedAt || ''));
      return jsonResponse({...buildConductorManifest(auth.data, effectiveRouteId, date, departureTime),arrivalQueue});
    }

    if (method === 'POST' && path === '/api/conductor/checkin') {
      const caller=await resolveCaller(request,env,options);
      if(!caller?.emailVerified)return jsonResponse({error:'Login Google kondektur wajib.'},401);

      const body = await parseJsonBody(request);
      const targetCode = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
      if (!/^M3C-[A-Z0-9-]{3,90}$/.test(targetCode)) return jsonResponse({error:'Kode booking M3C-... wajib diisi.'},400);
      const action = body.action === 'reject' ? 'reject' : body.action === 'pay' || body.paymentMethod ? 'pay' : 'checkin';

      const outcome = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; booking: BookingRecord }
      >(async () => {
        const data = await store.readBookingActionState(targetCode,action);
        const candidate = data.bookings.find(
          (b) =>
            !b.archived &&
            b.bookingCode?.toUpperCase() === targetCode,
        );
        if (!candidate) return { ok: false, status: 404, error: `Tiket ${targetCode} tidak ditemukan.` };
        const liveBus=data.buses.find(b=>b.id===candidate.busId);
        if(!liveBus||!liveBus.active||(!caller.isAdmin&&(liveBus.conductorEmail||'').toLowerCase()!==caller.emailLower))return {ok:false,status:403,error:'Tiket bukan armada yang ditugaskan.'};
        if(candidate.status==='checked_in')return {ok:false,status:409,error:'Kode booking sudah digunakan.'};
        if(action==='reject'){
          if(candidate.paymentStatus==='cancelled'||candidate.paymentStatus==='failed') return {ok:true,booking:candidate};
          if(candidate.paymentStatus!=='pending'||!candidate.doorPayment)return {ok:false,status:409,error:'Tiket lunas tidak boleh ditolak tanpa rekonsiliasi Admin Pusat.'};
          markOrderUnpaidInvalid(candidate,'cancelled','Booking ditolak kondektur: penumpang tidak jadi naik.',caller.email);
          appendAudit(data,caller.email,'transaksi','BOOKING_DITOLAK',`Kode ${candidate.bookingCode}; kursi ${candidate.seatNumbers.join(', ')} dilepas.`);
          refundCancelledCommissions(data);
          await store.saveBookingActionState(data,{bookingCode:candidate.bookingCode,eventType:'booking_cancelled',routeId:candidate.routeId,date:candidate.date,departureTime:candidate.departureTime},'release');
          return {ok:true,booking:candidate};
        }
        if(action==='pay'&&isBookingPaymentSettled(candidate))return {ok:false,status:409,error:'Tiket sudah lunas. Gunakan CHECK-IN.'};
        if(candidate.doorPayment&&candidate.paymentStatus==='pending'){
          if(!candidate.bookingCode||candidate.bookingCode.toUpperCase()!==targetCode)return {ok:false,status:400,error:'Masukkan kode booking resmi.'};
          if(!candidate.paymentHoldExpiresAt||!Number.isFinite(Date.parse(candidate.paymentHoldExpiresAt))||Date.now()>=Date.parse(candidate.paymentHoldExpiresAt))return {ok:false,status:409,error:'Booking hangus; pesan ulang kursi jika tersedia.'};
          const method=body.paymentMethod;
          if(action!=='pay'||(method!=='CASH'&&method!=='TRANSFER'))return {ok:false,status:400,error:'Pilih BAYAR CASH atau BAYAR TRANSFER setelah dana diterima.'};
          if(!caller.isAdmin && (candidate.ownerBossEmail||'').toLowerCase()!==(liveBus.ownerBossEmail||'').toLowerCase())return {ok:false,status:403,error:'Pemilik kendaraan berubah. Hubungi Admin Utama.'};
          if(candidate.secondaryPaymentEmail){
            const q=await store.getRegionQuota(candidate.secondaryPaymentEmail);
            if(q.remaining<candidate.seatNumbers.length||Number(q.holds[candidate.id])!==candidate.seatNumbers.length)return {ok:false,status:409,error:'Token tidak cukup. Hubungi Admin Utama.'};
          }
          await settleOrderAsPaid(data,candidate,caller.email);
          candidate.paymentMethod=method;candidate.paymentConductorName=caller.isAdmin?'Admin Utama':liveBus.conductorName||caller.email;
          candidate.status='booked';
          appendAudit(data,caller.email,'transaksi','BAYAR_DI_PINTU',`Kode ${candidate.bookingCode}; Kenek ${candidate.paymentConductorName}; ${method}; ${candidate.paymentVerifiedAt}; ${candidate.seatNumbers.length} kursi. Menunggu CHECK-IN.`);
          await store.saveBookingActionState(data,{bookingCode:candidate.bookingCode,eventType:'payment_updated',routeId:candidate.routeId,date:candidate.date,departureTime:candidate.departureTime},'paid');
          return {ok:true,booking:candidate};
        }
        if (!isBookingPaymentSettled(candidate)) {
          return {
            ok: false,
            status: 403,
            error: `Pembayaran pesanan ${candidate.id} berstatus ${candidate.paymentStatus.toUpperCase()}. Driver/Kondektur hanya dapat menerima pesanan yang sudah PAID dan terverifikasi.`,
          };
        }
        { // Already-used booking rejected above.
          candidate.status = 'checked_in';
          candidate.checkedInAt = new Date().toISOString();
          appendAudit(
            data,
            caller.email,
            'transaksi',
            'CHECKIN_TIKET',
            `Kondektur check-in kode booking ${candidate.bookingCode || candidate.id} (${candidate.passengerName}).`,
          );
          await store.saveBookingActionState(data, {
            bookingCode:candidate.bookingCode,
            eventType: 'payment_updated',
            routeId: candidate.routeId,
            date: candidate.date,
            departureTime: candidate.departureTime,
          });
        }
        return { ok: true, booking: candidate };
      });

      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);
      return jsonResponse({ booking: outcome.booking });
    }

    if(method==='DELETE' && /^\/api\/conductor\/bookings\/[^/]+$/.test(path))return jsonResponse({error:'Koreksi/pembatalan hanya oleh Admin Utama.'},403);

    // 6. BOS.M3CAR.ID Endpoints (Per-Bus Wallet, Verified Topups, Deductions, Schedules, Drivers)
    if (method === 'GET' && path === '/api/bos/overview') {
      const requestedBossId = url.searchParams.get('bossId') ?? undefined;
      const auth = await requireBoss(request, store, env, options, requestedBossId);
      if (!auth.ok) return auth.response;
      return jsonResponse(buildBosOverview(auth.data, auth.boss, env));
    }

    if (method === 'POST' && path === '/api/bos/topup') {
      const body = await parseJsonBody(request);
      const requestedBossId = typeof body.bossId === 'string' ? body.bossId : undefined;
      const auth = await requireBoss(request, store, env, options, requestedBossId);
      if (!auth.ok) return auth.response;

      const amount = Math.round(Number(body.amount) || 0);
      const methodName =
        typeof body.method === 'string' && body.method.trim()
          ? body.method.trim().slice(0, 60)
          : 'Transfer Bank VA / QRIS';
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : '';
      const requestedBusId = typeof body.busId === 'string' ? body.busId.trim() : '';

      if (amount < 10_000 || amount > 500_000_000) {
        return jsonResponse({ error: 'Nominal pengisian saldo minimal Rp10.000.' }, 400);
      }

      const outcome = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; data: BosOverviewResponse; topup: BossTopupRecord }
      >(async () => {
        const data = await store.readState();
        const boss = data.bosses.find((b) => b.id === auth.boss.id);
        if (!boss) return { ok: false, status: 404, error: 'Akun bos tidak ditemukan.' };

        const ownedBuses = data.buses.filter(
          (b) =>
            b.ownerBossId === boss.id ||
            (b.ownerBossEmail || '').toLowerCase() === boss.ownerEmail.toLowerCase(),
        );
        const targetBus = requestedBusId
          ? ownedBuses.find((b) => b.id === requestedBusId)
          : ownedBuses[0];
        if (requestedBusId && !targetBus) {
          return {
            ok: false,
            status: 403,
            error: 'Armada bus tujuan top-up tidak ditemukan atau bukan milik Anda.',
          };
        }

        // STRICT RULE: Top-up starts PENDING and NEVER credits balance before Gateway/Admin verification!
        const topup: BossTopupRecord = {
          id: `TOP-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`,
          bossId: boss.id,
          busId: targetBus?.id ?? null,
          busName: targetBus?.name ?? 'Dompet Bos Utama',
          ownerEmail: boss.ownerEmail,
          amount,
          method: methodName,
          note: note || `Top-up saldo ${targetBus?.name || boss.name}`,
          status: 'pending',
          walletCredited: false,
          createdAt: new Date().toISOString(),
          createdBy: auth.caller.email,
        };
        data.bossTopups.unshift(topup);
        appendAudit(
          data,
          auth.caller.email,
          'bos',
          'PERMINTAAN_TOPUP_SALDO',
          `Bos ${boss.name} mengajukan top-up Rp${amount.toLocaleString('id-ID')} (${targetBus?.name || 'Dompet Utama'}) berstatus PENDING menunggu pembayaran/verifikasi.`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return { ok: true, data: buildBosOverview(data, boss, env), topup: sanitizeBossTopup(topup) };
      });

      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);
      return jsonResponse({ ...outcome.data, createdTopup: outcome.topup }, 201);
    }

    const topupSnapMatch = /^\/api\/bos\/topups\/([^/]+)\/midtrans-snap$/.exec(path);
    if (method === 'POST' && topupSnapMatch) {
      const serverKey = getMidtransServerKey(env);
      if (!serverKey) {
        return jsonResponse(
          {
            error:
              'Midtrans Gateway belum aktif karena MIDTRANS_SERVER_KEY belum dikonfigurasi pada Secrets server. Gunakan QRIS + bukti bayar atau hubungi Administrator.',
          },
          503,
        );
      }
      const auth = await requireBoss(request, store, env, options);
      if (!auth.ok) return auth.response;

      const topupId = decodeURIComponent(topupSnapMatch[1]).trim().toUpperCase();
      const topup = auth.data.bossTopups.find((t) => t.id.toUpperCase() === topupId);
      if (!topup) return jsonResponse({ error: 'Order top-up tidak ditemukan.' }, 404);
      if (!auth.caller.isAdmin && topup.bossId !== auth.boss.id) {
        return jsonResponse({ error: 'Akses ditolak untuk top-up mitra lain.' }, 403);
      }
      if (topup.status === 'paid') {
        return jsonResponse({ error: 'Top-up ini sudah diverifikasi lunas (PAID).' }, 409);
      }
      if (topup.status !== 'pending') {
        return jsonResponse({ error: `Top-up berstatus ${topup.status.toUpperCase()}.` }, 400);
      }

      const mode: 'sandbox' | 'production' = isMidtransProduction(env) ? 'production' : 'sandbox';
      const snapScriptUrl = `${getMidtransSnapBaseUrl(env)}/snap/snap.js`;
      const clientKey = getMidtransClientKey(env) || null;
      if (topup.gatewaySnapToken && topup.gatewayRedirectUrl) {
        return jsonResponse({
          ok: true,
          snapToken: topup.gatewaySnapToken,
          redirectUrl: topup.gatewayRedirectUrl,
          clientKey,
          snapScriptUrl,
          mode,
          topup: sanitizeBossTopup(topup),
        });
      }

      const authHeader = stringToBase64(`${serverKey}:`);
      const snapRes = await fetch(`${getMidtransSnapBaseUrl(env)}/snap/v1/transactions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Basic ${authHeader}`,
        },
        body: JSON.stringify({
          transaction_details: { order_id: topup.id, gross_amount: topup.amount },
          item_details: [
            {
              id: (topup.busId || topup.bossId).slice(0, 48),
              price: topup.amount,
              quantity: 1,
              name: `Top-up Saldo ${topup.busName || auth.boss.name}`.slice(0, 50),
            },
          ],
          customer_details: {
            first_name: auth.boss.name.slice(0, 50),
            email: auth.boss.ownerEmail,
          },
          credit_card: { secure: true },
        }),
      });
      const snapData = (await snapRes.json().catch(() => ({}))) as {
        token?: string;
        redirect_url?: string;
      };
      if (!snapRes.ok || !snapData.token || !snapData.redirect_url) {
        return jsonResponse({ error: 'Gagal membuat sesi Midtrans top-up saldo.' }, 502);
      }

      await store.withLock(async () => {
        const data = await store.readState();
        const target = data.bossTopups.find((t) => t.id === topup.id);
        if (target && target.status === 'pending') {
          target.gatewaySnapToken = snapData.token;
          target.gatewayRedirectUrl = snapData.redirect_url;
          target.gatewayStatus = 'snap_created';
          await saveWithSync(store, data);
        }
      });

      return jsonResponse({
        ok: true,
        snapToken: snapData.token,
        redirectUrl: snapData.redirect_url,
        clientKey,
        snapScriptUrl,
        mode,
      });
    }

    const topupStatusMatch = /^\/api\/bos\/topups\/([^/]+)\/status$/.exec(path);
    if (method === 'GET' && topupStatusMatch) {
      const auth = await requireBoss(request, store, env, options);
      if (!auth.ok) return auth.response;

      const topupId = decodeURIComponent(topupStatusMatch[1]).trim().toUpperCase();
      const target = auth.data.bossTopups.find((t) => t.id.toUpperCase() === topupId);
      if (!target) return jsonResponse({ error: 'Permintaan top-up tidak ditemukan.' }, 404);
      if (!auth.caller.isAdmin && target.bossId !== auth.boss.id) {
        return jsonResponse({ error: 'Akses ditolak.' }, 403);
      }

      const serverKey = getMidtransServerKey(env);
      if (serverKey && target.status === 'pending') {
        try {
          const gwRes = await fetch(
            `${getMidtransApiBaseUrl(env)}/v2/${encodeURIComponent(target.id)}/status`,
            {
              headers: {
                Accept: 'application/json',
                Authorization: `Basic ${stringToBase64(`${serverKey}:`)}`,
              },
            },
          );
          if (gwRes.ok) {
            const gwData = (await gwRes.json()) as {
              transaction_status?: string;
              fraud_status?: string;
              gross_amount?: string;
              transaction_id?: string;
            };
            const txStatus = (gwData.transaction_status || '').toLowerCase();
            const fraudOk = !gwData.fraud_status || gwData.fraud_status === 'accept';
            const grossAmt = Math.round(Number(gwData.gross_amount || 0));

            const fresh = await store.withLock(async () => {
              const data = await store.readState();
              const item = data.bossTopups.find((t) => t.id === target.id);
              if (!item || item.status !== 'pending') return data;
              if (
                (txStatus === 'settlement' || (txStatus === 'capture' && fraudOk)) &&
                grossAmt === item.amount
              ) {
                item.gatewayTransactionId = gwData.transaction_id;
                item.gatewayStatus = txStatus;
                // Keep PENDING until BOS submits proof and Admin Pusat approves.
                await saveWithSync(store, data, { eventType: 'config_updated' });
              } else if (
                txStatus === 'deny' ||
                txStatus === 'cancel' ||
                txStatus === 'expire' ||
                txStatus === 'failure'
              ) {
                item.status = txStatus === 'cancel' || txStatus === 'expire' ? 'cancelled' : 'failed';
                item.failureReason = `Gateway Midtrans: ${txStatus.toUpperCase()}`;
                item.gatewayStatus = txStatus;
                await saveWithSync(store, data, { eventType: 'config_updated' });
              }
              return data;
            });
            const freshBoss = fresh.bosses.find((b) => b.id === auth.boss.id) ?? auth.boss;
            return jsonResponse(buildBosOverview(fresh, freshBoss, env));
          }
        } catch {
          // Ignore transient gateway failure
        }
      }

      return jsonResponse(buildBosOverview(auth.data, auth.boss, env));
    }

    const topupProofMatch = /^\/api\/bos\/topups\/([^/]+)\/submit-proof$/.exec(path);
    if (method === 'POST' && topupProofMatch) {
      const auth = await requireBoss(request, store, env, options);
      if (!auth.ok) return auth.response;

      const topupId = decodeURIComponent(topupProofMatch[1]).trim().toUpperCase();
      const body = await parseJsonBody(request);
      const payerReference =
        typeof body.payerReference === 'string' ? body.payerReference.trim() : '';
      const channel =
        typeof body.channel === 'string' && body.channel.trim()
          ? body.channel.trim().slice(0, 60)
          : 'QRIS / Transfer Bank';
      const proofImageDataUrl =
        typeof body.proofImageDataUrl === 'string' ? body.proofImageDataUrl.trim() : '';

      if (payerReference.length < 6 || payerReference.length > 64) {
        return jsonResponse(
          { error: 'Nomor referensi transfer / RRN wajib diisi (6-64 karakter).' },
          400,
        );
      }
      if (!proofImageDataUrl) {
        return jsonResponse({ error: 'Unggah bukti pembayaran berupa gambar.' }, 400);
      }
      // Keep proof + metadata within the Firestore document size limit.
      if (proofImageDataUrl.length > 880000) return jsonResponse({error:'Gambar bukti terlalu besar. Gunakan gambar maksimal 640 KB.'},400);
      const verifiedImg = await verifyImageProofDataUrl(proofImageDataUrl);
      if (!verifiedImg.ok) return jsonResponse({ error: verifiedImg.error }, 400);

      const outcome = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; data: BosOverviewResponse }
      >(async () => {
        const data = await store.readState();
        const boss = data.bosses.find((b) => b.id === auth.boss.id)!;
        const topup = data.bossTopups.find((t) => t.id.toUpperCase() === topupId);
        if (!topup) return { ok: false, status: 404, error: 'Permintaan top-up tidak ditemukan.' };
        if (!auth.caller.isAdmin && topup.bossId !== boss.id) {
          return { ok: false, status: 403, error: 'Akses ditolak.' };
        }
        if (topup.status === 'paid') {
          return { ok: false, status: 409, error: 'Top-up ini sudah diverifikasi PAID.' };
        }
        if (topup.status !== 'pending') {
          return {
            ok: false,
            status: 400,
            error: `Top-up sudah berstatus ${topup.status.toUpperCase()}.`,
          };
        }

        const normalizedRef = payerReference.toLowerCase();
        const dupRef =
          data.bossTopups.some(
            (t) => t.id !== topup.id && (t.payerReference || '').trim().toLowerCase() === normalizedRef,
          ) ||
          data.bookings.some(
            (b) => b.paymentProof && b.paymentProof.payerReference.trim().toLowerCase() === normalizedRef,
          );
        if (dupRef) {
          return {
            ok: false,
            status: 409,
            error: 'Nomor referensi transfer sudah pernah dipakai pada transaksi lain.',
          };
        }

        const dupHash =
          data.bossTopups.some((t) => t.id !== topup.id && t.proofHash === verifiedImg.proofHash) ||
          data.bookings.some((b) => b.paymentProof?.proofHash === verifiedImg.proofHash);
        if (dupHash) {
          return {
            ok: false,
            status: 409,
            error: 'Gambar bukti pembayaran ini terdeteksi duplikat dengan transaksi lain.',
          };
        }

        topup.payerReference = payerReference;
        topup.channel = channel;
        topup.proofHash = verifiedImg.proofHash;
        topup.proofMimeType = verifiedImg.mimeType;
        topup.proofDataUrl = proofImageDataUrl;
        topup.proofSubmittedAt = new Date().toISOString();

        appendAudit(
          data,
          auth.caller.email,
          'bos',
          'KIRIM_BUKTI_TOPUP',
          `Bos ${boss.name} mengirim bukti top-up ${topup.id} (Ref: ${payerReference}) menunggu verifikasi Admin.`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return { ok: true, data: buildBosOverview(data, boss, env) };
      });

      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);
      return jsonResponse(outcome.data);
    }

    if (method === 'POST' && path === '/api/bos/wallet-deduct') {
      const body = await parseJsonBody(request);
      const requestedBossId = typeof body.bossId === 'string' ? body.bossId : undefined;
      const auth = await requireBoss(request, store, env, options, requestedBossId);
      if (!auth.ok) return auth.response;

      const busId = typeof body.busId === 'string' ? body.busId.trim() : '';
      const amount = Math.round(Number(body.amount) || 0);
      const txType =
        body.type === 'settlement_payout' ? 'settlement_payout' : 'operational_deduction';
      const description =
        typeof body.description === 'string' && body.description.trim()
          ? body.description.trim().slice(0, 200)
          : '';

      if (!busId) return jsonResponse({ error: 'Pilih unit bus yang saldonya akan dipotong.' }, 400);
      if (amount <= 0 || amount > 500_000_000) {
        return jsonResponse({ error: 'Nominal pemotongan saldo harus lebih dari Rp0.' }, 400);
      }
      if (description.length < 3) {
        return jsonResponse({ error: 'Keterangan pengeluaran / penarikan minimal 3 karakter.' }, 400);
      }

      const outcome = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; data: BosOverviewResponse }
      >(async () => {
        const data = await store.readState();
        const boss = data.bosses.find((b) => b.id === auth.boss.id)!;
        const bus = data.buses.find((b) => b.id === busId);
        if (!bus) return { ok: false, status: 404, error: 'Unit bus tidak ditemukan.' };
        if (!auth.caller.isAdmin && bus.ownerBossId !== boss.id) {
          return {
            ok: false,
            status: 403,
            error: 'Akses ditolak. Anda hanya dapat mengelola saldo armada milik sendiri.',
          };
        }

        const beforeBal = Math.max(0, Math.round(bus.walletBalance ?? 0));
        if (beforeBal < amount) {
          return {
            ok: false,
            status: 400,
            error: `Saldo unit ${bus.name} (${beforeBal.toLocaleString('id-ID')}) tidak mencukupi untuk pemotongan Rp${amount.toLocaleString('id-ID')}.`,
          };
        }

        const afterBal = beforeBal - amount;
        adjustBusAndBossBalance(data, bus, boss, -amount);

        appendWalletTx(data, {
          id: `WTX-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`,
          busId: bus.id,
          busName: bus.name,
          bossId: boss.id,
          ownerEmail: boss.ownerEmail,
          type: txType,
          direction: 'debit',
          amount,
          balanceBefore: beforeBal,
          balanceAfter: afterBal,
          description,
          actor: auth.caller.email,
          createdAt: new Date().toISOString(),
        });

        appendAudit(
          data,
          auth.caller.email,
          'bos',
          'POTONG_SALDO_ARMADA',
          `Pemotongan saldo ${bus.name} sebesar Rp${amount.toLocaleString('id-ID')} (${description}). Sisa saldo: Rp${afterBal.toLocaleString('id-ID')}.`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return { ok: true, data: buildBosOverview(data, boss, env) };
      });

      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);
      return jsonResponse(outcome.data);
    }

    const bosScheduleMatch = /^\/api\/bos\/buses\/([^/]+)\/schedules$/.exec(path);
    if (method === 'PUT' && bosScheduleMatch) {
      const body = await parseJsonBody(request);
      const auth = await requireBoss(request, store, env, options);
      if (!auth.ok) return auth.response;

      if (!auth.caller.isAdmin && !auth.boss.permissions?.canManageBusSchedule) {
        return jsonResponse(
          { error: 'Akun Anda belum memiliki hak akses untuk mengubah jadwal keberangkatan bus.' },
          403,
        );
      }

      const busId = decodeURIComponent(bosScheduleMatch[1]);
      const outcome = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; data: BosOverviewResponse }
      >(async () => {
        const data = await store.readState();
        const boss = data.bosses.find((b) => b.id === auth.boss.id)!;
        const bus = data.buses.find((b) => b.id === busId);
        if (!bus) return { ok: false, status: 404, error: 'Unit bus tidak ditemukan.' };
        if (!auth.caller.isAdmin && bus.ownerBossId !== boss.id) {
          return { ok: false, status: 403, error: 'Anda tidak memiliki akses ke armada ini.' };
        }

        const nextSchedules = sanitizeSchedules(body.schedules, bus.schedules);
        bus.schedules = nextSchedules;
        for (const r of data.routes) {
          if (r.busId === bus.id) {
            r.schedules = nextSchedules.map((s) => ({ ...s }));
          }
        }
        appendAudit(
          data,
          auth.caller.email,
          'bos',
          'ATUR_JADWAL_ARMADA',
          `Bos ${boss.name} memperbarui jadwal keberangkatan bus ${bus.name}.`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return { ok: true, data: buildBosOverview(data, boss, env) };
      });

      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);
      return jsonResponse(outcome.data);
    }

    if (method === 'POST' && path === '/api/bos/drivers') {
      const auth = await requireBoss(request, store, env, options);
      if (!auth.ok) return auth.response;

      const body = await parseJsonBody(request);
      const busId = typeof body.busId === 'string' ? body.busId : '';
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
      const licenseNumber = typeof body.licenseNumber === 'string' ? body.licenseNumber.trim() : '';

      if (name.length < 2) {
        return jsonResponse({ error: 'Nama sopir minimal 2 karakter.' }, 400);
      }

      const result = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; data: BosOverviewResponse }
      >(async () => {
        const data = await store.readState();
        const boss = data.bosses.find((b) => b.id === auth.boss.id)!;
        const bus = data.buses.find((b) => b.id === busId);
        if (!bus) return { ok: false, status: 404, error: 'Unit bus tidak ditemukan.' };
        if (!auth.caller.isAdmin && bus.ownerBossId !== boss.id) {
          return {
            ok: false,
            status: 403,
            error: 'Akses ditolak. Anda hanya dapat mengelola sopir untuk armada milik sendiri.',
          };
        }

        const now = new Date().toISOString();
        const driver: DriverMember = {
          id: `drv-${randomHex(3)}`,
          busId: bus.id,
          ownerBossId: boss.id,
          ownerEmail: boss.ownerEmail,
          name,
          phone,
          licenseNumber: licenseNumber || 'SIM-B1',
          active: body.active !== false,
          createdAt: now,
          updatedAt: now,
        };
        data.drivers.push(driver);
        appendAudit(
          data,
          auth.caller.email,
          'bos',
          'TAMBAH_SOPIR',
          `Menambahkan sopir ${driver.name} untuk bus ${bus.name}.`,
        );
        await saveWithSync(store, data);
        return { ok: true, data: buildBosOverview(data, boss, env) };
      });

      if (!result.ok) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse(result.data, 201);
    }

    const driverMatch = /^\/api\/bos\/drivers\/([^/]+)$/.exec(path);
    if (method === 'PUT' && driverMatch) {
      const auth = await requireBoss(request, store, env, options);
      if (!auth.ok) return auth.response;

      const driverId = decodeURIComponent(driverMatch[1]);
      const body = await parseJsonBody(request);
      const result = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; data: BosOverviewResponse }
      >(async () => {
        const data = await store.readState();
        const boss = data.bosses.find((b) => b.id === auth.boss.id)!;
        const driver = data.drivers.find((d) => d.id === driverId);
        if (!driver) return { ok: false, status: 404, error: 'Data sopir tidak ditemukan.' };
        if (!auth.caller.isAdmin && driver.ownerBossId !== boss.id) {
          return { ok: false, status: 403, error: 'Akses ditolak untuk data sopir milik mitra lain.' };
        }
        if (typeof body.name === 'string' && body.name.trim()) driver.name = body.name.trim();
        if (typeof body.phone === 'string') driver.phone = body.phone.trim();
        if (typeof body.licenseNumber === 'string') driver.licenseNumber = body.licenseNumber.trim();
        if (typeof body.active === 'boolean') driver.active = body.active;
        if (typeof body.busId === 'string') {
          const targetBus = data.buses.find((b) => b.id === body.busId);
          if (targetBus && (auth.caller.isAdmin || targetBus.ownerBossId === boss.id)) {
            driver.busId = targetBus.id;
          }
        }
        driver.updatedAt = new Date().toISOString();
        appendAudit(data, auth.caller.email, 'bos', 'UBAH_SOPIR', `Memperbarui data sopir ${driver.name}.`);
        await saveWithSync(store, data);
        return { ok: true, data: buildBosOverview(data, boss, env) };
      });

      if (!result.ok) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse(result.data);
    }

    if (method === 'DELETE' && driverMatch) {
      const auth = await requireBoss(request, store, env, options);
      if (!auth.ok) return auth.response;

      const driverId = decodeURIComponent(driverMatch[1]);
      const result = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; data: BosOverviewResponse }
      >(async () => {
        const data = await store.readState();
        const boss = data.bosses.find((b) => b.id === auth.boss.id)!;
        const idx = data.drivers.findIndex((d) => d.id === driverId);
        if (idx === -1) return { ok: false, status: 404, error: 'Data sopir tidak ditemukan.' };
        const driver = data.drivers[idx];
        if (!auth.caller.isAdmin && driver.ownerBossId !== boss.id) {
          return { ok: false, status: 403, error: 'Akses ditolak untuk data sopir milik mitra lain.' };
        }
        data.drivers.splice(idx, 1);
        appendAudit(data, auth.caller.email, 'bos', 'HAPUS_SOPIR', `Menghapus sopir ${driver.name}.`);
        await saveWithSync(store, data, undefined, [{ collection: 'drivers', id: driver.id }]);
        return { ok: true, data: buildBosOverview(data, boss, env) };
      });

      if (!result.ok) return jsonResponse({ error: result.error }, result.status);
      return jsonResponse(result.data);
    }

    // BUS administration: primary controls operations; secondary sees income only.
    // Never promote a delegated administrator to the existing financial/full-admin role.
    if (path === '/api/admin/access' || path === '/api/admin/access/secondary' || path === '/api/admin/access/conductor' || path === '/api/admin/access/income' || path === '/api/admin/access/income/hide' || path === '/api/admin/access/payment' || path === '/api/admin/access/tokens' || path === '/api/admin/access/purge-preview' || path === '/api/admin/access/purge') {
      const caller = await resolveCaller(request, env, options);
      if (!caller?.emailVerified) return jsonResponse({ error: 'Login Google terverifikasi wajib.' }, 401);
      const primary = caller.isAdmin && caller.emailLower === CENTRAL_ADMIN_EMAIL.toLowerCase();
      const secondaryRecord = primary ? null : await store.getSecondaryAdmin(caller.emailLower);
      const secondary = secondaryRecord?.active === true && Boolean(secondaryRecord.regionSlot);
      if (!primary && !secondary) return jsonResponse({ error: 'Akses admin BUS ditolak.' }, 403);
      const validEmail = (email: string) => email.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
      if (path === '/api/admin/access/payment') {
        if (!secondary) return jsonResponse({ error: 'Hanya Admin Kedua pemilik rekening yang berhak mengubah rekening / QRIS sendiri.' }, 403);
        if (method === 'GET') return jsonResponse({ destination: await store.getSecondaryPayment(caller.emailLower) });
        if (method !== 'PUT') return jsonResponse({ error: 'Metode tidak diizinkan.' }, 405);
        const body = await parseJsonBody(request);
        const field = (key: string) => typeof body[key] === 'string' ? (body[key] as string).trim() : '';
        const destination: SecondaryPaymentDestination = { bankName: field('bankName'), accountNumber: field('accountNumber'), accountHolder: field('accountHolder'), qrPayload: field('qrPayload') };
        const hasBank = Boolean(destination.bankName || destination.accountNumber || destination.accountHolder);
        if ((hasBank && (!destination.bankName || !/^[0-9]{5,30}$/.test(destination.accountNumber) || !destination.accountHolder)) ||
            (!hasBank && !destination.qrPayload) || destination.bankName.length > 80 || destination.accountHolder.length > 100 ||
            (destination.qrPayload && (destination.qrPayload.length > 1000 || !validStaticQris(destination.qrPayload)))) {
          return jsonResponse({ error: 'Lengkapi nama bank, nomor rekening, nama pemilik atau QRIS statis yang sah.' }, 400);
        }
        await store.setSecondaryPayment(caller.emailLower, destination);
        return jsonResponse({ ok: true });
      }
      if (path === '/api/admin/access/income/hide') return jsonResponse({ error: 'Riwayat transaksi dan komisi tidak boleh dihapus.' }, 403);
      if (path === '/api/admin/access/income') {
        if (!secondary) return jsonResponse({ error: 'Halaman ini khusus Admin Kedua.' }, 403);
        const data = await store.readState();
        // Region identity is immutable at checkout. Legacy rows are scoped by their recorded owner email.
        const eligible = data.bookings.filter(b => isBookingPaymentSettled(b) &&
          (b.secondaryPaymentEmail || b.ownerBossEmail || '').trim().toLowerCase() === caller.emailLower &&
          (!b.regionSlot || b.regionSlot === secondaryRecord!.regionSlot));
        if (method === 'GET' && path === '/api/admin/access/income') {
          const rows = eligible.map(b => ({
            id: b.id, code: b.bookingCode, paidAt: b.paymentVerifiedAt || b.createdAt,
            route: b.route, busName:b.busName, busPoName:b.busPoName, busVehicleCode:b.busVehicleCode||b.busCodeNumber, departureTime:b.departureTime, paymentMethod:b.paymentMethod, paymentConductorName:b.paymentConductorName, tokenSeatsConsumed:b.tokenSeatsConsumed, gross: b.totalPrice, commission: b.commissionAmount ?? 0,
            net: b.netBusRevenue ?? b.totalPrice - (b.commissionAmount ?? 0),
          }));
          const totals = rows.reduce((t, b) => ({ gross: t.gross + b.gross, commission: t.commission + b.commission, net: t.net + b.net }), { gross: 0, commission: 0, net: 0 });
          const q=await store.getRegionQuota(caller.emailLower);
          const checkedBookings = data.bookings.filter(b => !b.archived && b.arrivalRequestedAt &&
            (b.secondaryPaymentEmail || b.ownerBossEmail || '').trim().toLowerCase() === caller.emailLower &&
            (!b.regionSlot || b.regionSlot === secondaryRecord!.regionSlot))
            .map(b=>({id:b.id,code:b.bookingCode,passengerName:b.passengerName,route:b.route,seatNumbers:b.seatNumbers,totalPrice:b.totalPrice,date:b.date,departureTime:b.departureTime,paymentStatus:b.paymentStatus,status:b.status}))
            .reverse();
          return jsonResponse({ totals, scope: 'own_region', regionName: secondaryRecord!.regionName, regionSlot: secondaryRecord!.regionSlot, tokens: {remaining:q.remaining,used:q.used,available:availableTokens(q)}, rows: rows.sort((a,b) => b.paidAt.localeCompare(a.paidAt)), checkedBookings });
        }
        return jsonResponse({ error: 'Metode tidak diizinkan.' }, 405);
      }
      if (!primary) return jsonResponse({ error: 'Kendali BUS hanya untuk Admin Utama.' }, 403);
      if (method === 'GET' && path === '/api/admin/access') {
        const data = await store.readState('identity');
        const admins=await Promise.all((await store.listSecondaryAdmins()).map(async a=>{const q=await store.getRegionQuota(a.email);return {...a,tokens:{remaining:q.remaining,used:q.used,available:availableTokens(q)}};}));
        return jsonResponse({ primary, admins,
          buses: data.buses.map(b => ({ id: b.id, name: b.name, codeNumber: b.codeNumber, conductorEmail: b.conductorEmail || '' })) });
      }
      if (method === 'PUT' && path === '/api/admin/access/secondary') {
        if (!primary) return jsonResponse({ error: 'Hanya Admin Utama boleh mengelola Admin Kedua.' }, 403);
        const body = await parseJsonBody(request);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        if (!validEmail(email) || email === CENTRAL_ADMIN_EMAIL.toLowerCase() || typeof body.active !== 'boolean')
          return jsonResponse({ error: 'Email Admin Kedua atau status tidak valid.' }, 400);
        const previous = await store.getSecondaryAdmin(email);
        const regionSlot=Number(body.regionSlot ?? previous?.regionSlot);
        const regionName=typeof body.regionName==='string'?body.regionName.trim():previous?.regionName||'';
        if(!Number.isInteger(regionSlot)||regionSlot<1||regionSlot>50||!regionName||regionName.length>80)return jsonResponse({error:'Pilih slot daerah 1-50 dan nama daerah.'},400);
        await store.setSecondaryAdmin({ email, active: body.active, regionSlot, regionName, updatedBy: caller.email, updatedAt: new Date().toISOString() });
        return jsonResponse({ ok: true });
      }
      if (method === 'PUT' && path === '/api/admin/access/tokens') {
        const body=await parseJsonBody(request);
        const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
        const amount=Number(body.amount), requestId=typeof body.requestId==='string'?body.requestId:'';
        const admin=await store.getSecondaryAdmin(email);
        if(!admin?.regionSlot||!Number.isInteger(amount)||amount<1||amount>100000||!/^[a-zA-Z0-9_-]{8,100}$/.test(requestId))return jsonResponse({error:'Daerah atau jumlah token tidak valid.'},400);
        await store.addRegionTokens(email,amount,requestId,caller.email);
        return jsonResponse({ok:true});
      }
      if (method === 'GET' && path === '/api/admin/access/purge-preview') {
        const email=(url.searchParams.get('email')||'').trim().toLowerCase();
        const admin=await store.getSecondaryAdmin(email);
        if(!admin?.regionSlot)return jsonResponse({error:'Daerah tidak ditemukan.'},404);
        const data=await store.readState();
        const bookings=data.bookings.filter(b=>(b.secondaryPaymentEmail||b.ownerBossEmail||'').trim().toLowerCase()===email&&(!b.regionSlot||b.regionSlot===admin.regionSlot));
        const ids=new Set(bookings.map(b=>b.id));
        const wallet=data.walletTransactions.filter(w=>w.ownerEmail.trim().toLowerCase()===email||(w.referenceId&&ids.has(w.referenceId)));
        return jsonResponse({regionName:admin.regionName,bookings:bookings.length,paid:bookings.filter(isBookingPaymentSettled).length,pending:bookings.filter(b=>b.paymentStatus==='pending').length,ledger:wallet.length,backupCount:data.backups.length,canDelete:true,reason:'Penghapusan membatalkan semua tiket daerah, menghapus riwayat dan mengosongkan saldo/token. Tidak mengubah rekening atau pendaftaran.'});
      }
      if (method === 'PUT' && path === '/api/admin/access/purge') {
        const body=await parseJsonBody(request);
        const email=typeof body.email==='string'?body.email.trim().toLowerCase():'';
        const admin=await store.getSecondaryAdmin(email);
        if(!admin?.regionSlot)return jsonResponse({error:'Daerah tidak ditemukan.'},404);
        if(body.confirmation!==`HAPUS DAERAH ${admin.regionSlot}`||Number(body.regionSlot)!==admin.regionSlot)return jsonResponse({error:'Konfirmasi penghapusan tidak cocok.'},400);
        const result=await store.withLock(()=>store.purgeRegion(email,admin.regionSlot!));
        return jsonResponse({ok:true,...result,regionName:admin.regionName});
      }
      if (method === 'PUT' && path === '/api/admin/access/conductor') {
        const body = await parseJsonBody(request);
        const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
        const busId = typeof body.busId === 'string' ? body.busId : '';
        if (!validEmail(email) || !/^[a-zA-Z0-9_-]{1,120}$/.test(busId))
          return jsonResponse({ error: 'Pilih bus dan masukkan email Google yang sah.' }, 400);
        const state=await store.readState(), target=state.buses.find(b=>b.id===busId);
        if(!target)return jsonResponse({error:'Bus tidak ditemukan.'},404);
        if(state.buses.some(b=>b.id!==busId&&(b.conductorEmail||'').toLowerCase()===email&&(b.ownerBossEmail||'').toLowerCase()!==(target.ownerBossEmail||'').toLowerCase()))return jsonResponse({error:'Kondektur sudah terdaftar pada daerah lain.'},409);
        if (!await store.assignConductor(busId, email, caller.email)) return jsonResponse({ error: 'Bus tidak ditemukan.' }, 404);
        return jsonResponse({ ok: true });
      }
      return jsonResponse({ error: 'Metode tidak diizinkan.' }, 405);
    }

    // 7. ADMIN.M3CAR.ID Endpoints
    if (method === 'GET' && path === '/api/admin/overview') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;
      const data = await store.readState();
      const swept = await sweepExpiredPendingHolds(store, data);
      if (swept) {
        await saveWithSync(store, data, { eventType: 'booking_cancelled' });
      }
      return jsonResponse(buildAdminOverview(data, env));
    }

    // Admin Routes CRUD
    if (method === 'POST' && path === '/api/admin/routes') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const body = await parseJsonBody(request);
      const origin = typeof body.origin === 'string' ? body.origin.trim() : '';
      const destination = typeof body.destination === 'string' ? body.destination.trim() : '';
      const customName = typeof body.name === 'string' ? body.name.trim() : '';
      const rawStops = Array.isArray(body.stops)
        ? body.stops.map((s) => String(s).trim()).filter(Boolean)
        : [];
      const basePrice = Math.max(0, Math.round(Number(body.basePrice) || TICKET_PRICE));
      const directionType = body.directionType === 'return' ? 'return' : 'outbound';
      const createReturnRoute = body.createReturnRoute === true;
      const busId = typeof body.busId === 'string' && body.busId ? body.busId : DEFAULT_BUSES[0].id;
      const tripInfo =
        typeof body.tripInfo === 'string' && body.tripInfo.trim()
          ? body.tripInfo.trim()
          : `Perjalanan eksekutif ${origin} menuju ${destination}.`;

      if (!origin || !destination || origin.toLowerCase() === destination.toLowerCase()) {
        return jsonResponse(
          { error: 'Kota asal dan kota tujuan wajib diisi dan tidak boleh sama.' },
          400,
        );
      }

      const stops = rawStops.length >= 2 ? rawStops : [origin, destination];

      const overview = await store.withLock(async () => {
        const data = await store.readState();
        const baseSlug = slugifyId(`${origin}-${destination}`) || `rute-${Date.now()}`;
        let routeId = baseSlug;
        let suffix = 2;
        while (data.routes.some((r) => r.id === routeId)) {
          routeId = `${baseSlug}-${suffix++}`;
        }

        const routeName = customName || `${origin} → ${destination}`;
        const schedules = sanitizeSchedules(
          body.schedules,
          DEFAULT_SCHEDULES.map((s) => ({ ...s })),
        );

        let returnRouteId: string | undefined;
        if (createReturnRoute) {
          const revSlug = slugifyId(`${destination}-${origin}`) || `${routeId}-pulang`;
          let candidate = revSlug;
          let revSuffix = 2;
          while (data.routes.some((r) => r.id === candidate) || candidate === routeId) {
            candidate = `${revSlug}-${revSuffix++}`;
          }
          returnRouteId = candidate;
        }

        const newRoute: RouteDefinition = {
          id: routeId,
          name: routeName,
          origin,
          destination,
          stops,
          directionType,
          pairedRouteId:
            returnRouteId || (typeof body.pairedRouteId === 'string' ? body.pairedRouteId : undefined),
          active: body.active !== false,
          basePrice,
          segmentPrices: sanitizeSegments(body.segmentPrices),
          busId: data.buses.some((b) => b.id === busId) ? busId : data.buses[0]?.id || 'bus-m3car-01',
          schedules,
          tripInfo,
          ledLabel: `${origin.toUpperCase()}  →  ${destination.toUpperCase()}`,
        };
        data.routes.push(newRoute);

        if (returnRouteId) {
          data.routes.push({
            id: returnRouteId,
            name: `${destination} → ${origin}`,
            origin: destination,
            destination: origin,
            stops: [...stops].reverse(),
            directionType: directionType === 'outbound' ? 'return' : 'outbound',
            pairedRouteId: newRoute.id,
            active: newRoute.active,
            basePrice,
            segmentPrices: [],
            busId: newRoute.busId,
            schedules: schedules.map((s) => ({ ...s })),
            tripInfo: `Perjalanan arah pulang ${destination} menuju ${origin}.`,
            ledLabel: `${destination.toUpperCase()}  →  ${origin.toUpperCase()}`,
          });
        }

        appendAudit(
          data,
          auth.caller.email,
          'rute',
          'TAMBAH_RUTE',
          `Menambahkan rute ${newRoute.name}${returnRouteId ? ' beserta rute arah pulang otomatis' : ''}.`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return buildAdminOverview(data, env);
      });

      return jsonResponse(overview, 201);
    }

    const adminRouteMatch = /^\/api\/admin\/routes\/([^/]+)$/.exec(path);
    if (method === 'PUT' && adminRouteMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const routeId = decodeURIComponent(adminRouteMatch[1]);
      const body = await parseJsonBody(request);
      const outcome = await store.withLock(async () => {
        const data = await store.readState();
        const route = data.routes.find((r) => r.id === routeId);
        if (!route) return null;

        const oldName = route.name;
        if (typeof body.origin === 'string' && body.origin.trim()) route.origin = body.origin.trim();
        if (typeof body.destination === 'string' && body.destination.trim()) {
          route.destination = body.destination.trim();
        }
        if (typeof body.name === 'string' && body.name.trim()) {
          route.name = body.name.trim();
        } else if (typeof body.origin === 'string' || typeof body.destination === 'string') {
          route.name = `${route.origin} → ${route.destination}`;
        }
        if (Array.isArray(body.stops)) {
          const cleanedStops = body.stops.map((s) => String(s).trim()).filter(Boolean);
          if (cleanedStops.length >= 2) {
            route.stops = cleanedStops;
            route.origin = cleanedStops[0];
            route.destination = cleanedStops[cleanedStops.length - 1];
            if (typeof body.name !== 'string' || !body.name.trim()) {
              route.name = `${route.origin} → ${route.destination}`;
            }
          }
        }
        if (body.directionType === 'outbound' || body.directionType === 'return') {
          route.directionType = body.directionType;
        }
        if (typeof body.pairedRouteId === 'string') route.pairedRouteId = body.pairedRouteId || undefined;
        if (typeof body.active === 'boolean') route.active = body.active;
        if (body.basePrice !== undefined && Number.isFinite(Number(body.basePrice))) {
          route.basePrice = Math.max(0, Math.round(Number(body.basePrice)));
        }
        if (body.segmentPrices !== undefined) route.segmentPrices = sanitizeSegments(body.segmentPrices);
        if (typeof body.busId === 'string' && data.buses.some((b) => b.id === body.busId)) {
          route.busId = body.busId;
        }
        if (body.schedules !== undefined) route.schedules = sanitizeSchedules(body.schedules, route.schedules);
        if (typeof body.tripInfo === 'string') route.tripInfo = body.tripInfo.trim();
        route.ledLabel =
          typeof body.ledLabel === 'string' && body.ledLabel.trim()
            ? body.ledLabel.trim()
            : `${route.origin.toUpperCase()}  →  ${route.destination.toUpperCase()}`;

        appendAudit(
          data,
          auth.caller.email,
          'rute',
          'UBAH_RUTE',
          `Memperbarui rute ${oldName} -> ${route.name} (${route.active ? 'Aktif' : 'Nonaktif'}, tarif ${route.basePrice}).`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated', routeId });
        return buildAdminOverview(data, env);
      });

      if (!outcome) return jsonResponse({ error: 'Rute tidak ditemukan.' }, 404);
      return jsonResponse(outcome);
    }

    if (method === 'DELETE' && adminRouteMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const routeId = decodeURIComponent(adminRouteMatch[1]);
      const outcome = await store.withLock(async () => {
        const data = await store.readState();
        if (data.routes.length <= 1) {
          return { ok: false as const, status: 400, error: 'Minimal harus tersisa 1 rute operasional.' };
        }
        const idx = data.routes.findIndex((r) => r.id === routeId);
        if (idx === -1) return { ok: false as const, status: 404, error: 'Rute tidak ditemukan.' };
        const removed = data.routes[idx];
        data.routes.splice(idx, 1);
        for (const r of data.routes) {
          if (r.pairedRouteId === routeId) r.pairedRouteId = undefined;
        }
        appendAudit(
          data,
          auth.caller.email,
          'rute',
          'HAPUS_RUTE',
          `Menghapus rute ${removed.name} (tiket lama tetap tersimpan aman).`,
        );
        await saveWithSync(
          store,
          data,
          { eventType: 'config_updated' },
          [{ collection: 'routes', id: removed.id }],
        );
        return { ok: true as const, data: buildAdminOverview(data, env) };
      });

      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);
      return jsonResponse(outcome.data);
    }

    // Admin Buses CRUD + Per-Bus Wallet Adjustment
    if (method === 'POST' && path === '/api/admin/buses') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const body = await parseJsonBody(request);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const codeNumber = typeof body.codeNumber === 'string' ? body.codeNumber.trim() : '';
      const poName = typeof body.poName === 'string' ? body.poName.trim().slice(0,80) : '';
      const vehicleCode = typeof body.vehicleCode === 'string' ? body.vehicleCode.trim().toUpperCase() : '';
      if (vehicleCode && !/^[A-Z0-9][A-Z0-9 .\/-]{0,31}$/.test(vehicleCode)) return jsonResponse({error:'Kode PO / kendaraan tidak valid.'},400);
      const seatCount = Math.max(8, Math.min(44, Math.round(Number(body.seatCount) || 20)));
      const seatLayout: SeatLayoutType =
        body.seatLayout === '2-1' || body.seatLayout === '1-2' ? body.seatLayout : '2-2';
      const ownerBossId = typeof body.ownerBossId === 'string' && body.ownerBossId ? body.ownerBossId : null;
      const conductorName = typeof body.conductorName === 'string' ? body.conductorName.trim() : 'Kondektur M3CAR';
      const conductorEmail =
        typeof body.conductorEmail === 'string'
          ? body.conductorEmail.trim().toLowerCase()
          : CENTRAL_ADMIN_EMAIL;
      const conductorPhone = typeof body.conductorPhone === 'string' ? body.conductorPhone.trim() : '';

      if (!name || !codeNumber) {
        return jsonResponse({ error: 'Nama bus dan nomor/plat bus wajib diisi.' }, 400);
      }

      const overview = await store.withLock(async () => {
        const data = await store.readState();
        if(vehicleCode && data.buses.some(b=>(b.vehicleCode||'').toUpperCase().replace(/[^A-Z0-9]/g,'')===vehicleCode.replace(/[^A-Z0-9]/g,'')))throw new RegionQuotaError('Kode PO / kendaraan sudah digunakan.');
        const id = `bus-${slugifyId(name)}-${randomHex(2)}`;
        const boss = ownerBossId ? data.bosses.find((b) => b.id === ownerBossId) : undefined;
        const bus: BusUnit = {
          id,
          name,
          codeNumber,
          poName,
          vehicleCode,
          seatCount,
          seatLayout,
          schedules: sanitizeSchedules(
            body.schedules,
            DEFAULT_SCHEDULES.map((s) => ({ ...s })),
          ),
          ownerBossId: boss ? boss.id : null,
          ownerBossEmail: boss?.ownerEmail || CENTRAL_ADMIN_EMAIL,
          conductorName,
          conductorEmail: conductorEmail || CENTRAL_ADMIN_EMAIL,
          conductorPhone,
          walletBalance: Math.max(0, Math.round(Number(body.walletBalance) || 0)),
          active: body.active !== false,
        };
        if (data.buses.some(b=>(b.conductorEmail||'').toLowerCase()===(bus.conductorEmail||'').toLowerCase()&&(b.ownerBossEmail||'').toLowerCase()!==(bus.ownerBossEmail||'').toLowerCase()) && bus.conductorEmail!==CENTRAL_ADMIN_EMAIL) throw new RegionQuotaError('Kondektur sudah terdaftar pada daerah lain.');
        data.buses.push(bus);
        appendAudit(
          data,
          auth.caller.email,
          'bus',
          'TAMBAH_BUS',
          `Menambahkan armada ${bus.name} (${bus.codeNumber}, ${bus.seatCount} kursi ${bus.seatLayout}, kondektur ${bus.conductorEmail}).`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return buildAdminOverview(data, env);
      });
      return jsonResponse(overview, 201);
    }

    const busWalletAdjustMatch = /^\/api\/admin\/buses\/([^/]+)\/wallet-adjust$/.exec(path);
    if (method === 'POST' && busWalletAdjustMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const busId = decodeURIComponent(busWalletAdjustMatch[1]);
      const body = await parseJsonBody(request);
      const direction = body.direction === 'debit' ? 'debit' : 'credit';
      const amount = Math.round(Number(body.amount) || 0);
      const description =
        typeof body.description === 'string' ? body.description.trim().slice(0, 200) : '';

      if (amount <= 0 || amount > 500_000_000) {
        return jsonResponse({ error: 'Nominal penyesuaian saldo wajib lebih dari Rp0.' }, 400);
      }
      if (description.length < 3) {
        return jsonResponse({ error: 'Catatan alasan penyesuaian minimal 3 karakter.' }, 400);
      }

      const outcome = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; data: AdminOverviewResponse }
      >(async () => {
        const data = await store.readState();
        const bus = data.buses.find((b) => b.id === busId);
        if (!bus) return { ok: false, status: 404, error: 'Unit bus tidak ditemukan.' };
        const beforeBal = Math.max(0, Math.round(bus.walletBalance ?? 0));
        if (direction === 'debit' && beforeBal < amount) {
          return {
            ok: false,
            status: 400,
            error: `Saldo bus ${bus.name} (${beforeBal.toLocaleString('id-ID')}) tidak cukup untuk dikurangi Rp${amount.toLocaleString('id-ID')}.`,
          };
        }
        const delta = direction === 'debit' ? -amount : amount;
        const boss = findBossForBus(data, bus);
        adjustBusAndBossBalance(data, bus, boss, delta);
        const afterBal = Math.max(0, Math.round(bus.walletBalance));

        appendWalletTx(data, {
          id: `WTX-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`,
          busId: bus.id,
          busName: bus.name,
          bossId: boss?.id ?? '',
          ownerEmail: boss?.ownerEmail ?? bus.ownerBossEmail ?? CENTRAL_ADMIN_EMAIL,
          type: 'manual_adjustment',
          direction,
          amount,
          balanceBefore: beforeBal,
          balanceAfter: afterBal,
          description,
          actor: auth.caller.email,
          createdAt: new Date().toISOString(),
        });

        appendAudit(
          data,
          auth.caller.email,
          'bus',
          direction === 'credit' ? 'TAMBAH_SALDO_BUS_ADMIN' : 'POTONG_SALDO_BUS_ADMIN',
          `Admin ${direction === 'credit' ? 'menambah' : 'memotong'} saldo ${bus.name} sebesar Rp${amount.toLocaleString('id-ID')} (${description}).`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return { ok: true, data: buildAdminOverview(data, env) };
      });

      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);
      return jsonResponse(outcome.data);
    }

    const adminBusMatch = /^\/api\/admin\/buses\/([^/]+)$/.exec(path);
    if (method === 'PUT' && adminBusMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const busId = decodeURIComponent(adminBusMatch[1]);
      const body = await parseJsonBody(request);
      const outcome = await store.withLock(async () => {
        const data = await store.readState();
        const bus = data.buses.find((b) => b.id === busId);
        if (!bus) return null;

        if (typeof body.poName === 'string') bus.poName=body.poName.trim().slice(0,80);
        if (typeof body.vehicleCode === 'string') {
          const code=body.vehicleCode.trim().toUpperCase();
          if(code && !/^[A-Z0-9][A-Z0-9 .\/-]{0,31}$/.test(code))throw new RegionQuotaError('Kode PO / kendaraan tidak valid.');
          if(code && data.buses.some(b=>b.id!==bus.id&&(b.vehicleCode||'').toUpperCase().replace(/[^A-Z0-9]/g,'')===code.replace(/[^A-Z0-9]/g,'')))throw new RegionQuotaError('Kode PO / kendaraan sudah digunakan.');
          bus.vehicleCode=code;
        }
        if (typeof body.name === 'string' && body.name.trim()) bus.name = body.name.trim();
        if (typeof body.codeNumber === 'string' && body.codeNumber.trim()) {
          bus.codeNumber = body.codeNumber.trim();
        }
        if (body.seatCount !== undefined && Number.isFinite(Number(body.seatCount))) {
          bus.seatCount = Math.max(8, Math.min(44, Math.round(Number(body.seatCount))));
        }
        if (body.seatLayout === '2-2' || body.seatLayout === '2-1' || body.seatLayout === '1-2') {
          bus.seatLayout = body.seatLayout;
        }
        if (body.schedules !== undefined) {
          const nextSchedules=sanitizeSchedules(body.schedules,bus.schedules);
          if(JSON.stringify(nextSchedules)!==JSON.stringify(bus.schedules)){
            bus.schedules=nextSchedules;
            for(const route of data.routes.filter(r=>r.busId===bus.id))route.schedules=nextSchedules.map(s=>({...s}));
          }
        }
        if (body.ownerBossId !== undefined) {
          const boss =
            typeof body.ownerBossId === 'string'
              ? data.bosses.find((b) => b.id === body.ownerBossId)
              : undefined;
          bus.ownerBossId = boss ? boss.id : null;
          bus.ownerBossEmail = boss?.ownerEmail || CENTRAL_ADMIN_EMAIL;
        }
        if (typeof body.conductorName === 'string') bus.conductorName = body.conductorName.trim();
        if (typeof body.conductorEmail === 'string' && body.conductorEmail.trim()) {
          bus.conductorEmail = body.conductorEmail.trim().toLowerCase();
        }
        if (typeof body.conductorPhone === 'string') bus.conductorPhone = body.conductorPhone.trim();
        if (typeof body.active === 'boolean') bus.active = body.active;
        if (data.buses.some(b=>b.id!==bus.id&&(b.conductorEmail||'').toLowerCase()===(bus.conductorEmail||'').toLowerCase()&&(b.ownerBossEmail||'').toLowerCase()!==(bus.ownerBossEmail||'').toLowerCase()) && bus.conductorEmail!==CENTRAL_ADMIN_EMAIL) throw new RegionQuotaError('Kondektur sudah terdaftar pada daerah lain.');

        appendAudit(
          data,
          auth.caller.email,
          'bus',
          'UBAH_BUS',
          `Memperbarui unit ${bus.name} (${bus.codeNumber}, ${bus.seatCount} kursi, susunan ${bus.seatLayout}).`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return buildAdminOverview(data, env);
      });

      if (!outcome) return jsonResponse({ error: 'Unit bus tidak ditemukan.' }, 404);
      return jsonResponse(outcome);
    }

    if (method === 'DELETE' && adminBusMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const busId = decodeURIComponent(adminBusMatch[1]);
      const outcome = await store.withLock(async () => {
        const data = await store.readState();
        if (data.buses.length <= 1) {
          return { ok: false as const, status: 400, error: 'Minimal harus tersisa 1 unit bus.' };
        }
        const idx = data.buses.findIndex((b) => b.id === busId);
        if (idx === -1) return { ok: false as const, status: 404, error: 'Unit bus tidak ditemukan.' };
        const removed = data.buses[idx];
        data.buses.splice(idx, 1);
        const fallbackBusId = data.buses[0].id;
        for (const r of data.routes) {
          if (r.busId === busId) r.busId = fallbackBusId;
        }
        appendAudit(
          data,
          auth.caller.email,
          'bus',
          'HAPUS_BUS',
          `Menghapus unit bus ${removed.name} (${removed.codeNumber}).`,
        );
        await saveWithSync(
          store,
          data,
          { eventType: 'config_updated' },
          [{ collection: 'buses', id: removed.id }],
        );
        return { ok: true as const, data: buildAdminOverview(data, env) };
      });

      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);
      return jsonResponse(outcome.data);
    }

    // Admin Pricing
    if (method === 'PUT' && path === '/api/admin/pricing') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;
      const body = await parseJsonBody(request);
      const overview = await store.withLock(async () => {
        const data = await store.readState();
        if (body.m3carCommissionType === 'percent' || body.m3carCommissionType === 'fixed') {
          data.pricing.m3carCommissionType = body.m3carCommissionType;
        }
        if (
          body.m3carCommissionValue !== undefined &&
          Number.isFinite(Number(body.m3carCommissionValue))
        ) {
          const val = Math.max(0, Number(body.m3carCommissionValue));
          data.pricing.m3carCommissionValue =
            data.pricing.m3carCommissionType === 'percent' ? Math.min(100, val) : Math.round(val);
        }
        if (typeof body.extraFeeName === 'string') {
          data.pricing.extraFeeName = body.extraFeeName.trim().slice(0, 50) || 'Biaya Layanan';
        }
        if (body.extraFeeAmount !== undefined && Number.isFinite(Number(body.extraFeeAmount))) {
          data.pricing.extraFeeAmount = Math.max(0, Math.round(Number(body.extraFeeAmount)));
        }
        appendAudit(
          data,
          auth.caller.email,
          'harga',
          'UBAH_HARGA_KOMISI',
          `Mengatur komisi M3CAR (${data.pricing.m3carCommissionValue}${data.pricing.m3carCommissionType === 'percent' ? '%' : ' Rp'}) dan biaya tambahan ${data.pricing.extraFeeName} Rp${data.pricing.extraFeeAmount}.`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return buildAdminOverview(data, env);
      });
      return jsonResponse(overview);
    }

    // Admin Bosses CRUD & Top-up Verification
    if (method === 'POST' && path === '/api/admin/bosses') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const body = await parseJsonBody(request);
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      const ownerEmail =
        typeof body.ownerEmail === 'string' && body.ownerEmail.trim()
          ? body.ownerEmail.trim().toLowerCase()
          : '';
      const contact = typeof body.contact === 'string' ? body.contact.trim() : '';
      const companyLabel =
        typeof body.companyLabel === 'string' && body.companyLabel.trim()
          ? body.companyLabel.trim()
          : 'Mitra Armada M3CAR';

      if (name.length < 2) return jsonResponse({ error: 'Nama bos bus wajib diisi.' }, 400);
      if (!ownerEmail || !ownerEmail.includes('@')) {
        return jsonResponse(
          { error: 'Email Google Bos Bus wajib diisi dengan format valid.' },
          400,
        );
      }

      const perms = (
        body.permissions && typeof body.permissions === 'object' ? body.permissions : {}
      ) as Record<string, unknown>;

      const overview = await store.withLock(async () => {
        const data = await store.readState();
        const boss: BossAccount = {
          id: `boss-${randomHex(3)}`,
          name,
          ownerEmail,
          contact,
          companyLabel,
          walletBalance: Math.max(0, Math.round(Number(body.walletBalance) || 0)),
          active: body.active !== false,
          permissions: {
            canViewManifest: perms.canViewManifest !== false,
            canManageBusSchedule: Boolean(perms.canManageBusSchedule),
            canAdjustPromo: Boolean(perms.canAdjustPromo),
            canExportFinance: perms.canExportFinance !== false,
          },
          createdAt: new Date().toISOString(),
        };
        data.bosses.push(boss);
        appendAudit(
          data,
          auth.caller.email,
          'bos',
          'TAMBAH_BOS',
          `Menambahkan akun bos bus: ${boss.name} (${boss.ownerEmail}).`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return buildAdminOverview(data, env);
      });
      return jsonResponse(overview, 201);
    }

    const adminBossMatch = /^\/api\/admin\/bosses\/([^/]+)$/.exec(path);
    if (method === 'PUT' && adminBossMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const bossId = decodeURIComponent(adminBossMatch[1]);
      const body = await parseJsonBody(request);
      const outcome = await store.withLock(async () => {
        const data = await store.readState();
        const boss = data.bosses.find((b) => b.id === bossId);
        if (!boss) return null;

        if (typeof body.name === 'string' && body.name.trim()) boss.name = body.name.trim();
        if (typeof body.ownerEmail === 'string' && body.ownerEmail.trim().includes('@')) {
          boss.ownerEmail = body.ownerEmail.trim().toLowerCase();
          for (const bus of data.buses) {
            if (bus.ownerBossId === boss.id) bus.ownerBossEmail = boss.ownerEmail;
          }
        }
        if (typeof body.contact === 'string') boss.contact = body.contact.trim();
        if (typeof body.companyLabel === 'string' && body.companyLabel.trim()) {
          boss.companyLabel = body.companyLabel.trim();
        }
        if (body.walletBalance !== undefined && Number.isFinite(Number(body.walletBalance))) {
          boss.walletBalance = Math.max(0, Math.round(Number(body.walletBalance)));
        }
        if (typeof body.active === 'boolean') boss.active = body.active;
        if (body.permissions && typeof body.permissions === 'object') {
          const p = body.permissions as Record<string, unknown>;
          boss.permissions = {
            canViewManifest:
              typeof p.canViewManifest === 'boolean'
                ? p.canViewManifest
                : boss.permissions.canViewManifest,
            canManageBusSchedule:
              typeof p.canManageBusSchedule === 'boolean'
                ? p.canManageBusSchedule
                : boss.permissions.canManageBusSchedule,
            canAdjustPromo:
              typeof p.canAdjustPromo === 'boolean'
                ? p.canAdjustPromo
                : boss.permissions.canAdjustPromo,
            canExportFinance:
              typeof p.canExportFinance === 'boolean'
                ? p.canExportFinance
                : boss.permissions.canExportFinance,
          };
        }
        appendAudit(
          data,
          auth.caller.email,
          'bos',
          'UBAH_BOS',
          `Memperbarui akun bos ${boss.name} (${boss.active ? 'Aktif' : 'Nonaktif'}).`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return buildAdminOverview(data, env);
      });

      if (!outcome) return jsonResponse({ error: 'Akun bos tidak ditemukan.' }, 404);
      return jsonResponse(outcome);
    }

    if (method === 'DELETE' && adminBossMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const bossId = decodeURIComponent(adminBossMatch[1]);
      const outcome = await store.withLock(async () => {
        const data = await store.readState();
        const idx = data.bosses.findIndex((b) => b.id === bossId);
        if (idx === -1) return null;
        const removed = data.bosses[idx];
        data.bosses.splice(idx, 1);
        for (const bus of data.buses) {
          if (bus.ownerBossId === bossId) bus.ownerBossId = null;
        }
        appendAudit(data, auth.caller.email, 'bos', 'HAPUS_BOS', `Menghapus akun bos ${removed.name}.`);
        await saveWithSync(
          store,
          data,
          { eventType: 'config_updated' },
          [{ collection: 'bosses', id: removed.id }],
        );
        return buildAdminOverview(data, env);
      });

      if (!outcome) return jsonResponse({ error: 'Akun bos tidak ditemukan.' }, 404);
      return jsonResponse(outcome);
    }

    const adminVerifyTopupMatch = /^\/api\/admin\/topups\/([^/]+)\/verify$/.exec(path);
    if (method === 'POST' && adminVerifyTopupMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const topupId = decodeURIComponent(adminVerifyTopupMatch[1]).trim().toUpperCase();
      const body = await parseJsonBody(request);
      const decision =
        body.decision === 'paid'
          ? 'paid'
          : body.decision === 'cancelled'
            ? 'cancelled'
            : 'failed';
      const note =
        typeof body.note === 'string' && body.note.trim()
          ? body.note.trim().slice(0, 240)
          : typeof body.reason === 'string'
            ? body.reason.trim().slice(0, 240)
            : '';

      const outcome = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; data: AdminOverviewResponse }
      >(async () => {
        const data = await store.readState();
        const topup = data.bossTopups.find((t) => t.id.toUpperCase() === topupId);
        if (!topup) return { ok: false, status: 404, error: 'Permintaan top-up tidak ditemukan.' };

        if (decision === 'paid') {
          if (topup.walletCredited) return {ok:true,data:buildAdminOverview(data,env)};
          if (topup.status !== 'pending') return {ok:false,status:409,error:'Hanya top-up PENDING yang dapat disahkan.'};
          if (!topup.proofSubmittedAt || !topup.proofHash || !topup.proofDataUrl || !topup.payerReference) return {ok:false,status:409,error:'BOS wajib mengirim bukti pembayaran sebelum Admin Pusat menyetujui saldo.'};
          settleTopupAsPaid(data, topup, auth.caller.email);
          appendAudit(
            data,
            auth.caller.email,
            'bos',
            'VERIFIKASI_TOPUP_PAID',
            `Admin menyetujui top-up ${topup.id} sebesar Rp${topup.amount.toLocaleString('id-ID')} (${topup.busName || topup.ownerEmail}).${note ? ` Catatan: ${note}` : ''}`,
          );
        } else {
          if (topup.walletCredited) {
            return {
              ok: false,
              status: 409,
              error: 'Top-up yang sudah dikreditkan ke dompet tidak dapat ditolak.',
            };
          }
          topup.status = decision;
          topup.failureReason = note || `Ditolak oleh Administrator (${decision.toUpperCase()}).`;
          topup.verifiedAt = new Date().toISOString();
          topup.verifiedBy = auth.caller.email;
          appendAudit(
            data,
            auth.caller.email,
            'bos',
            'TOLAK_TOPUP_SALDO',
            `Admin menolak top-up ${topup.id} (${decision.toUpperCase()}).${note ? ` Alasan: ${note}` : ''}`,
          );
        }

        await saveWithSync(store, data, { eventType: 'config_updated' });
        return { ok: true, data: buildAdminOverview(data, env) };
      });

      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);
      return jsonResponse(outcome.data);
    }

    // Central BOS top-up bank profile: reuse the existing server-only payment
    // profile storage, keyed exclusively to the central administrator.
    // Never expose the account through the passenger/public configuration.
    if (path === '/api/admin/topup-bank' || path === '/api/bos/topup-bank') {
      const adminPath = path === '/api/admin/topup-bank';
      if (adminPath) {
        const auth = await requireAdmin(request,env,options);
        if (!auth.ok) return auth.response;
      } else {
        const auth = await requireBoss(request,store,env,options);
        if (!auth.ok) return auth.response;
      }
      const owner = CENTRAL_ADMIN_EMAIL.toLowerCase();
      if (method === 'GET') {
        const profile = await store.getSecondaryPayment(owner);
        const bank = profile?.bankName && profile.accountNumber && profile.accountHolder
          ? {bankName:profile.bankName,accountNumber:profile.accountNumber,accountHolder:profile.accountHolder} : null;
        return jsonResponse({bank});
      }
      if (!adminPath || method !== 'PUT') return jsonResponse({error:'Hanya Admin Pusat dapat mengubah rekening top-up.'},405);
      const body = await parseJsonBody(request);
      const field = (key:string) => typeof body[key] === 'string' ? (body[key] as string).trim() : '';
      const bankName=field('bankName'), accountNumber=field('accountNumber'), accountHolder=field('accountHolder');
      const clearing=body.clear===true;
      if (!clearing && (!bankName || bankName.length>80 || !/^[0-9]{5,30}$/.test(accountNumber) || !accountHolder || accountHolder.length>100))
        return jsonResponse({error:'Isi nama bank, nomor rekening 5-30 digit, dan nama pemilik rekening.'},400);
      const bank = clearing ? null : {bankName,accountNumber,accountHolder};
      await store.setSecondaryPayment(owner,{...(bank??{bankName:'',accountNumber:'',accountHolder:''}),qrPayload:''});
      // The existing BOS polling also observes changes if sync delivery is delayed.
      return jsonResponse({bank});
    }

    // Admin Payment QR
    if (method === 'GET' && path === '/api/admin/payment-qr') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;
      const data = await store.readState();
      return jsonResponse({
        activePaymentQr: getActivePaymentQr(data),
        paymentQrHistory: data.paymentQrHistory,
      });
    }

    if (method === 'POST' && path === '/api/admin/payment-qr') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const body = await parseJsonBody(request);
      const label = typeof body.label === 'string' ? body.label.trim() : '';
      const qrPayload = typeof body.qrPayload === 'string' ? body.qrPayload.trim() : '';
      const sourceType =
        body.sourceType === 'camera' || body.sourceType === 'upload' ? body.sourceType : 'manual';
      const verified = body.verified === true;
      const activateImmediately = body.activateImmediately === true && verified;

      if (label.length < 2 || qrPayload.length > 1000 || !validStaticQris(qrPayload)) {
        return jsonResponse({ error: 'Masukkan label dan QRIS statis resmi yang valid (tanpa nominal tetap). QR tiket bukan QRIS pembayaran.' }, 400);
      }

      const overview = await store.withLock(async () => {
        const data = await store.readState();
        const now = new Date().toISOString();
        if (activateImmediately) {
          for (const existing of data.paymentQrHistory) {
            if (existing.active) {
              existing.active = false;
              existing.deactivatedAt = now;
            }
          }
        }
        const newQr: PaymentQrConfig = {
          id: `QR-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`,
          label: label.slice(0, 80),
          qrPayload: qrPayload.slice(0, 1000),
          sourceType,
          active: activateImmediately,
          verified,
          createdAt: now,
          createdBy: auth.caller.email,
          activatedAt: activateImmediately ? now : undefined,
        };
        data.paymentQrHistory.unshift(newQr);
        appendAudit(
          data,
          auth.caller.email,
          'qr',
          activateImmediately ? 'GANTI_AKTIFKAN_QR_BAYAR' : 'SIMPAN_DRAFT_QR_BAYAR',
          `Menambahkan QR pembayaran "${newQr.label}" (${sourceType})${activateImmediately ? ' dan mengaktifkannya untuk transaksi baru.' : '.'}`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return buildAdminOverview(data, env);
      });
      return jsonResponse(overview, 201);
    }

    const adminQrMatch = /^\/api\/admin\/payment-qr\/([^/]+)$/.exec(path);
    if (method === 'PUT' && adminQrMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const qrId = decodeURIComponent(adminQrMatch[1]);
      const body = await parseJsonBody(request);
      const outcome = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; data: AdminOverviewResponse }
      >(async () => {
        const data = await store.readState();
        const qr = data.paymentQrHistory.find((q) => q.id === qrId);
        if (!qr) return { ok: false, status: 404, error: 'QR pembayaran tidak ditemukan.' };
        const now = new Date().toISOString();
        if (typeof body.verified === 'boolean') qr.verified = body.verified;
        if (typeof body.label === 'string' && body.label.trim()) {
          qr.label = body.label.trim().slice(0, 80);
        }
        if (typeof body.active === 'boolean') {
          if (body.active && (!qr.verified || qr.id === 'qr-m3car-default' || !validStaticQris(qr.qrPayload))) {
            return {
              ok: false,
              status: 400,
              error: 'QR harus diuji/diverifikasi terlebih dahulu sebelum diaktifkan.',
            };
          }
          if (body.active) {
            for (const other of data.paymentQrHistory) {
              if (other.id !== qr.id && other.active) {
                other.active = false;
                other.deactivatedAt = now;
              }
            }
            qr.active = true;
            qr.activatedAt = now;
          } else {
            qr.active = false;
            qr.deactivatedAt = now;
          }
        }
        appendAudit(
          data,
          auth.caller.email,
          'qr',
          qr.active ? 'AKTIFKAN_QR_BAYAR' : 'NONAKTIFKAN_QR_BAYAR',
          `Memperbarui QR pembayaran "${qr.label}" (Terverifikasi: ${qr.verified ? 'Ya' : 'Belum'}, Aktif: ${qr.active ? 'Ya' : 'Tidak'}).`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return { ok: true, data: buildAdminOverview(data, env) };
      });
      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);
      return jsonResponse(outcome.data);
    }

    // Admin Transactions & Recovery
    if (method === 'GET' && path === '/api/admin/transactions') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;
      const data = await store.readState();
      const q = (url.searchParams.get('q') || '').trim().toLowerCase();
      const busId = (url.searchParams.get('busId') || '').trim();
      const dateFrom = (url.searchParams.get('dateFrom') || '').trim();
      const dateTo = (url.searchParams.get('dateTo') || '').trim();
      const onlyArchived = url.searchParams.get('archived') === 'true';

      const list = data.bookings
        .filter((b) => {
          if (onlyArchived && !b.archived) return false;
          if (busId && b.busId !== busId) return false;
          if (dateFrom && b.date < dateFrom) return false;
          if (dateTo && b.date > dateTo) return false;
          if (q) {
            const haystack = [
              b.id,
              b.txId,
              b.bookingCode || '',
              b.qrToken || '',
              b.passengerName,
              b.whatsapp,
              b.busName || '',
              b.busCodeNumber || '',
              b.route,
              b.date,
              b.paymentStatus,
            ]
              .join(' ')
              .toLowerCase();
            if (!haystack.includes(q)) return false;
          }
          return true;
        })
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
      return jsonResponse({ transactions: list });
    }

    const verifyPaymentMatch = /^\/api\/admin\/transactions\/([^/]+)\/verify-payment$/.exec(path);
    if (method === 'POST' && verifyPaymentMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const targetId = decodeURIComponent(verifyPaymentMatch[1]).trim().toUpperCase();
      const body = await parseJsonBody(request);
      const decision =
        body.decision === 'paid'
          ? 'paid'
          : body.decision === 'cancelled'
            ? 'cancelled'
            : 'failed';
      const note =
        typeof body.note === 'string' && body.note.trim()
          ? body.note.trim().slice(0, 240)
          : typeof body.reason === 'string'
            ? body.reason.trim().slice(0, 240)
            : '';

      const outcome = await store.withLock<
        { ok: false; status: number; error: string } | { ok: true; overview: AdminOverviewResponse }
      >(async () => {
        const data = await store.readState();
        const target = data.bookings.find(
          (b) =>
            b.id.toUpperCase() === targetId ||
            b.txId.toUpperCase() === targetId ||
            (b.bookingCode && b.bookingCode.toUpperCase() === targetId),
        );
        if (!target) {
          return { ok: false, status: 404, error: 'Transaksi / pesanan tidak ditemukan.' };
        }

        if (target.commissionDebit && target.walletCredited && decision !== 'paid') return {ok:false,status:409,error:'Booking lunas tidak dapat ditandai hangus atau batal.'};
        if (decision === 'paid') {
          if(target.doorPayment && !isBookingPaymentSettled(target))return {ok:false,status:409,error:'Booking pintu bus harus disahkan kenek melalui metode CASH/TRANSFER.'};
          const code = await settleOrderAsPaid(data, target, auth.caller.email);
          await store.markSeatLocksPaid({
            routeId: target.routeId,
            date: target.date,
            departureTime: target.departureTime,
            seatNumbers: target.seatNumbers,
            orderId: target.id,
          });
          appendAudit(
            data,
            auth.caller.email,
            'transaksi',
            'VERIFIKASI_PEMBAYARAN_PAID',
            `Admin memverifikasi pembayaran ${target.id} (${target.txId}) menjadi PAID -> Kode Booking unik ${code} diterbitkan.${note ? ` Catatan: ${note}` : ''}`,
          );
        } else {
          markOrderUnpaidInvalid(
            target,
            decision,
            note ||
              (decision === 'cancelled'
                ? 'Pesanan dibatalkan oleh Administrator.'
                : 'Bukti / pembayaran ditolak (FAILED) oleh Administrator.'),
            auth.caller.email,
          );
          await store.releaseSeatLocks({
            routeId: target.routeId,
            date: target.date,
            departureTime: target.departureTime,
            seatNumbers: target.seatNumbers,
            orderId: target.id,
          });
          appendAudit(
            data,
            auth.caller.email,
            'transaksi',
            'TOLAK_PEMBAYARAN',
            `Admin menandai ${target.id} sebagai ${decision.toUpperCase()} (kursi dilepas, kode booking tidak terbit).${note ? ` Alasan: ${note}` : ''}`,
          );
        }

        await saveWithSync(store, data, {
          eventType: decision === 'paid' ? 'payment_updated' : 'booking_cancelled',
          routeId: target.routeId,
          date: target.date,
          departureTime: target.departureTime,
        });
        return { ok: true, overview: buildAdminOverview(data, env) };
      });

      if (!outcome.ok) return jsonResponse({ error: outcome.error }, outcome.status);
      return jsonResponse(outcome.overview);
    }

    const archiveTxMatch = /^\/api\/admin\/transactions\/([^/]+)\/archive$/.exec(path);
    if (method === 'POST' && archiveTxMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;
      const id = decodeURIComponent(archiveTxMatch[1]);
      const body = await parseJsonBody(request);
      const reason =
        typeof body.reason === 'string' ? body.reason.trim() : 'Disembunyikan sementara oleh admin';

      const outcome = await store.withLock(async () => {
        const data = await store.readState();
        const target = data.bookings.find((b) => b.id === id || b.txId === id);
        if (!target) return null;

        target.recoveryHistory = target.recoveryHistory || [];
        target.recoveryHistory.push({
          id: `REC-${randomHex(3).toUpperCase()}`,
          recoveredAt: new Date().toISOString(),
          actor: auth.caller.email,
          actionType: 'restore',
          reason,
          changesSummary: 'Transaksi disembunyikan sementara dari tampilan aktif (bukti asli tetap utuh).',
          previousSnapshot: {
            passengerName: target.passengerName,
            whatsapp: target.whatsapp,
            totalPrice: target.totalPrice,
            commissionAmount: target.commissionAmount ?? 0,
            netBusRevenue: target.netBusRevenue ?? target.totalPrice,
            status: target.status,
            paymentStatus: target.paymentStatus,
            archived: Boolean(target.archived),
          },
        });
        target.archived = true;
        await store.releaseSeatLocks({
          routeId: target.routeId,
          date: target.date,
          departureTime: target.departureTime,
          seatNumbers: target.seatNumbers,
          orderId: target.id,
        });
        appendAudit(
          data,
          auth.caller.email,
          'transaksi',
          'ARSIP_TRANSAKSI',
          `Menyembunyikan sementara transaksi ${target.txId} (${target.id}) dengan alasan: ${reason}.`,
        );
        await saveWithSync(store, data, { eventType: 'booking_cancelled', routeId: target.routeId });
        return buildAdminOverview(data, env);
      });

      if (!outcome) return jsonResponse({ error: 'Transaksi tidak ditemukan.' }, 404);
      return jsonResponse(outcome);
    }

    const recoverTxMatch = /^\/api\/admin\/transactions\/([^/]+)\/recover$/.exec(path);
    if (method === 'POST' && recoverTxMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;
      const id = decodeURIComponent(recoverTxMatch[1]);
      const body = await parseJsonBody(request);
      const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
      const actionType = body.actionType === 'correct' ? 'correct' : 'restore';
      if (reason.length < 5) {
        return jsonResponse(
          { error: 'Catatan alasan koreksi/pemulihan wajib diisi (minimal 5 karakter).' },
          400,
        );
      }

      const outcome = await store.withLock(async () => {
        const data = await store.readState();
        const target = data.bookings.find((b) => b.id === id || b.txId === id);
        if (!target) return null;
        // Commission already reserved: do not let manual recovery change the
        // immutable charge or resurrect a cancelled reservation outside checkout.
        if (target.commissionDebit) {
          if (body.totalPrice !== undefined && Number(body.totalPrice) !== target.totalPrice ||
              body.commissionAmount !== undefined && Number(body.commissionAmount) !== target.commissionAmount ||
              body.paymentStatus !== undefined && body.paymentStatus !== target.paymentStatus) {
            throw new RegionQuotaError('Nominal dan status booking dengan komisi tercatat tidak boleh diubah lewat pemulihan. Gunakan pembatalan atau konfirmasi kondektur.');
          }
        }

        const prevSnap: RecoveryAuditEntry['previousSnapshot'] = {
          passengerName: target.passengerName,
          whatsapp: target.whatsapp,
          totalPrice: target.totalPrice,
          commissionAmount: target.commissionAmount ?? 0,
          netBusRevenue: target.netBusRevenue ?? target.totalPrice,
          status: target.status,
          paymentStatus: target.paymentStatus,
          archived: Boolean(target.archived),
        };

        const changes: string[] = [];
        if (target.archived) {
          target.archived = false;
          changes.push('dipulihkan ke tampilan aktif');
        }
        if (typeof body.passengerName === 'string' && body.passengerName.trim().length >= 2) {
          const nextName = body.passengerName.trim().slice(0, 80);
          if (nextName !== target.passengerName) {
            changes.push(`nama ${target.passengerName} -> ${nextName}`);
            target.passengerName = nextName;
          }
        }
        if (typeof body.whatsapp === 'string' && body.whatsapp.trim().length >= 8) {
          const nextWa = normalizeWhatsapp(body.whatsapp.trim()) || body.whatsapp.trim();
          if (nextWa !== target.whatsapp) {
            changes.push(`WA ${target.whatsapp} -> ${nextWa}`);
            target.whatsapp = nextWa;
          }
        }
        if (body.totalPrice !== undefined && Number.isFinite(Number(body.totalPrice))) {
          const nextTotal = Math.max(0, Math.round(Number(body.totalPrice)));
          if (nextTotal !== target.totalPrice) {
            changes.push(`nominal ${target.totalPrice} -> ${nextTotal}`);
            target.totalPrice = nextTotal;
            target.netBusRevenue = Math.max(0, nextTotal - (target.commissionAmount ?? 0));
          }
        }
        if (body.commissionAmount !== undefined && Number.isFinite(Number(body.commissionAmount))) {
          const nextComm = Math.max(0, Math.round(Number(body.commissionAmount)));
          target.commissionAmount = nextComm;
          target.netBusRevenue = Math.max(0, target.totalPrice - nextComm);
        }
        if (body.status === 'booked' || body.status === 'checked_in') {
          target.status = body.status;
        }

        const nextPaymentStatus =
          body.paymentStatus === 'paid' ||
          body.paymentStatus === 'pending' ||
          body.paymentStatus === 'failed' ||
          body.paymentStatus === 'cancelled'
            ? body.paymentStatus
            : (target.commissionDebit ? target.paymentStatus : 'recovered');
        if (target.commissionDebit) {
          // Identity corrections must not reissue the ticket or release its existing seat lock.
          if (nextPaymentStatus !== target.paymentStatus) throw new RegionQuotaError('Status booking tidak dapat diubah lewat pemulihan.');
        } else if (nextPaymentStatus === 'paid' || nextPaymentStatus === 'recovered') {
          await settleOrderAsPaid(data, target, auth.caller.email, {
            keepRecoveredStatus: nextPaymentStatus === 'recovered',
          });
          await store.markSeatLocksPaid({
            routeId: target.routeId,
            date: target.date,
            departureTime: target.departureTime,
            seatNumbers: target.seatNumbers,
            orderId: target.id,
          });
        } else {
          target.paymentStatus = nextPaymentStatus;
          if (!target.doorPayment) target.bookingCode = null;
          target.qrToken = null;
          target.status = 'booked';
          await store.releaseSeatLocks({
            routeId: target.routeId,
            date: target.date,
            departureTime: target.departureTime,
            seatNumbers: target.seatNumbers,
            orderId: target.id,
          });
        }

        const changesSummary =
          changes.length > 0 ? changes.join(', ') : 'Pemulihan & sinkronisasi status transaksi';

        target.recoveryHistory = target.recoveryHistory || [];
        target.recoveryHistory.unshift({
          id: `REC-${randomHex(3).toUpperCase()}`,
          recoveredAt: new Date().toISOString(),
          actor: auth.caller.email,
          actionType,
          reason,
          changesSummary,
          previousSnapshot: prevSnap,
        });

        appendAudit(
          data,
          auth.caller.email,
          'transaksi',
          actionType === 'correct' ? 'KOREKSI_TRANSAKSI' : 'PULIHKAN_TRANSAKSI',
          `Transaksi ${target.txId} (${target.id}): ${changesSummary}. Alasan: ${reason}`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return buildAdminOverview(data, env);
      });

      if (!outcome) return jsonResponse({ error: 'Transaksi tidak ditemukan.' }, 404);
      return jsonResponse(outcome);
    }

    if (method === 'POST' && path === '/api/admin/transactions/resync') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const body = await parseJsonBody(request);
      const incomingList = Array.isArray(body.firestoreBookings)
        ? (body.firestoreBookings as Array<Partial<BookingRecord>>)
        : [];

      const outcome = await store.withLock(async () => {
        const data = await store.readState();
        let restoredCount = 0;
        const purged=await store.getPurgedIdentifiers();
        for (const item of incomingList) {
          if((await Promise.all([item.id,item.txId,item.bookingCode].filter((x):x is string=>typeof x==='string'&&!!x).map(x=>sha256Hex(x.trim().toUpperCase())))).some(x=>purged.has(x)))continue;
          if (!item.id || !item.passengerName || !item.routeId || !item.date) continue;
          const existing = data.bookings.find((b) => b.id === item.id);
          if (!existing) {
            const normalized = normalizeBookingRecord(
              {
                id: item.id,
                txId: item.txId || `TRX-${item.id.replace(/^(M3C|ORD)-/, '')}`,
                bookingCode: item.bookingCode || (item.id.startsWith('M3C-') ? item.id : null),
                qrToken:
                  item.qrToken ||
                  JSON.stringify({ code: item.bookingCode || item.id, restored: true }),
                passengerName: item.passengerName,
                whatsapp: item.whatsapp || '080000000000',
                routeId: item.routeId,
                route: item.route || '',
                origin: item.origin || 'Labuan',
                destination: item.destination || 'Kalideres',
                stops: Array.isArray(item.stops) ? item.stops : [],
                busId: item.busId,
                busName: item.busName,
                busCodeNumber: item.busCodeNumber,
                date: item.date,
                departureTime: item.departureTime || '06:30',
                seatNumbers: Array.isArray(item.seatNumbers) ? item.seatNumbers : [1],
                pricePerSeat: item.pricePerSeat || TICKET_PRICE,
                totalPrice: item.totalPrice || TICKET_PRICE,
                commissionAmount: item.commissionAmount,
                netBusRevenue: item.netBusRevenue,
                status: item.status === 'checked_in' ? 'checked_in' : 'booked',
                paymentStatus: 'recovered',
                archived: false,
                recoveryHistory: [
                  {
                    id: `REC-${randomHex(3).toUpperCase()}`,
                    recoveredAt: new Date().toISOString(),
                    actor: auth.caller.email,
                    actionType: 'resync',
                    reason: 'Sinkronisasi ulang transaksi hilang dari Cloud Firestore',
                    changesSummary: 'Dipulihkan ke database operasional dari catatan Firestore',
                    previousSnapshot: {
                      passengerName: item.passengerName,
                      whatsapp: item.whatsapp || '',
                      totalPrice: item.totalPrice || 0,
                      commissionAmount: item.commissionAmount || 0,
                      netBusRevenue: item.netBusRevenue || 0,
                      status: item.status === 'checked_in' ? 'checked_in' : 'booked',
                      paymentStatus: 'recovered',
                      archived: false,
                    },
                  },
                ],
                source: item.source === 'kondektur' ? 'kondektur' : 'penumpang',
                createdAt:
                  typeof item.createdAt === 'string' ? item.createdAt : new Date().toISOString(),
              },
              data.routes,
              data.buses,
              data.bosses,
            );
            data.bookings.push(normalized);
            restoredCount++;
          } else if (existing.archived) {
            existing.archived = false;
            existing.paymentStatus = 'recovered';
            restoredCount++;
          }
        }

        data.bookings = data.bookings.map((b) =>
          normalizeBookingRecord(b, data.routes, data.buses, data.bosses),
        );

        appendAudit(
          data,
          auth.caller.email,
          'transaksi',
          'SINKRONISASI_ULANG_TRANSAKSI',
          `Sinkronisasi ulang database transaksi selesai (${restoredCount} transaksi dipulihkan/diselaraskan).`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return { restoredCount, overview: buildAdminOverview(data, env) };
      });
      return jsonResponse(outcome);
    }

    // Admin Settings, Seat Blocks & Backups
    if (method === 'PUT' && path === '/api/admin/settings') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;
      const body = await parseJsonBody(request);
      const overview = await store.withLock(async () => {
        const data = await store.readState();
        if (typeof body.tripAnnouncement === 'string') {
          data.generalSettings.tripAnnouncement = body.tripAnnouncement.trim();
        }
        if (typeof body.bookingEnabled === 'boolean') {
          data.generalSettings.bookingEnabled = body.bookingEnabled;
        }
        if (
          body.maxSeatsPerBooking !== undefined &&
          Number.isFinite(Number(body.maxSeatsPerBooking))
        ) {
          data.generalSettings.maxSeatsPerBooking = Math.max(
            1,
            Math.min(20, Math.round(Number(body.maxSeatsPerBooking))),
          );
        }
        if (typeof body.allowSameDayBooking === 'boolean') {
          data.generalSettings.allowSameDayBooking = body.allowSameDayBooking;
        }
        if (typeof body.requireWhatsappValidation === 'boolean') {
          data.generalSettings.requireWhatsappValidation = body.requireWhatsappValidation;
        }
        if (
          body.defaultPriceFallback !== undefined &&
          Number.isFinite(Number(body.defaultPriceFallback))
        ) {
          data.generalSettings.defaultPriceFallback = Math.max(
            0,
            Math.round(Number(body.defaultPriceFallback)),
          );
        }
        appendAudit(
          data,
          auth.caller.email,
          'umum',
          'UBAH_PENGATURAN_UMUM',
          `Memperbarui kebijakan pemesanan (Booking ${data.generalSettings.bookingEnabled ? 'Dibuka' : 'Ditutup'}, maks ${data.generalSettings.maxSeatsPerBooking} kursi).`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated' });
        return buildAdminOverview(data, env);
      });
      return jsonResponse(overview);
    }

    if (method === 'POST' && path === '/api/admin/seat-blocks') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const body = await parseJsonBody(request);
      const routeId = typeof body.routeId === 'string' ? body.routeId : '';
      const date = body.date === '*' ? '*' : validateDate(body.date) || '*';
      const departureTime =
        body.departureTime === '*' ? '*' : validateTimeFormat(body.departureTime) || '*';
      const reason =
        typeof body.reason === 'string' && body.reason.trim()
          ? body.reason.trim()
          : 'Kursi cadangan operasional';
      const seatNumbers = Array.isArray(body.seatNumbers)
        ? Array.from(
            new Set(
              body.seatNumbers
                .map((n) => Number(n))
                .filter((n) => Number.isInteger(n) && n >= 1 && n <= 44),
            ),
          ).sort((a, b) => a - b)
        : [];

      if (!routeId || seatNumbers.length === 0) {
        return jsonResponse({ error: 'Pilih rute dan minimal 1 nomor kursi untuk diblokir.' }, 400);
      }

      const outcome = await store.withLock(async () => {
        const data = await store.readState();
        const route = data.routes.find((r) => r.id === routeId);
        if (!route) return null;

        const rule: SeatBlockRule = {
          id: `BLK-${randomHex(3).toUpperCase()}`,
          routeId,
          date,
          departureTime,
          seatNumbers,
          reason,
          createdAt: new Date().toISOString(),
        };
        data.seatBlocks.unshift(rule);
        appendAudit(
          data,
          auth.caller.email,
          'umum',
          'BLOKIR_KURSI',
          `Menutup ketersediaan kursi ${seatNumbers.join(', ')} pada rute ${route.name} (${date} ${departureTime}).`,
        );
        await saveWithSync(store, data, { eventType: 'config_updated', routeId });
        return buildAdminOverview(data, env);
      });

      if (!outcome) return jsonResponse({ error: 'Rute tidak ditemukan.' }, 404);
      return jsonResponse(outcome, 201);
    }

    const adminSeatBlockMatch = /^\/api\/admin\/seat-blocks\/([^/]+)$/.exec(path);
    if (method === 'DELETE' && adminSeatBlockMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;

      const blockId = decodeURIComponent(adminSeatBlockMatch[1]);
      const outcome = await store.withLock(async () => {
        const data = await store.readState();
        const idx = data.seatBlocks.findIndex((b) => b.id === blockId);
        if (idx === -1) return null;
        const removed = data.seatBlocks[idx];
        data.seatBlocks.splice(idx, 1);
        appendAudit(
          data,
          auth.caller.email,
          'umum',
          'BUKA_KURSI',
          `Membuka kembali ketersediaan kursi ${removed.seatNumbers.join(', ')} pada rute ${removed.routeId}.`,
        );
        await saveWithSync(
          store,
          data,
          { eventType: 'config_updated' },
          [{ collection: 'seat_blocks', id: removed.id }],
        );
        return buildAdminOverview(data, env);
      });
      if (!outcome) return jsonResponse({ error: 'Aturan pembatasan kursi tidak ditemukan.' }, 404);
      return jsonResponse(outcome);
    }

    if (method === 'GET' && path === '/api/admin/backups') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;
      const data = await store.readState();
      return jsonResponse({ backups: data.backups });
    }

    if (method === 'POST' && path === '/api/admin/backups') {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;
      const overview = await store.withLock(async () => {
        const data = await store.readState();
        const id = `BKP-${Date.now().toString(36).toUpperCase()}-${randomHex(2).toUpperCase()}`;
        const meta: BackupSnapshotMeta = {
          id,
          filename: `${id}.json`,
          triggerType: 'manual',
          createdBy: auth.caller.email,
          createdAt: new Date().toISOString(),
          recordCounts: {
            routes: data.routes.length,
            buses: data.buses.length,
            bosses: data.bosses.length,
            bookings: data.bookings.length,
            paymentQrHistory: data.paymentQrHistory.length,
            drivers: data.drivers.length,
          },
        };
        await store.saveBackupPayload(id, JSON.stringify({ meta, snapshot: data }, null, 2),data);
        data.backups.unshift(meta);
        if (data.backups.length > 25) data.backups = data.backups.slice(0, 25);
        appendAudit(
          data,
          auth.caller.email,
          'keamanan',
          'BACKUP_MANUAL',
          `Membuat cadangan database penuh (${meta.id}, ${meta.recordCounts.bookings} transaksi) di Cloud Firestore.`,
        );
        await saveWithSync(store, data);
        return buildAdminOverview(data, env);
      });
      return jsonResponse(overview, 201);
    }

    const downloadBackupMatch = /^\/api\/admin\/backups\/([^/]+)\/download$/.exec(path);
    if (method === 'GET' && downloadBackupMatch) {
      const auth = await requireAdmin(request, env, options);
      if (!auth.ok) return auth.response;
      const backupId = decodeURIComponent(downloadBackupMatch[1]);
      const data = await store.readState();
      const meta = data.backups.find((b) => b.id === backupId || safeDocId(b.id) === backupId);
      if (!meta) return jsonResponse({ error: 'Arsip cadangan tidak ditemukan.' }, 404);
      const raw =
        (await store.readBackupPayload(meta.id)) ??
        JSON.stringify({ meta, snapshot: data }, null, 2);
      return new Response(raw, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': `attachment; filename="${meta.filename}"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    return jsonResponse({ error: `Endpoint ${method} ${path} tidak ditemukan.` }, 404);
  } catch (err) {
    if(err instanceof RegionQuotaError)return jsonResponse({error:err.message},409);
    if((err as {statusCode?:number})?.statusCode===429 || (err instanceof Error && /\(429\)/.test(err.message))){
      return new Response(JSON.stringify({error:'Kuota layanan database BUS tercapai (429). Periksa Firestore Usage.'}),{status:429,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Retry-After':'120'}});
    }
    console.error('M3CAR API Error:', err);
    return jsonResponse(
      {
        error:
          err instanceof Error && err.message
            ? err.message
            : 'Terjadi kesalahan internal server M3CAR.',
      },
      500,
    );
  }
}
