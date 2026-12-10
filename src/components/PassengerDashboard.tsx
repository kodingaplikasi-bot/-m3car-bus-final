import { useEffect, useMemo, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  QrCode,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DEFAULT_GENERAL_SETTINGS,
  DEFAULT_PRICING,
  DEFAULT_ROUTES,
  DEFAULT_SCHEDULES,
  computeRouteSeatFare,
  formatIndonesianDate,
  formatRupiah,
  generateSeatDefinitions,
  getLayoutColumnMeta,
  getSeatDefinition,
  isValidWhatsapp,
} from '../constants/busConfig.ts';
import type {
  BookingRecord,
  CameraPresetId,
  PublicSeatState,
  PublicSystemConfig,
  RouteDirectionId,
  SeatLayoutType,
} from '../types/bus.ts';
import BusCabin3D from './BusCabin3D.tsx';

interface PassengerDashboardProps {
  routeId: RouteDirectionId;
  date: string;
  departureTime: string;
  seats: PublicSeatState[];
  availableCount: number;
  loadingSeats: boolean;
  publicConfig: PublicSystemConfig | null;
  onSwapRoute: () => void;
  onRouteChange: (routeId: RouteDirectionId) => void;
  onDateChange: (date: string) => void;
  onTimeChange: (time: string) => void;
  onBookingSuccess: (booking: BookingRecord) => void;
  onRefreshSeats: () => Promise<void>;
}

const CAMERA_BUTTONS: Array<{ id: CameraPresetId; label: string }> = [
  { id: 'overview', label: '360°' },
  { id: 'front', label: 'Depan' },
  { id: 'back', label: 'Belakang' },
  { id: 'side', label: 'Samping' },
  { id: 'top', label: 'Atas' },
];

export default function PassengerDashboard({
  routeId,
  date,
  departureTime,
  seats,
  availableCount,
  loadingSeats,
  publicConfig,
  onSwapRoute,
  onRouteChange,
  onDateChange,
  onTimeChange,
  onBookingSuccess,
  onRefreshSeats,
}: PassengerDashboardProps) {
  const routes = publicConfig?.routes.length ? publicConfig.routes : DEFAULT_ROUTES;
  const activeRoute = useMemo(
    () => routes.find((r) => r.id === routeId) ?? routes[0],
    [routes, routeId],
  );
  const activeBus = useMemo(
    () => publicConfig?.buses.find((b) => b.id === activeRoute.busId) ?? publicConfig?.buses[0],
    [publicConfig, activeRoute],
  );
  const pricing = publicConfig?.pricing ?? DEFAULT_PRICING;
  const settings = publicConfig?.generalSettings ?? DEFAULT_GENERAL_SETTINGS;

  const seatCount = activeBus?.seatCount ?? 20;
  const seatLayout: SeatLayoutType = activeBus?.seatLayout ?? '2-2';
  const seatDefs = useMemo(
    () => generateSeatDefinitions(seatCount, seatLayout),
    [seatCount, seatLayout],
  );
  const { leftCols, rightCols, colsPerRow } = useMemo(
    () => getLayoutColumnMeta(seatLayout),
    [seatLayout],
  );

  const activeSchedules = useMemo(() => {
    const list = activeRoute.schedules.filter((s) => s.active);
    return list.length > 0 ? list : DEFAULT_SCHEDULES;
  }, [activeRoute]);

  const [boardingStop, setBoardingStop] = useState(activeRoute.origin);
  const [alightingStop, setAlightingStop] = useState(activeRoute.destination);
  const [selectedSeats, setSelectedSeats] = useState<number[]>([]);
  const [focusedSeat, setFocusedSeat] = useState<number | null>(null);
  const [passengerName, setPassengerName] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'error' | 'info'; message: string } | null>(null);

  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('overview');
  const [cameraRequestTick, setCameraRequestTick] = useState(0);
  const [zoomRequest, setZoomRequest] = useState<{ delta: number; tick: number }>({
    delta: 0,
    tick: 0,
  });
  const [roofOpen, setRoofOpen] = useState(true);
  const [controlsCollapsed, setControlsCollapsed] = useState(false);
  const [paymentQrDataUrl, setPaymentQrDataUrl] = useState('');
  const [showPaymentQr, setShowPaymentQr] = useState(false);

  const activePaymentQr = publicConfig?.activePaymentQr ?? null;

  useEffect(() => {
    if (!activePaymentQr?.qrPayload) {
      setPaymentQrDataUrl('');
      return;
    }
    let alive = true;
    QRCode.toDataURL(activePaymentQr.qrPayload, {
      width: 180,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0B1120', light: '#FFFFFF' },
    })
      .then((url) => {
        if (alive) setPaymentQrDataUrl(url);
      })
      .catch(() => {
        if (alive) setPaymentQrDataUrl('');
      });
    return () => {
      alive = false;
    };
  }, [activePaymentQr?.qrPayload]);

  const seatStatusMap = useMemo(() => {
    const map = new Map<number, PublicSeatState['status']>();
    for (const s of seats) {
      map.set(s.seatNumber, s.status);
    }
    return map;
  }, [seats]);

  // Reset selected seats & boarding/alighting defaults when route changes
  useEffect(() => {
    setSelectedSeats([]);
    setFocusedSeat(null);
    setFeedback(null);
    setBoardingStop(activeRoute.origin);
    setAlightingStop(activeRoute.destination);
  }, [activeRoute.id, activeRoute.origin, activeRoute.destination]);

  // Clear selected seats if they become booked or blocked in real-time
  useEffect(() => {
    setSelectedSeats((prev) => {
      const next = prev.filter((num) => (seatStatusMap.get(num) ?? 'available') === 'available');
      return next.length === prev.length ? prev : next;
    });
  }, [seatStatusMap]);

  const fare = useMemo(
    () => computeRouteSeatFare(activeRoute, pricing, boardingStop, alightingStop),
    [activeRoute, pricing, boardingStop, alightingStop],
  );

  const handleSeatTap = (seatNumber: number) => {
    const status = seatStatusMap.get(seatNumber) ?? 'available';
    const def = getSeatDefinition(seatNumber, seatCount, seatLayout);
    setFocusedSeat(seatNumber);

    if (status === 'blocked') {
      setFeedback({
        type: 'error',
        message: `Kursi ${def.label} (${def.positionLabel}) sedang ditutup sementara oleh operasional.`,
      });
      return;
    }

    if (status !== 'available') {
      setFeedback({
        type: 'error',
        message: `Kursi ${def.label} (${def.positionLabel}) sudah terpesan dan tidak dapat dipilih.`,
      });
      return;
    }

    setFeedback(null);
    setSelectedSeats((prev) => {
      if (prev.includes(seatNumber)) {
        return prev.filter((n) => n !== seatNumber);
      }
      if (prev.length >= settings.maxSeatsPerBooking) {
        setFeedback({
          type: 'info',
          message: `Maksimal ${settings.maxSeatsPerBooking} kursi per transaksi sesuai kebijakan aktif.`,
        });
        return prev;
      }
      return [...prev, seatNumber].sort((a, b) => a - b);
    });
  };

  const handleCameraPreset = (preset: CameraPresetId) => {
    setCameraPreset(preset);
    setCameraRequestTick((t) => t + 1);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (!settings.bookingEnabled) {
      setFeedback({
        type: 'error',
        message: 'Pemesanan online sedang ditutup sementara oleh pusat kendali M3CAR BUS.',
      });
      return;
    }

    if (selectedSeats.length === 0) {
      setFeedback({
        type: 'error',
        message: 'Sentuh kursi hijau di kabin 3D atau daftar kursi terlebih dahulu.',
      });
      return;
    }

    const trimmedName = passengerName.trim();
    if (trimmedName.length < 2) {
      setFeedback({
        type: 'error',
        message: 'Nama lengkap penumpang wajib diisi (minimal 2 karakter).',
      });
      return;
    }

    if (settings.requireWhatsappValidation && !isValidWhatsapp(whatsapp)) {
      setFeedback({
        type: 'error',
        message: 'Nomor WhatsApp wajib diisi dengan format valid (contoh: 081234567890).',
      });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          routeId: activeRoute.id,
          busId: activeBus?.id,
          boardingStop,
          alightingStop,
          passengerName: trimmedName,
          whatsapp: whatsapp.trim(),
          date,
          departureTime,
          seatNumbers: selectedSeats,
          source: 'penumpang',
        }),
      });

      const data = (await res.json()) as {
        booking?: BookingRecord;
        error?: string;
        conflictedSeats?: number[];
      };

      if (!res.ok || !data.booking) {
        await onRefreshSeats();
        setFeedback({
          type: 'error',
          message: data.error ?? 'Pemesanan gagal. Silakan periksa kembali kursi yang dipilih.',
        });
        return;
      }

      setSelectedSeats([]);
      setPassengerName('');
      setWhatsapp('');
      setFeedback(null);
      onBookingSuccess(data.booking);
    } catch {
      setFeedback({
        type: 'error',
        message: 'Gagal menghubungi server. Periksa koneksi internet Anda.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const totalPrice = selectedSeats.length * fare.pricePerSeat;
  const focusedDef = focusedSeat ? getSeatDefinition(focusedSeat, seatCount, seatLayout) : null;
  const focusedStatus = focusedSeat ? seatStatusMap.get(focusedSeat) ?? 'available' : null;
  const totalRows = Math.ceil(seatDefs.length / colsPerRow);
  const gridTemplateCols =
    seatLayout === '2-2'
      ? 'grid-cols-[1fr_1fr_20px_1fr_1fr]'
      : seatLayout === '2-1'
        ? 'grid-cols-[1fr_1fr_20px_1fr]'
        : 'grid-cols-[1fr_20px_1fr_1fr]';

  // Boarding & alighting options respecting travel order
  const boardingIdx = Math.max(0, activeRoute.stops.indexOf(boardingStop));
  const alightingChoices = activeRoute.stops.slice(boardingIdx + 1);

  return (
    <div className="flex flex-1 flex-col lg:flex-row lg:overflow-hidden">
      {/* LEFT / TOP: Interactive 3D Executive Bus Cabin Viewport */}
      <section className="relative h-[56vh] min-h-[370px] w-full shrink-0 lg:h-full lg:flex-1">
        <BusCabin3D
          seats={seats}
          selectedSeats={selectedSeats}
          cameraPreset={cameraPreset}
          cameraRequestTick={cameraRequestTick}
          zoomRequest={zoomRequest}
          roofOpen={roofOpen}
          routeLedLabel={activeRoute.ledLabel}
          seatCount={seatCount}
          seatLayout={seatLayout}
          onSeatTap={handleSeatTap}
          onCameraPresetSync={(p) => {
            if (p !== null) setCameraPreset(p);
          }}
        />

        {/* Top-Left Compact Route & Legend Bar (Zero backdrop-blur over WebGL; Strict M3CAR BUS identity) */}
        <div className="pointer-events-none absolute top-3 left-3 right-3 flex flex-wrap items-start justify-between gap-2">
          <div className="pointer-events-auto rounded-xl border border-white/10 bg-[#0F172A]/95 px-3.5 py-2.5 shadow-lg">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-300">
              <span className="font-semibold text-white">{activeRoute.name}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums font-medium text-orange-400">
                {formatRupiah(fare.pricePerSeat)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums text-emerald-400">
                {loadingSeats ? 'Memuat...' : `${availableCount}/${seatCount} Kosong`}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-300">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-emerald-500" />
                Kosong
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-orange-500" />
                Dipilih
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-red-600" />
                Terpesan
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-slate-500" />
                Check-In
              </span>
            </div>
          </div>

          {/* Focused Seat Info Toast */}
          {focusedDef && (
            <div className="pointer-events-auto rounded-xl border border-white/10 bg-[#0F172A]/95 px-3.5 py-2 text-right shadow-lg">
              <p className="font-display text-sm font-bold text-white">
                Kursi {focusedDef.label}
              </p>
              <p className="text-[11px] text-slate-300">{focusedDef.positionLabel}</p>
              <p className="mt-0.5 text-[11px] font-semibold">
                {focusedStatus === 'available' ? (
                  selectedSeats.includes(focusedDef.number) ? (
                    <span className="text-orange-400">Status: Dipilih</span>
                  ) : (
                    <span className="text-emerald-400">Status: Tersedia</span>
                  )
                ) : focusedStatus === 'checked_in' ? (
                  <span className="text-slate-400">Status: Sudah Naik</span>
                ) : focusedStatus === 'blocked' ? (
                  <span className="text-slate-400">Status: Ditutup</span>
                ) : (
                  <span className="text-red-400">Status: Terpesan</span>
                )}
              </p>
            </div>
          )}
        </div>

        {/* Collapsible Bottom Camera Control Dock */}
        <div className="pointer-events-none absolute bottom-3 left-1/2 z-10 w-[min(95%,640px)] -translate-x-1/2 flex flex-col items-center">
          <button
            type="button"
            onClick={() => setControlsCollapsed((v) => !v)}
            className="pointer-events-auto mb-1.5 inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#0F172A]/95 px-3 py-1 text-[11px] font-medium text-slate-300 hover:text-white shadow-md"
          >
            {controlsCollapsed ? (
              <>
                <ChevronUp className="h-3.5 w-3.5" />
                <span>Tampilkan Kontrol 3D</span>
              </>
            ) : (
              <>
                <ChevronDown className="h-3.5 w-3.5" />
                <span>Sembunyikan Kontrol</span>
              </>
            )}
          </button>

          {!controlsCollapsed && (
            <div className="pointer-events-auto flex w-full flex-wrap items-center justify-between gap-2 rounded-2xl border border-white/10 bg-[#0F172A]/95 p-2 shadow-xl">
              <div className="flex flex-wrap items-center gap-1">
                {CAMERA_BUTTONS.map((btn) => {
                  const active = cameraPreset === btn.id;
                  return (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() => handleCameraPreset(btn.id)}
                      className={`min-h-[38px] rounded-xl px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                        active
                          ? 'bg-orange-500 text-slate-950'
                          : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {btn.label}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setZoomRequest((z) => ({ delta: 1, tick: z.tick + 1 }))}
                  className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl bg-slate-800 text-slate-200 hover:bg-slate-700"
                  aria-label="Zoom in"
                  title="Perbesar (Zoom In)"
                >
                  <ZoomIn className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setZoomRequest((z) => ({ delta: -1, tick: z.tick + 1 }))}
                  className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl bg-slate-800 text-slate-200 hover:bg-slate-700"
                  aria-label="Zoom out"
                  title="Perkecil (Zoom Out)"
                >
                  <ZoomOut className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setRoofOpen((r) => !r)}
                  className="flex min-h-[38px] items-center gap-1 rounded-xl bg-slate-800 px-2.5 text-xs font-medium text-slate-200 hover:bg-slate-700 whitespace-nowrap"
                  title="Buka atau tutup atap kabin"
                >
                  {roofOpen ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                  <span>{roofOpen ? 'Atap Terbuka' : 'Atap Penuh'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCameraPreset('overview')}
                  className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-xl bg-slate-800 text-slate-200 hover:bg-slate-700"
                  aria-label="Reset kamera"
                  title="Reset tampilan 360°"
                >
                  <RotateCcw className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {/* RIGHT / BOTTOM: Route Selector, Schedule, Seat Grid & Passenger Booking Form */}
      <aside className="w-full border-t border-white/10 bg-[#111827] lg:w-[420px] xl:w-[460px] lg:border-t-0 lg:border-l lg:overflow-y-auto">
        <div className="p-4 sm:p-5 space-y-5">
          {/* Interactive Route Selector & Stops */}
          <div className="border-b border-white/10 pb-4 space-y-3">
            <div className="flex items-baseline justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-slate-400">Rute Eksekutif</p>
                <h2 className="font-display text-xl font-bold text-white" data-testid="route-title">
                  {activeRoute.name}
                </h2>
              </div>
              <div className="text-right">
                <p className="text-xs text-slate-400">Tarif per Kursi</p>
                <p className="font-display text-xl font-bold text-orange-400 tabular-nums">
                  {formatRupiah(fare.pricePerSeat)}
                </p>
                {fare.extraFee > 0 && (
                  <p className="text-[11px] text-slate-400 tabular-nums">
                    Termasuk {pricing.extraFeeName} {formatRupiah(fare.extraFee)}
                  </p>
                )}
              </div>
            </div>

            {/* Origin - Swap Button - Destination */}
            <div className="flex items-center gap-2">
              <div className="flex-1 rounded-xl border border-white/10 bg-slate-900 px-3 py-2">
                <span className="block text-[10px] font-medium text-slate-400">Kota Asal</span>
                <span
                  className="block font-display text-sm font-bold text-white"
                  data-testid="route-origin"
                >
                  {activeRoute.origin}
                </span>
              </div>

              <button
                type="button"
                onClick={onSwapRoute}
                aria-label="Tukar kota asal dan tujuan"
                title="Tukar arah perjalanan"
                data-testid="swap-route-btn"
                className="flex min-h-[46px] min-w-[46px] shrink-0 items-center justify-center rounded-xl border border-orange-500/40 bg-orange-500/15 text-lg font-bold text-orange-400 hover:bg-orange-500 hover:text-slate-950 active:scale-95 transition-colors"
              >
                ⇅
              </button>

              <div className="flex-1 rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-right">
                <span className="block text-[10px] font-medium text-slate-400">Kota Tujuan</span>
                <span
                  className="block font-display text-sm font-bold text-white"
                  data-testid="route-destination"
                >
                  {activeRoute.destination}
                </span>
              </div>
            </div>

            {/* Direct route switcher (tabs for <= 2 routes, dropdown when Admin adds more) */}
            {routes.length <= 2 ? (
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-slate-900 p-1">
                {routes.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => onRouteChange(r.id)}
                    className={`min-h-[36px] rounded-lg px-2 text-xs font-semibold truncate transition-colors ${
                      activeRoute.id === r.id
                        ? 'bg-orange-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    {publicConfig?.buses.find(b=>b.id===r.busId)?.vehicleCode||''} {r.name}
                  </button>
                ))}
              </div>
            ) : (
              <div>
                <label htmlFor="passenger-route-select" className="block text-xs font-medium text-slate-300 mb-1">
                  Pilih Rute Perjalanan ({routes.length} aktif)
                </label>
                <select
                  id="passenger-route-select"
                  value={activeRoute.id}
                  onChange={(e) => onRouteChange(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-sm text-white focus:border-orange-500 focus:outline-none"
                >
                  {routes.map((r) => (
                    <option key={r.id} value={r.id}>
                      {publicConfig?.buses.find(b=>b.id===r.busId)?.poName||''} {publicConfig?.buses.find(b=>b.id===r.busId)?.vehicleCode||''} · {r.name} · {formatRupiah(r.basePrice + fare.extraFee)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {activeBus&&<div className="rounded-xl bg-slate-900 p-3 space-y-2"><p className="font-bold text-white">{activeBus.poName||activeBus.name} - {activeBus.vehicleCode||activeBus.codeNumber}</p><p className="text-xs text-slate-300">Plat: {activeBus.plateNumber||'-'} | {activeBus.busType||'-'} | Warna {activeBus.busColor||'-'}</p><p className="text-xs">{activeRoute.name} · {formatRupiah(fare.pricePerSeat)}</p><div className="grid grid-cols-2 gap-2">{[activeBus.frontPhoto,activeBus.rearPhoto].map((photo,i)=>photo?<figure key={i}><img src={photo} alt={i?'Foto belakang bus':'Foto depan bus'} className="w-full h-28 object-cover rounded-lg"/><figcaption className="text-xs">{i?'Belakang':'Depan'}</figcaption></figure>:null)}</div></div>}
            {/* Ordered Intermediate Stops */}
            <div>
              <p className="text-[11px] font-medium text-slate-400 mb-1">
                Kota Pemberhentian ({activeRoute.stops.length} titik)
              </p>
              <p className="text-xs leading-relaxed text-slate-300" data-testid="route-stops-list">
                {activeRoute.stops.map((city, idx) => {
                  const isTerminal = idx === 0 || idx === activeRoute.stops.length - 1;
                  return (
                    <span key={`${activeRoute.id}-${idx}-${city}`}>
                      <span className={isTerminal ? 'font-semibold text-white' : 'text-slate-300'}>
                        {city}
                      </span>
                      {idx < activeRoute.stops.length - 1 && (
                        <span className="mx-1.5 text-orange-400" aria-hidden="true">
                          →
                        </span>
                      )}
                    </span>
                  );
                })}
              </p>
            </div>

            {/* Segment Boarding & Alighting Selectors (shown whenever route has segment prices or >= 3 stops) */}
            {(activeRoute.segmentPrices.length > 0 || activeRoute.stops.length > 2) && (
              <div className="grid grid-cols-2 gap-2 pt-1">
                <div>
                  <label htmlFor="boarding-stop" className="block text-[11px] text-slate-400 mb-1">
                    Kota Naik
                  </label>
                  <select
                    id="boarding-stop"
                    value={boardingStop}
                    onChange={(e) => {
                      const nextFrom = e.target.value;
                      setBoardingStop(nextFrom);
                      const fromPos = activeRoute.stops.indexOf(nextFrom);
                      const toPos = activeRoute.stops.indexOf(alightingStop);
                      if (toPos <= fromPos) {
                        setAlightingStop(activeRoute.stops[activeRoute.stops.length - 1]);
                      }
                    }}
                    className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 text-xs text-white focus:border-orange-500 focus:outline-none"
                  >
                    {activeRoute.stops.slice(0, -1).map((city) => (
                      <option key={city} value={city}>
                        {city}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="alighting-stop" className="block text-[11px] text-slate-400 mb-1">
                    Kota Turun
                  </label>
                  <select
                    id="alighting-stop"
                    value={alightingStop}
                    onChange={(e) => setAlightingStop(e.target.value)}
                    className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 text-xs text-white focus:border-orange-500 focus:outline-none"
                  >
                    {alightingChoices.map((city) => (
                      <option key={city} value={city}>
                        {city}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            {(activeRoute.tripInfo || settings.tripAnnouncement) && (
              <p className="text-[11px] leading-relaxed text-slate-400">
                {activeRoute.tripInfo || settings.tripAnnouncement}
              </p>
            )}
          </div>

          {/* Date & Departure Schedule */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="passenger-date"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Tanggal Berangkat
              </label>
              <input
                id="passenger-date"
                type="date"
                value={date}
                onChange={(e) => onDateChange(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-sm text-white focus:border-orange-500 focus:outline-none tabular-nums"
              />
            </div>
            <div>
              <label
                htmlFor="passenger-time"
                className="block text-xs font-medium text-slate-300 mb-1.5"
              >
                Jam Keberangkatan
              </label>
              <select
                id="passenger-time"
                value={departureTime}
                onChange={(e) => onTimeChange(e.target.value)}
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-sm text-white focus:border-orange-500 focus:outline-none"
              >
                {activeSchedules.map((sched) => (
                  <option key={sched.time} value={sched.time}>
                    {sched.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Quick Synced Dynamic Seat Selector Grid */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-medium text-slate-300">
                Denah {seatCount} Kursi ({seatLayout})
              </p>
              <span className="text-xs text-slate-400 tabular-nums">
                {availableCount} tersedia
              </span>
            </div>

            <div className="rounded-xl border border-white/10 bg-[#0B1120] p-3 space-y-2">
              <div className="flex items-center justify-between text-[11px] text-slate-400 border-b border-white/10 pb-1.5">
                <span>Pintu Depan</span>
                <span>Sopir</span>
              </div>
              {Array.from({ length: totalRows }, (_, rIdx) => rIdx + 1).map((row) => {
                const rowSeats = seatDefs.filter((s) => s.row === row);
                return (
                  <div key={row} className={`grid ${gridTemplateCols} gap-1.5 items-center`}>
                    {rowSeats.map((s, idx) => {
                      const status = seatStatusMap.get(s.number) ?? 'available';
                      const isSelected = selectedSeats.includes(s.number);
                      const isOccupied = status !== 'available';

                      let btnStyle =
                        'bg-emerald-600/20 border-emerald-500/50 text-emerald-300 hover:bg-emerald-600/35';
                      if (isSelected) {
                        btnStyle =
                          'bg-orange-500 border-orange-400 text-slate-950 font-bold';
                      } else if (status === 'booked') {
                        btnStyle =
                          'bg-red-600/25 border-red-500/40 text-red-300 cursor-not-allowed';
                      } else if (status === 'checked_in' || status === 'blocked') {
                        btnStyle =
                          'bg-slate-700/60 border-slate-600 text-slate-400 cursor-not-allowed';
                      }

                      return (
                        <div key={s.number} className="contents">
                          {idx === leftCols && rightCols > 0 && (
                            <div className="text-center text-[10px] text-slate-600 select-none">
                              {row}
                            </div>
                          )}
                          <button
                            type="button"
                            onClick={() => handleSeatTap(s.number)}
                            aria-label={`Kursi ${s.label} ${s.positionLabel}`}
                            title={`Kursi ${s.label} · ${s.positionLabel}`}
                            className={`flex min-h-[42px] flex-col items-center justify-center rounded-lg border text-xs transition-colors ${btnStyle}`}
                          >
                            <span className="font-mono font-semibold tabular-nums leading-none">
                              {s.label}
                            </span>
                            <span className="mt-0.5 text-[9px] opacity-80 leading-none">
                              {s.positionType === 'Jendela' ? 'Jdl' : 'Lrg'}
                            </span>
                            {isOccupied && <span className="sr-only">Tidak tersedia</span>}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>

          {!settings.bookingEnabled && (
            <div role="alert" className="rounded-xl border border-amber-500/40 bg-amber-950/60 px-3.5 py-2.5 text-xs font-medium text-amber-200">
              Pemesanan penumpang sedang dinonaktifkan sementara oleh Administrator.
            </div>
          )}

          {/* Feedback Alert */}
          {feedback && (
            <div
              role="alert"
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                feedback.type === 'error'
                  ? 'border-red-500/40 bg-red-950/60 text-red-200'
                  : 'border-orange-500/40 bg-orange-950/60 text-orange-200'
              }`}
            >
              {feedback.message}
            </div>
          )}

          {/* Passenger Booking Form */}
          <form onSubmit={handleSubmit} className="space-y-3.5 border-t border-white/10 pt-4">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-white">Data Penumpang</p>
              <p className="text-xs text-slate-400">
                {selectedSeats.length > 0
                  ? `Kursi ${selectedSeats.map((n) => String(n).padStart(2, '0')).join(', ')}`
                  : 'Belum ada kursi dipilih'}
              </p>
            </div>

            <div>
              <label
                htmlFor="passenger-name"
                className="block text-xs font-medium text-slate-300 mb-1"
              >
                Nama Lengkap <span className="text-orange-400">*</span>
              </label>
              <input
                id="passenger-name"
                type="text"
                required
                value={passengerName}
                onChange={(e) => setPassengerName(e.target.value)}
                placeholder="Contoh: Budi Santoso"
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-slate-900 px-3.5 text-sm text-white placeholder:text-slate-500 focus:border-orange-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="passenger-wa"
                className="block text-xs font-medium text-slate-300 mb-1"
              >
                Nomor WhatsApp {settings.requireWhatsappValidation && <span className="text-orange-400">*</span>}
              </label>
              <input
                id="passenger-wa"
                type="tel"
                inputMode="tel"
                required={settings.requireWhatsappValidation}
                value={whatsapp}
                onChange={(e) => setWhatsapp(e.target.value)}
                placeholder="Contoh: 081234567890"
                className="min-h-[44px] w-full rounded-xl border border-white/15 bg-slate-900 px-3.5 text-sm text-white placeholder:text-slate-500 focus:border-orange-500 focus:outline-none tabular-nums"
              />
            </div>

            {activePaymentQr && (
              <div className="rounded-xl border border-white/10 bg-[#0B1120] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <QrCode className="h-4 w-4 text-orange-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white truncate">
                        {activePaymentQr.label}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        QR Pembayaran Resmi M3CAR BUS
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPaymentQr((v) => !v)}
                    className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700 whitespace-nowrap"
                  >
                    {showPaymentQr ? 'Tutup QR' : 'Lihat QR Bayar'}
                  </button>
                </div>
                {showPaymentQr && paymentQrDataUrl && (
                  <div className="flex flex-col items-center rounded-xl bg-white p-3">
                    <img
                      src={paymentQrDataUrl}
                      alt={activePaymentQr.label}
                      className="h-36 w-36 object-contain"
                      referrerPolicy="no-referrer"
                    />
                    <p className="mt-1.5 text-[10px] font-medium text-slate-600 text-center">
                      Scan QR resmi M3CAR BUS saat checkout · Kode booking & QR unik terbit otomatis setelah pembayaran terverifikasi PAID
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="rounded-xl border border-white/10 bg-[#0B1120] p-3.5">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>
                  {formatIndonesianDate(date)} · {departureTime} WIB
                </span>
                <span className="tabular-nums">{selectedSeats.length} kursi</span>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-sm font-medium text-slate-200">Total Bayar</span>
                <span className="font-display text-xl font-bold text-white tabular-nums">
                  {formatRupiah(totalPrice)}
                </span>
              </div>
              <button
                type="submit"
                disabled={submitting || !settings.bookingEnabled}
                className="mt-3 flex min-h-[48px] w-full items-center justify-center rounded-xl bg-orange-500 px-4 text-sm font-bold text-slate-950 hover:bg-orange-400 active:scale-[0.99] transition-all disabled:opacity-60"
              >
                {submitting
                  ? 'Membuat Pesanan Pembayaran...'
                  : selectedSeats.length > 0
                    ? `Lanjut ke Pembayaran · ${formatRupiah(totalPrice)}`
                    : 'Pilih Kursi untuk Memesan'}
              </button>
            </div>
          </form>
        </div>
      </aside>
    </div>
  );
}
