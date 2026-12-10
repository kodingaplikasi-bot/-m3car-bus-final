import { useCallback, useEffect, useState } from 'react';
import { Briefcase, Bus, RefreshCw, Shield, Ticket } from 'lucide-react';
import {
  ADMIN_BRAND,
  BOS_BRAND,
  BUS_BRAND,
  DEFAULT_ROUTE_ID,
  DEFAULT_SCHEDULES,
  SEAT_DEFINITIONS,
  getLocalTodayDate,
  getOppositeRouteId,
} from './constants/busConfig.ts';
import { subscribePublicSync } from './firebase.ts';
import type {
  BookingRecord,
  ConductorManifestResponse,
  PortalMode,
  PublicSeatState,
  PublicSystemConfig,
  RouteDirectionId,
  SeatsSnapshotResponse,
} from './types/bus.ts';
import AdminAuthGate from './components/AdminAuthGate.tsx';
import AdminDashboard from './components/AdminDashboard.tsx';
import AdminAccessPanel from './components/AdminAccessPanel.tsx';
import SecondaryIncome from './components/SecondaryIncome.tsx';
import BosAuthGate from './components/BosAuthGate.tsx';
import BosDashboard from './components/BosDashboard.tsx';
import ConductorAuthGate from './components/ConductorAuthGate.tsx';
import ConductorDashboard from './components/ConductorDashboard.tsx';
import PassengerDashboard from './components/PassengerDashboard.tsx';
import PaymentGateModal from './components/PaymentGateModal.tsx';
import TicketLookupModal from './components/TicketLookupModal.tsx';
import TicketModal from './components/TicketModal.tsx';

function isSettledBooking(b: BookingRecord | null | undefined): b is BookingRecord {
  if (!b) return false;
  const settled = b.paymentStatus === 'paid' || b.paymentStatus === 'recovered';
  const hasCode = Boolean(b.bookingCode || (b.id && b.id.startsWith('M3C-')));
  return settled && hasCode && Boolean(b.qrToken);
}

type BusPortalRole = 'penumpang' | 'kondektur';

function resolvePortalMode(): PortalMode {
  if (typeof window === 'undefined') return 'bus';

  const host = window.location.hostname.toLowerCase();
  const path = window.location.pathname.toLowerCase();
  const hash = window.location.hash.toLowerCase();

  // Admin Pusat boleh diakses melalui:
  // admin.m3car.id
  // /admin
  // /#admin
  if (
    host.startsWith('admin.') ||
    path === '/admin' ||
    path.startsWith('/admin/') ||
    hash === '#admin'
  ) {
    return 'admin';
  }

  // Portal BOS kekal seperti asal.
  if (
    host.startsWith('bos.') ||
    path === '/bos' ||
    path.startsWith('/bos/')
  ) {
    return 'bos';
  }

  // Semua laluan lain kekal sebagai portal BUS/Penumpang.
  return 'bus';
}

function resolveBusRole(): BusPortalRole {
  if (typeof window === 'undefined') return 'penumpang';

  const path = window.location.pathname.toLowerCase();

  return path === '/kondektur' || path.startsWith('/kondektur/')
    ? 'kondektur'
    : 'penumpang';
}

interface AuthenticatedConductorViewProps {
  token: string;
  conductorEmail: string;
  assignedRouteIds: string[];
  isAdmin: boolean;
  routeId: RouteDirectionId;
  date: string;
  departureTime: string;
  manifest: ConductorManifestResponse | null;
  publicConfig: PublicSystemConfig | null;
  loading: boolean;
  onFetchManifest: (token: string) => Promise<void>;
  onSwapRoute: () => void;
  onRouteChange: (routeId: RouteDirectionId) => void;
  onDateChange: (date: string) => void;
  onTimeChange: (time: string) => void;
  onOpenTicket: (booking: BookingRecord) => void;
  onOrderCreated: (booking: BookingRecord) => void;
  onLogout: () => void;
  onTokenSync: (tok: string | null) => void;
}

function AuthenticatedConductorView({
  token,
  conductorEmail,
  assignedRouteIds,
  isAdmin,
  routeId,
  date,
  departureTime,
  manifest,
  publicConfig,
  loading,
  onFetchManifest,
  onSwapRoute,
  onRouteChange,
  onDateChange,
  onTimeChange,
  onOpenTicket,
  onOrderCreated,
  onLogout,
  onTokenSync,
}: AuthenticatedConductorViewProps) {
  useEffect(() => {
    onTokenSync(token);
    return () => onTokenSync(null);
  }, [token, onTokenSync]);

  useEffect(() => {
    onFetchManifest(token);
  }, [token, routeId, date, departureTime, onFetchManifest]);

  return (
    <ConductorDashboard
      token={token}
      conductorEmail={conductorEmail}
      assignedRouteIds={assignedRouteIds}
      isAdmin={isAdmin}
      routeId={routeId}
      date={date}
      departureTime={departureTime}
      manifest={manifest}
      publicConfig={publicConfig}
      loading={loading}
      onSwapRoute={onSwapRoute}
      onRouteChange={onRouteChange}
      onDateChange={onDateChange}
      onTimeChange={onTimeChange}
      onRefresh={() => onFetchManifest(token)}
      onOpenTicket={onOpenTicket}
      onOrderCreated={onOrderCreated}
      onLogout={onLogout}
    />
  );
}

export default function App() {
  const [portalMode, setPortalMode] = useState<PortalMode>(() => resolvePortalMode());
  const [busRole, setBusRole] = useState<BusPortalRole>(() => resolveBusRole());
  const [conductorToken, setConductorToken] = useState<string | null>(null);

  const [publicConfig, setPublicConfig] = useState<PublicSystemConfig | null>(null);
  const [routeId, setRouteId] = useState<RouteDirectionId>(DEFAULT_ROUTE_ID);
  const [date, setDate] = useState<string>(() => getLocalTodayDate());
  const [departureTime, setDepartureTime] = useState<string>(DEFAULT_SCHEDULES[0].time);

  const [seats, setSeats] = useState<PublicSeatState[]>(() =>
    SEAT_DEFINITIONS.map((s) => ({ seatNumber: s.number, status: 'available' })),
  );
  const [availableCount, setAvailableCount] = useState<number>(20);
  const [loadingSeats, setLoadingSeats] = useState<boolean>(true);

  const [manifest, setManifest] = useState<ConductorManifestResponse | null>(null);
  const [loadingManifest, setLoadingManifest] = useState<boolean>(false);

  const [activeTicket, setActiveTicket] = useState<BookingRecord | null>(null);
  const [activePendingOrder, setActivePendingOrder] = useState<BookingRecord | null>(null);
  const [lookupOpen, setLookupOpen] = useState<boolean>(false);

  // Kemas kini portal apabila pengguna menggunakan Back/Forward
  // atau apabila bahagian hash URL berubah.
  useEffect(() => {
    const onLocationChange = () => {
      setPortalMode(resolvePortalMode());
      setBusRole(resolveBusRole());
    };

    window.addEventListener('popstate', onLocationChange);
    window.addEventListener('hashchange', onLocationChange);

    return () => {
      window.removeEventListener('popstate', onLocationChange);
      window.removeEventListener('hashchange', onLocationChange);
    };
  }, []);

  const navigatePortal = useCallback((target: PortalMode) => {
    const targetPath =
      target === 'admin' ? '/admin' : target === 'bos' ? '/bos' : '/';

    if (window.location.pathname !== targetPath || window.location.hash) {
      window.history.pushState({}, '', targetPath);
    }

    setPortalMode(target);
    setBusRole('penumpang');
  }, []);

  const fetchPublicConfig = useCallback(async () => {
    try {
      const res = await fetch('/api/config/public');
      if (!res.ok) return;

      const cfg = (await res.json()) as PublicSystemConfig;
      setPublicConfig(cfg);

      if (cfg.routes.length > 0) {
        setRouteId((prev) => {
          const validRoute = cfg.routes.find((r) => r.id === prev) ?? cfg.routes[0];
          const activeSchedules = validRoute.schedules.filter((s) => s.active);

          if (activeSchedules.length > 0) {
            setDepartureTime((prevTime) =>
              activeSchedules.some((s) => s.time === prevTime)
                ? prevTime
                : activeSchedules[0].time,
            );
          }

          return validRoute.id;
        });
      }
    } catch (err) {
      console.error('Failed to load system config:', err);
    }
  }, []);

  const handleRouteChange = useCallback(
    (nextRouteId: RouteDirectionId) => {
      setRouteId(nextRouteId);

      const targetRoute = publicConfig?.routes.find((r) => r.id === nextRouteId);
      const activeSchedules = targetRoute?.schedules.filter((s) => s.active) ?? [];

      if (activeSchedules.length > 0) {
        setDepartureTime((prevTime) =>
          activeSchedules.some((s) => s.time === prevTime)
            ? prevTime
            : activeSchedules[0].time,
        );
      }
    },
    [publicConfig?.routes],
  );

  const handleSwapRoute = useCallback(() => {
    const nextRouteId = getOppositeRouteId(routeId, publicConfig?.routes);
    handleRouteChange(nextRouteId);
  }, [routeId, publicConfig?.routes, handleRouteChange]);

  const fetchSeats = useCallback(async () => {
    setLoadingSeats(true);

    try {
      const params = new URLSearchParams({ routeId, date, time: departureTime });
      const res = await fetch(`/api/seats?${params.toString()}`);

      if (!res.ok) return;

      const data = (await res.json()) as SeatsSnapshotResponse;
      setSeats(data.seats);
      setAvailableCount(data.availableCount);
    } catch (err) {
      console.error('Failed to load seats:', err);
    } finally {
      setLoadingSeats(false);
    }
  }, [routeId, date, departureTime]);

  const fetchManifest = useCallback(
    async (tok: string) => {
      if (!tok) return;

      setLoadingManifest(true);

      try {
        const params = new URLSearchParams({ routeId, date, time: departureTime });

        const res = await fetch(`/api/conductor/manifest?${params.toString()}`, {
          headers: { Authorization: `Bearer ${tok}` },
        });

        if (!res.ok) return;

        const data = (await res.json()) as ConductorManifestResponse;
        setManifest(data);
        setSeats(data.seats.map((s) => ({
          seatNumber: s.seatNumber,
          status: s.status,
        })));
        setAvailableCount(data.stats.availableCount);
      } catch (err) {
        console.error('Failed to load conductor manifest:', err);
      } finally {
        setLoadingManifest(false);
      }
    },
    [routeId, date, departureTime],
  );

  // Initial public config & seat availability load on BUS.M3CAR.ID
  useEffect(() => {
    fetchPublicConfig();
  }, [fetchPublicConfig]);

  useEffect(() => {
    if (portalMode === 'bus') {
      fetchSeats();
    }
  }, [portalMode, fetchSeats]);

  // Real-time Firestore public_sync + visibility-aware polling
  // (Cloudflare Pages compatible)
  useEffect(() => {
    const refreshLiveViews = (eventType?: string) => {
      if (eventType === 'config_updated') {
        void fetchPublicConfig();
      }

      if (portalMode === 'bus') {
        void fetchSeats();

        if (busRole === 'kondektur' && conductorToken) {
          void fetchManifest(conductorToken);
        }
      }
    };

    const unsubscribeSync = subscribePublicSync((eventType) => {
      refreshLiveViews(eventType);
    });

    const intervalId = setInterval(() => {
      if (document.visibilityState === 'visible' && portalMode === 'bus') {
        void fetchSeats();

        if (busRole === 'kondektur' && conductorToken) {
          void fetchManifest(conductorToken);
        }
      }
    }, 12000);

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        refreshLiveViews('config_updated');
      }
    };

    window.addEventListener('focus', onVisibilityOrFocus);
    document.addEventListener('visibilitychange', onVisibilityOrFocus);

    return () => {
      unsubscribeSync();
      clearInterval(intervalId);
      window.removeEventListener('focus', onVisibilityOrFocus);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
    };
  }, [
    portalMode,
    busRole,
    conductorToken,
    fetchPublicConfig,
    fetchSeats,
    fetchManifest,
  ]);

  const handleBookingSuccess = (booking: BookingRecord) => {
    if (isSettledBooking(booking)) {
      setActivePendingOrder(null);
      setActiveTicket(booking);
    } else {
      setActiveTicket(null);
      setActivePendingOrder(booking);
    }

    fetchSeats();

    if (busRole === 'kondektur' && conductorToken) {
      fetchManifest(conductorToken);
    }
  };

  return (
    <div className="flex h-full min-h-screen flex-col bg-[#0B1120] text-slate-100">
      {/* STRICT 3-WEBSITE HEADER SEPARATION */}
      {portalMode === 'bus' ? (
        /* BUS.M3CAR.ID — ZERO ADMIN / ZERO BOS MENUS OR LINKS */
        <header className="z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#0F172A] px-3 sm:px-6 no-print">
          <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            {BUS_BRAND}
          </span>

          <nav
            aria-label="Pilih mode penumpang atau kondektur"
            className="flex items-center gap-1 rounded-xl bg-slate-900 p-1 shrink-0"
          >
            <button
              type="button"
              onClick={() => setBusRole('penumpang')}
              className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                busRole === 'penumpang'
                  ? 'bg-orange-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Penumpang
            </button>

            <button
              type="button"
              onClick={() => setBusRole('kondektur')}
              className={`min-h-[34px] rounded-lg px-3 text-xs font-semibold whitespace-nowrap transition-colors ${
                busRole === 'kondektur'
                  ? 'bg-orange-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              Kondektur
            </button>
          </nav>

          <div className="flex items-center shrink-0">
            {busRole === 'penumpang' ? (
              <button
                type="button"
                onClick={() => setLookupOpen(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700 whitespace-nowrap transition-colors"
              >
                <Ticket className="h-3.5 w-3.5 text-orange-400" />
                <span>Cek Tiket</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => conductorToken && fetchManifest(conductorToken)}
                disabled={!conductorToken}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700 whitespace-nowrap transition-colors disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5 text-orange-400" />
                <span>Segarkan</span>
              </button>
            )}
          </div>
        </header>
      ) : portalMode === 'bos' ? (
        /* BOS.M3CAR.ID — PORTAL PEMILIK ARMADA BUS */
        <header className="z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#0F172A] px-3 sm:px-6 no-print">
          <div className="flex items-center gap-2 min-w-0">
            <Briefcase className="h-4 w-4 text-emerald-400 shrink-0" />
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
              {BOS_BRAND}
            </span>
          </div>

          <button
            type="button"
            onClick={() => navigatePortal('bus')}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700 whitespace-nowrap transition-colors"
          >
            <Bus className="h-3.5 w-3.5 text-orange-400" />
            <span>Buka BUS.M3CAR.ID</span>
          </button>
        </header>
      ) : (
        /* ADMIN.M3CAR.ID — PUSAT KENDALI UTAMA EKOSISTEM */
        <header className="z-30 flex h-14 shrink-0 items-center justify-between gap-3 border-b border-white/10 bg-[#0F172A] px-3 sm:px-6 no-print">
          <div className="flex items-center gap-2 min-w-0">
            <Shield className="h-4 w-4 text-orange-400 shrink-0" />
            <span className="font-display text-base sm:text-lg font-bold tracking-tight text-white truncate">
              {ADMIN_BRAND}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigatePortal('bos')}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-slate-800 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-700 whitespace-nowrap transition-colors"
            >
              <Briefcase className="h-3.5 w-3.5 text-emerald-400" />
              <span className="hidden sm:inline">BOS.M3CAR.ID</span>
              <span className="sm:hidden">Bos</span>
            </button>

            <button
              type="button"
              onClick={() => navigatePortal('bus')}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700 whitespace-nowrap transition-colors"
            >
              <Bus className="h-3.5 w-3.5 text-orange-400" />
              <span className="hidden sm:inline">BUS.M3CAR.ID</span>
              <span className="sm:hidden">Bus</span>
            </button>
          </div>
        </header>
      )}

      {/* MAIN PORTAL BODY */}
      <main className="flex flex-1 flex-col lg:min-h-0">
        {portalMode === 'bus' ? (
          busRole === 'penumpang' ? (
            <PassengerDashboard
              routeId={routeId}
              date={date}
              departureTime={departureTime}
              seats={seats}
              availableCount={availableCount}
              loadingSeats={loadingSeats}
              publicConfig={publicConfig}
              onSwapRoute={handleSwapRoute}
              onRouteChange={handleRouteChange}
              onDateChange={setDate}
              onTimeChange={setDepartureTime}
              onBookingSuccess={handleBookingSuccess}
              onRefreshSeats={fetchSeats}
            />
          ) : (
            <ConductorAuthGate>
              {({ token, conductorEmail, assignedRouteIds, isAdmin, onLogout }) => (
                <AuthenticatedConductorView
                  token={token}
                  conductorEmail={conductorEmail}
                  assignedRouteIds={assignedRouteIds}
                  isAdmin={isAdmin}
                  routeId={routeId}
                  date={date}
                  departureTime={departureTime}
                  manifest={manifest}
                  publicConfig={publicConfig}
                  loading={loadingManifest}
                  onFetchManifest={fetchManifest}
                  onSwapRoute={handleSwapRoute}
                  onRouteChange={handleRouteChange}
                  onDateChange={setDate}
                  onTimeChange={setDepartureTime}
                  onOpenTicket={(b) => {
                    if (isSettledBooking(b)) setActiveTicket(b);
                  }}
                  onOrderCreated={handleBookingSuccess}
                  onLogout={onLogout}
                  onTokenSync={setConductorToken}
                />
              )}
            </ConductorAuthGate>
          )
        ) : portalMode === 'bos' ? (
          <BosAuthGate>
            {({ token, email, secondary, onLogout }) => (
              secondary ? <SecondaryIncome token={token} onLogout={onLogout}/> : <BosDashboard
                token={token}
                email={email}
                onLogout={onLogout}
                onOpenTicket={(b) => {
                  if (isSettledBooking(b)) setActiveTicket(b);
                }}
              />
            )}
          </BosAuthGate>
        ) : (
          <AdminAuthGate>
            {({ token, adminEmail, primary, onLogout }) => (
              <div className="flex flex-1 flex-col min-h-0 overflow-auto">
              {primary ? <AdminAccessPanel token={token} primary={primary} onLogout={onLogout} /> : <SecondaryIncome token={token} onLogout={onLogout} />}
              {primary && <AdminDashboard
                token={token}
                adminEmail={adminEmail}
                onLogout={onLogout}
                onConfigMutated={() => {
                  fetchPublicConfig();
                  fetchSeats();
                }}
                onOpenTicket={(b) => {
                  if (isSettledBooking(b)) setActiveTicket(b);
                }}
              />}
              </div>
            )}
          </AdminAuthGate>
        )}
      </main>

      {/* Gerbang Pembayaran — Kode booking baru terbit setelah server memverifikasi PAID */}
      <PaymentGateModal
        order={activePendingOrder}
        activePaymentQr={publicConfig?.activePaymentQr ?? null}
        paymentGateway={publicConfig?.paymentGateway ?? null}
        onClose={() => setActivePendingOrder(null)}
        onPaymentVerified={(paidBooking) => {
          setActivePendingOrder(null);
          setActiveTicket(paidBooking);
          fetchSeats();

          if (busRole === 'kondektur' && conductorToken) {
            fetchManifest(conductorToken);
          }
        }}
        onOrderInvalidated={() => {
          fetchSeats();

          if (busRole === 'kondektur' && conductorToken) {
            fetchManifest(conductorToken);
          }
        }}
      />

      {/* E-Tiket + Unique QR Modal (hanya untuk tiket berstatus PAID) */}
      <TicketModal
        booking={activeTicket}
        onClose={() => setActiveTicket(null)}
      />

      {/* Ticket Lookup Modal */}
      <TicketLookupModal
        open={lookupOpen}
        onClose={() => setLookupOpen(false)}
        onSelectTicket={(b) => {
          setLookupOpen(false);

          if (isSettledBooking(b)) {
            setActiveTicket(b);
          } else {
            setActivePendingOrder(b);
          }
        }}
      />
    </div>
  );
        }
