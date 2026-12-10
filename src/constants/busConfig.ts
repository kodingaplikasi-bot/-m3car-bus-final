
import type {
  BossAccount,
  BusUnit,
  DriverMember,
  GeneralSettings,
  PaymentQrConfig,
  PricingSettings,
  RouteDefinition,
  RouteDirectionConfig,
  RouteDirectionId,
  ScheduleSlot,
  SeatDefinition,
  SeatLayoutType,
} from '../types/bus.ts';

export const BUS_BRAND = 'M3CAR BUS';
export const BOS_BRAND = 'BOS.M3CAR.ID';
export const ADMIN_BRAND = 'ADMIN.M3CAR.ID';
export const CENTRAL_ADMIN_EMAIL = 'kodingaplikasi@gmail.com';
export const DEFAULT_ROUTE_ID: RouteDirectionId = 'labuan-kalideres';
export const BUS_ROUTE = 'Labuan – Kalideres';
export const BUS_ROUTE_ARROW = 'Labuan → Kalideres';
export const TICKET_PRICE = 45000;
export const TOTAL_SEATS = 20;

export const LABUAN_TO_KALIDERES_STOPS = [
  'Labuan',
  'Menes',
  'Pandeglang',
  'Serang',
  'Balaraja',
  'Tangerang',
  'Kalideres',
];

export const DEFAULT_SCHEDULES: ScheduleSlot[] = [
  { time: '06:30', label: '06:30 WIB · Pagi', active: true },
  { time: '09:30', label: '09:30 WIB · Siang Awal', active: true },
  { time: '13:30', label: '13:30 WIB · Siang', active: true },
  { time: '17:00', label: '17:00 WIB · Sore', active: true },
  { time: '20:00', label: '20:00 WIB · Malam', active: true },
];

export const DEPARTURE_SCHEDULES = DEFAULT_SCHEDULES;

export const DEFAULT_ROUTES: RouteDefinition[] = [
  {
    id: 'labuan-kalideres',
    name: 'Labuan → Kalideres',
    origin: 'Labuan',
    destination: 'Kalideres',
    stops: [...LABUAN_TO_KALIDERES_STOPS],
    directionType: 'outbound',
    pairedRouteId: 'kalideres-labuan',
    active: true,
    basePrice: TICKET_PRICE,
    segmentPrices: [],
    busId: 'bus-m3car-01',
    schedules: [{ time: '08:45', label: '08:45 WIB', active: true }],
    tripInfo: 'Layanan Eksekutif AC, Reclining Seat, Bagasi Kabin, dan Kursi 3D Interaktif.',
    ledLabel: 'LABUAN  →  KALIDERES',
  },
  {
    id: 'kalideres-labuan',
    name: 'Kalideres → Labuan',
    origin: 'Kalideres',
    destination: 'Labuan',
    stops: [...LABUAN_TO_KALIDERES_STOPS].reverse(),
    directionType: 'return',
    pairedRouteId: 'labuan-kalideres',
    active: true,
    basePrice: TICKET_PRICE,
    segmentPrices: [],
    busId: 'bus-m3car-01',
    schedules: DEFAULT_SCHEDULES.map((s) => ({ ...s })),
    tripInfo: 'Keberangkatan arah pulang Terminal Kalideres menuju Terminal Labuan.',
    ledLabel: 'KALIDERES  →  LABUAN',
  },
];

export const DEFAULT_BOSSES: BossAccount[] = [
  {
    id: 'boss-01',
    name: 'H. Rahmat Mulyadi',
    ownerEmail: 'kodingaplikasi@gmail.com',
    contact: '081199887766',
    companyLabel: 'Armada Banten Eksekutif',
    walletBalance: 0,
    active: true,
    permissions: {
      canViewManifest: true,
      canManageBusSchedule: true,
      canAdjustPromo: false,
      canExportFinance: true,
    },
    createdAt: '2026-01-01T00:00:00.000Z',
  },
];

export const DEFAULT_BUSES: BusUnit[] = [
  {
    id: 'bus-m3car-01',
    name: 'Bus Eksekutif',
    poName: 'Asli Prima',
    vehicleCode: 'AP.128',
    codeNumber: 'M3C-01 · A 7821 KC',
    seatCount: 20,
    seatLayout: '2-2',
    schedules: [{ time: '08:45', label: '08:45 WIB', active: true }],
    ownerBossId: 'boss-01',
    ownerBossEmail: 'kodingaplikasi@gmail.com',
    conductorName: 'Hendra Wijaya',
    conductorEmail: 'kodingaplikasi@gmail.com',
    conductorPhone: '081280001122',
    walletBalance: 0,
    active: true,
  },
];

export const DEFAULT_DRIVERS: DriverMember[] = [
  {
    id: 'drv-01',
    busId: 'bus-m3car-01',
    ownerBossId: 'boss-01',
    ownerEmail: 'kodingaplikasi@gmail.com',
    name: 'Dedi Kurniawan',
    phone: '081377889900',
    licenseNumber: 'SIM-B1-882910',
    active: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

export const DEFAULT_PAYMENT_QR: PaymentQrConfig = {
  id: 'qr-m3car-default',
  label: 'QRIS Resmi M3CAR BUS',
  qrPayload: '00020101021126570011ID.M3CAR.ID01189360091100267065740208M3CARBUS0303UMI5204413153033605802ID5909M3CAR BUS6007JAKARTA6304A1B2',
  sourceType: 'manual',
  active: true,
  verified: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  createdBy: 'kodingaplikasi@gmail.com',
  activatedAt: '2026-01-01T00:00:00.000Z',
};

export const DEFAULT_PRICING: PricingSettings = {
  m3carCommissionType: 'percent',
  m3carCommissionValue: 10,
  extraFeeName: 'Biaya Layanan',
  extraFeeAmount: 0,
};

export const DEFAULT_GENERAL_SETTINGS: GeneralSettings = {
  tripAnnouncement: 'Harap hadir 15 menit sebelum jam keberangkatan dan siapkan E-Tiket QR.',
  bookingEnabled: true,
  maxSeatsPerBooking: 6,
  allowSameDayBooking: true,
  requireWhatsappValidation: true,
  defaultPriceFallback: TICKET_PRICE,
};

export const ROUTE_DIRECTIONS: Record<string, RouteDirectionConfig> = {
  'labuan-kalideres': {
    id: 'labuan-kalideres',
    origin: 'Labuan',
    destination: 'Kalideres',
    routeName: 'Labuan → Kalideres',
    ledLabel: 'LABUAN  →  KALIDERES',
    stops: [...LABUAN_TO_KALIDERES_STOPS],
  },
  'kalideres-labuan': {
    id: 'kalideres-labuan',
    origin: 'Kalideres',
    destination: 'Labuan',
    routeName: 'Kalideres → Labuan',
    ledLabel: 'KALIDERES  →  LABUAN',
    stops: [...LABUAN_TO_KALIDERES_STOPS].reverse(),
  },
};

export function getLayoutColumnMeta(layout: SeatLayoutType): {
  leftCols: number;
  rightCols: number;
  colsPerRow: number;
} {
  if (layout === '2-1') return { leftCols: 2, rightCols: 1, colsPerRow: 3 };
  if (layout === '1-2') return { leftCols: 1, rightCols: 2, colsPerRow: 3 };
  return { leftCols: 2, rightCols: 2, colsPerRow: 4 };
}

export function generateSeatDefinitions(
  seatCount = TOTAL_SEATS,
  seatLayout: SeatLayoutType = '2-2',
): SeatDefinition[] {
  const safeCount = Math.max(4, Math.min(44, Math.round(seatCount)));
  const { leftCols, colsPerRow } = getLayoutColumnMeta(seatLayout);

  return Array.from({ length: safeCount }, (_, idx) => {
    const num = idx + 1;
    const row = Math.floor(idx / colsPerRow) + 1;
    const colIndex = idx % colsPerRow;
    const side = colIndex < leftCols ? 'Kiri' : 'Kanan';
    const isWindow = colIndex === 0 || colIndex === colsPerRow - 1;
    const positionType = isWindow ? 'Jendela' : 'Lorong';
    const shortSide = side === 'Kiri' ? 'Ki' : 'Ka';
    const shortType = positionType === 'Jendela' ? 'Jdl' : 'Lrg';

    return {
      number: num,
      label: num.toString().padStart(2, '0'),
      row,
      colIndex,
      side,
      positionType,
      positionLabel: `Baris ${row} · ${side} ${positionType}`,
      shortPos: `B${row} ${shortSide}-${shortType}`,
    };
  });
}

export const SEAT_DEFINITIONS: SeatDefinition[] = generateSeatDefinitions(TOTAL_SEATS, '2-2');

export function getSeatDefinition(
  seatNumber: number,
  seatCount = TOTAL_SEATS,
  seatLayout: SeatLayoutType = '2-2',
): SeatDefinition {
  const defs =
    seatCount === TOTAL_SEATS && seatLayout === '2-2'
      ? SEAT_DEFINITIONS
      : generateSeatDefinitions(seatCount, seatLayout);
  return defs[seatNumber - 1] ?? defs[0];
}

export function getRouteConfig(
  routeId: RouteDirectionId,
  routesList?: RouteDefinition[],
): RouteDirectionConfig {
  if (routesList && routesList.length > 0) {
    const found = routesList.find((r) => r.id === routeId) ?? routesList[0];
    return {
      id: found.id,
      origin: found.origin,
      destination: found.destination,
      routeName: found.name,
      ledLabel: found.ledLabel || `${found.origin.toUpperCase()}  →  ${found.destination.toUpperCase()}`,
      stops: found.stops,
    };
  }
  return ROUTE_DIRECTIONS[routeId] ?? ROUTE_DIRECTIONS[DEFAULT_ROUTE_ID];
}

export function getOppositeRouteId(
  routeId: RouteDirectionId,
  routesList?: RouteDefinition[],
): RouteDirectionId {
  if (routesList && routesList.length > 0) {
    const current = routesList.find((r) => r.id === routeId);
    if (current?.pairedRouteId) {
      const paired = routesList.find((r) => r.id === current.pairedRouteId && r.active);
      if (paired) return paired.id;
    }
    if (current) {
      const reverseMatch = routesList.find(
        (r) =>
          r.id !== current.id &&
          r.origin.toLowerCase() === current.destination.toLowerCase() &&
          r.destination.toLowerCase() === current.origin.toLowerCase(),
      );
      if (reverseMatch) return reverseMatch.id;
    }
    const other = routesList.find((r) => r.id !== routeId);
    if (other) return other.id;
  }
  return routeId === 'labuan-kalideres' ? 'kalideres-labuan' : 'labuan-kalideres';
}

export function computeRouteSeatFare(
  route: RouteDefinition,
  pricing: PricingSettings,
  boardingStop?: string,
  alightingStop?: string,
): {
  baseFare: number;
  extraFee: number;
  pricePerSeat: number;
  commissionPerSeat: number;
  netPerSeat: number;
} {
  const from = (boardingStop || route.origin).trim().toLowerCase();
  const to = (alightingStop || route.destination).trim().toLowerCase();

  const segmentMatch = route.segmentPrices.find(
    (sp) =>
      sp.fromStop.trim().toLowerCase() === from && sp.toStop.trim().toLowerCase() === to,
  );

  const baseFare = segmentMatch ? Math.max(0, segmentMatch.price) : Math.max(0, route.basePrice);
  const extraFee = Math.max(0, pricing.extraFeeAmount || 0);
  const pricePerSeat = baseFare + extraFee;

  let commissionPerSeat = 0;
  if (pricing.m3carCommissionType === 'percent') {
    commissionPerSeat = Math.round((pricePerSeat * Math.max(0, Math.min(100, pricing.m3carCommissionValue))) / 100);
  } else {
    commissionPerSeat = Math.max(0, Math.min(baseFare, pricing.m3carCommissionValue));
  }
  const netPerSeat = Math.max(0, pricePerSeat - commissionPerSeat);

  return {
    baseFare,
    extraFee,
    pricePerSeat,
    commissionPerSeat,
    netPerSeat,
  };
}

export function formatRupiah(amount: number): string {
  return `Rp${Math.round(amount).toLocaleString('id-ID')}`;
}

export function getLocalTodayDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatIndonesianDate(isoDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate;
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

export function normalizeWhatsapp(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.startsWith('62')) return `0${digits.slice(2)}`;
  if (digits.startsWith('8')) return `0${digits}`;
  return digits;
}

export function isValidWhatsapp(raw: string): boolean {
  const normalized = normalizeWhatsapp(raw);
  return /^08\d{8,12}$/.test(normalized);
}
