export type SeatSide = 'Kiri' | 'Kanan';
export type SeatPositionType = 'Jendela' | 'Lorong';
export type SeatAvailabilityStatus = 'available' | 'booked' | 'checked_in' | 'blocked';
export type CameraPresetId = 'overview' | 'front' | 'back' | 'side' | 'top';
export type RouteDirectionId = string;
export type SeatLayoutType = '2-2' | '2-1' | '1-2';
export type RouteDirectionRole = 'outbound' | 'return';
export type PortalMode = 'bus' | 'bos' | 'admin';

export interface ScheduleSlot {
  time: string;
  label: string;
  active: boolean;
}

export interface SegmentFareRule {
  id: string;
  fromStop: string;
  toStop: string;
  price: number;
}

export interface RouteDefinition {
  id: string;
  name: string;
  origin: string;
  destination: string;
  stops: string[];
  directionType: RouteDirectionRole;
  pairedRouteId?: string;
  active: boolean;
  basePrice: number;
  segmentPrices: SegmentFareRule[];
  busId: string;
  schedules: ScheduleSlot[];
  tripInfo: string;
  ledLabel: string;
}

export interface RouteDirectionConfig {
  id: RouteDirectionId;
  origin: string;
  destination: string;
  routeName: string;
  ledLabel: string;
  stops: string[];
}

export interface BusUnit {
  poName?:string;
  vehicleCode?:string;
  id: string;
  name: string;
  codeNumber: string;
  seatCount: number;
  seatLayout: SeatLayoutType;
  schedules: ScheduleSlot[];
  ownerBossId: string | null;
  ownerBossEmail?: string;
  conductorName: string;
  conductorEmail?: string;
  conductorPhone: string;
  walletBalance: number;
  active: boolean;
}

export interface PricingSettings {
  m3carCommissionType: 'percent' | 'fixed';
  m3carCommissionValue: number;
  extraFeeName: string;
  extraFeeAmount: number;
}

export interface BossPermissions {
  canViewManifest: boolean;
  canManageBusSchedule: boolean;
  canAdjustPromo: boolean;
  canExportFinance: boolean;
}

export interface BossAccount {
  id: string;
  name: string;
  ownerEmail: string;
  contact: string;
  companyLabel: string;
  walletBalance: number;
  active: boolean;
  permissions: BossPermissions;
  createdAt: string;
}

export interface DriverMember {
  id: string;
  busId: string;
  ownerBossId: string;
  ownerEmail: string;
  name: string;
  phone: string;
  licenseNumber: string;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type TopupStatus = 'pending' | 'paid' | 'failed' | 'cancelled';

export interface BossTopupRecord {
  id: string;
  bossId: string;
  busId?: string | null;
  busName?: string;
  ownerEmail: string;
  amount: number;
  method: string;
  note: string;
  status: TopupStatus;
  payerReference?: string;
  channel?: string;
  proofHash?: string;
  proofMimeType?: string;
  proofDataUrl?: string;
  proofSubmittedAt?: string;
  verifiedAt?: string;
  verifiedBy?: string;
  failureReason?: string;
  gatewayTransactionId?: string;
  gatewayStatus?: string;
  gatewaySnapToken?: string;
  gatewayRedirectUrl?: string;
  walletCredited?: boolean;
  createdAt: string;
  createdBy: string;
}

export type WalletTransactionType =
  | 'topup'
  | 'ticket_credit'
  | 'commission_deduction'
  | 'commission_refund'
  | 'operational_deduction'
  | 'settlement_payout'
  | 'manual_adjustment';

export interface WalletTransactionRecord {
  id: string;
  busId: string | null;
  busName?: string;
  bossId: string;
  ownerEmail: string;
  type: WalletTransactionType;
  direction: 'credit' | 'debit';
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  referenceId?: string;
  description: string;
  actor: string;
  createdAt: string;
}

export interface PaymentQrConfig {
  id: string;
  label: string;
  qrPayload: string;
  sourceType: 'manual' | 'camera' | 'upload';
  active: boolean;
  verified: boolean;
  createdAt: string;
  createdBy: string;
  activatedAt?: string;
  deactivatedAt?: string;
}

export interface GeneralSettings {
  tripAnnouncement: string;
  bookingEnabled: boolean;
  maxSeatsPerBooking: number;
  allowSameDayBooking: boolean;
  requireWhatsappValidation: boolean;
  defaultPriceFallback: number;
}

export interface SeatBlockRule {
  id: string;
  routeId: string;
  date: string; // YYYY-MM-DD or '*' for all dates
  departureTime: string; // HH:MM or '*' for all schedules
  seatNumbers: number[];
  reason: string;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  category: 'rute' | 'bus' | 'harga' | 'bos' | 'qr' | 'transaksi' | 'umum' | 'keamanan';
  action: string;
  summary: string;
}

export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'cancelled' | 'recovered';

export interface PaymentProofInfo {
  proofHash: string;
  payerReference: string;
  claimedAmount: number;
  channel: string;
  mimeType: string;
  submittedAt: string;
  dataUrl?: string;
}

export interface RecoveryAuditEntry {
  id: string;
  recoveredAt: string;
  actor: string;
  reason: string;
  actionType: 'restore' | 'correct' | 'resync';
  changesSummary: string;
  previousSnapshot: {
    passengerName: string;
    whatsapp: string;
    totalPrice: number;
    commissionAmount: number;
    netBusRevenue: number;
    status: 'booked' | 'checked_in';
    paymentStatus: PaymentStatus;
    archived: boolean;
  };
}

export interface SeatDefinition {
  number: number;
  label: string;
  row: number;
  colIndex: number; // Column index within row (0..cols-1)
  side: SeatSide;
  positionType: SeatPositionType;
  positionLabel: string;
  shortPos: string;
}

export interface PublicSeatState {
  seatNumber: number;
  status: SeatAvailabilityStatus;
}

export interface SecondaryPaymentDestination {
  bankName: string;
  accountNumber: string;
  accountHolder: string;
  qrPayload: string;
}

export interface BookingRecord {
  id: string; // Order ID (ORD-...) for new orders or legacy M3C-... ID
  txId: string;
  bookingCode: string | null; // Door booking code issued at reservation; not a boarding authorization.
  qrToken: string | null; // Strictly null until server-verified PAID
  passengerName: string;
  whatsapp: string;
  routeId: string;
  route: string;
  origin: string;
  destination: string;
  stops: string[];
  boardingStop?: string;
  alightingStop?: string;
  busId?: string;
  busName?: string;
  busCodeNumber?: string;
  busPoName?:string;
  busVehicleCode?:string;
  ownerBossEmail?: string;
  conductorEmail?: string;
  date: string;
  departureTime: string;
  seatNumbers: number[];
  pricePerSeat: number;
  extraFee?: number;
  commissionAmount?: number;
  netBusRevenue?: number;
  totalPrice: number;
  paymentQrId?: string;
  secondaryPayment?: SecondaryPaymentDestination;
  secondaryPaymentEmail?: string;
  regionSlot?: number;
  tokenConsumed?: boolean;
  // Immutable reservation debit snapshot; refunded once if the unpaid reservation is cancelled.
  commissionDebit?: { amount: number; busId: string; bossId: string; ownerEmail: string; refunded?: boolean };
  doorPayment?: boolean;
  paymentMethod?: 'CASH' | 'TRANSFER';
  paymentConductorName?: string;
  tokenSeatsConsumed?: number;
  paymentQrLabel?: string;
  status: 'booked' | 'checked_in';
  paymentStatus: PaymentStatus;
  paymentHoldExpiresAt?: string;
  paymentVerifiedAt?: string;
  paymentVerifiedBy?: string;
  paymentFailureReason?: string;
  gatewayTransactionId?: string;
  gatewayStatus?: string;
  gatewaySnapToken?: string;
  gatewayRedirectUrl?: string;
  paymentProof?: PaymentProofInfo;
  walletCredited?: boolean;
  archived?: boolean;
  recoveryHistory?: RecoveryAuditEntry[];
  source: 'penumpang' | 'kondektur';
  createdAt: string;
  checkedInAt?: string;
  /** Passenger explicitly checked their booking code; no payment or check-in is implied. */
  arrivalRequestedAt?: string;
}

export interface ConductorSeatDetail {
  seatNumber: number;
  status: SeatAvailabilityStatus;
  booking: BookingRecord | null;
  blockReason?: string;
}

export interface PublicPaymentQr {
  id: string;
  label: string;
  qrPayload: string;
  activatedAt?: string;
}

export interface PublicSystemConfig {
  routes: RouteDefinition[];
  buses: Array<{
    poName?:string;
    vehicleCode?:string;
    id: string;
    name: string;
    codeNumber: string;
    seatCount: number;
    seatLayout: SeatLayoutType;
    schedules: ScheduleSlot[];
    active: boolean;
  }>;
  pricing: PricingSettings;
  generalSettings: GeneralSettings;
  activePaymentQr: PublicPaymentQr | null;
  paymentGateway?: {
    midtransConfigured: boolean;
    midtransMode: 'sandbox' | 'production';
    hasClientKey: boolean;
  };
}

export interface SeatsSnapshotResponse {
  routeId: string;
  route: string;
  origin: string;
  destination: string;
  stops: string[];
  busId: string;
  seatCount: number;
  seatLayout: SeatLayoutType;
  basePrice: number;
  extraFeeName: string;
  extraFeeAmount: number;
  pricePerSeat: number;
  segmentPrices: SegmentFareRule[];
  tripInfo: string;
  date: string;
  departureTime: string;
  seats: PublicSeatState[];
  availableCount: number;
  bookedCount: number;
  blockedCount: number;
}

export interface ConductorManifestResponse {
  routeId: string;
  route: string;
  origin: string;
  destination: string;
  stops: string[];
  busId: string;
  busName: string;
  busCodeNumber: string;
  conductorName: string;
  seatCount: number;
  seatLayout: SeatLayoutType;
  pricePerSeat: number;
  date: string;
  departureTime: string;
  seats: ConductorSeatDetail[];
  bookings: BookingRecord[];
  arrivalQueue?: BookingRecord[];
  stats: {
    totalSeats: number;
    availableCount: number;
    bookedCount: number;
    checkedInCount: number;
    blockedCount: number;
    revenue: number;
  };
}

export interface BossFinanceSummary {
  bossId: string;
  bossName: string;
  ownerEmail: string;
  companyLabel: string;
  walletBalance: number;
  active: boolean;
  busCount: number;
  bookingCount: number;
  seatCount: number;
  grossRevenue: number;
  commissionTotal: number;
  netBalance: number;
}

export interface BackupSnapshotMeta {
  id: string;
  filename: string;
  triggerType: 'auto' | 'manual';
  createdBy: string;
  createdAt: string;
  recordCounts: {
    routes: number;
    buses: number;
    bosses: number;
    bookings: number;
    paymentQrHistory: number;
    drivers: number;
  };
}

export interface AdminOverviewResponse {
  routes: RouteDefinition[];
  buses: BusUnit[];
  pricing: PricingSettings;
  bosses: BossAccount[];
  bossSummaries: BossFinanceSummary[];
  drivers: DriverMember[];
  bossTopups: BossTopupRecord[];
  walletTransactions: WalletTransactionRecord[];
  paymentQrHistory: PaymentQrConfig[];
  activePaymentQr: PaymentQrConfig | null;
  generalSettings: GeneralSettings;
  seatBlocks: SeatBlockRule[];
  auditLogs: AuditLogEntry[];
  recentBookings: BookingRecord[];
  allTransactions: BookingRecord[];
  backups: BackupSnapshotMeta[];
  totals: {
    activeRoutes: number;
    totalRoutes: number;
    activeBuses: number;
    totalBookings: number;
    grossRevenue: number;
    commissionTotal: number;
    netBossBalance: number;
  };
  gatewayStatus?: {
    midtransServerKeyConfigured: boolean;
    midtransClientKeyConfigured: boolean;
    webhookSecretConfigured: boolean;
    midtransMode: 'sandbox' | 'production';
    webhookPath: string;
  };
}

export interface BosOverviewResponse {
  boss: BossAccount;
  buses: BusUnit[];
  drivers: DriverMember[];
  topups: BossTopupRecord[];
  walletTransactions: WalletTransactionRecord[];
  bookings: BookingRecord[];
  activePaymentQr: PublicPaymentQr | null;
  paymentGateway?: PublicSystemConfig['paymentGateway'];
  totals: {
    walletBalance: number;
    busWalletTotal: number;
    grossRevenue: number;
    commissionTotal: number;
    netEarnings: number;
    totalBookings: number;
    activeDrivers: number;
  };
}

export interface AuthMeResponse {
  authenticated: boolean;
  uid: string | null;
  email: string | null;
  emailVerified: boolean;
  roles: {
    isAdmin: boolean;
    isSecondaryAdmin?: boolean;
    isBoss: boolean;
    isConductor: boolean;
  };
  bossId: string | null;
  assignedBusIds: string[];
  assignedRouteIds: string[];
}
