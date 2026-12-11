import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import QRCode from 'qrcode';
import jsQR from 'jsqr';
import {
  Archive,
  ArrowDown,
  ArrowUp,
  Bus,
  Camera,
  CheckCircle2,
  CloudUpload,
  Database,
  DollarSign,
  Download,
  Eye,
  FileText,
  History,
  LayoutDashboard,
  LogOut,
  MapPin,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Share2,
  Shield,
  Ticket,
  Trash2,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  ADMIN_BRAND,
  CENTRAL_ADMIN_EMAIL,
  DEFAULT_SCHEDULES,
  formatIndonesianDate,
  formatRupiah,
  getLocalTodayDate,
} from '../constants/busConfig.ts';
import {
  fetchBookingsFromFirestoreForRecovery,
} from '../firebase.ts';
import {
  downloadFinancialPdf,
  filterTransactionsForReport,
  shareFinancialPdf,
  type PdfReportPeriod,
} from '../utils/pdfReport.ts';
import QrScannerModal from './QrScannerModal.tsx';
import type {
  AdminOverviewResponse,
  AuditLogEntry,
  BookingRecord,
  BossAccount,
  BusUnit,
  GeneralSettings,
  PricingSettings,
  RouteDefinition,
  ScheduleSlot,
  SeatLayoutType,
} from '../types/bus.ts';

type AdminTab =
  | 'codes'
  | 'overview'
  | 'routes'
  | 'buses'
  | 'pricing'
  | 'bosses'
  | 'qr'
  | 'transactions'
  | 'reports'
  | 'settings'
  | 'audit';

interface AdminDashboardProps {
  token: string;
  adminEmail: string;
  onLogout: () => void;
  onConfigMutated: () => void;
  onOpenTicket: (booking: BookingRecord) => void;
}

const NAV_ITEMS: Array<{ id: AdminTab; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'codes', label: 'CEK KODE (Hemat)', icon: Search },
  { id: 'overview', label: 'Ringkasan', icon: LayoutDashboard },
  { id: 'routes', label: 'Manajemen Rute', icon: MapPin },
  { id: 'buses', label: 'Manajemen Bus', icon: Bus },
  { id: 'pricing', label: 'Manajemen Harga', icon: DollarSign },
  { id: 'bosses', label: 'Manajemen Bos Bus', icon: Users },
  { id: 'qr', label: 'QRIS Top-up Pusat', icon: QrCode },
  { id: 'transactions', label: 'Transaksi & Pemulihan', icon: Search },
  { id: 'reports', label: 'Laporan PDF', icon: FileText },
  { id: 'settings', label: 'Pengaturan Umum', icon: Settings },
  { id: 'audit', label: 'Backup & Keamanan', icon: History },
];

export default function AdminDashboard({
  token,
  adminEmail,
  onLogout,
  onConfigMutated,
  onOpenTicket,
}: AdminDashboardProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('codes');
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const authHeaders = useMemo(
    () => ({
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    }),
    [token],
  );

  const fetchOverview = useCallback(async (background = false) => {
    if (!background) setLoading(true);
    try {
      const res = await fetch('/api/admin/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401) {
        onLogout();
        return;
      }
      if (!res.ok) throw new Error('Gagal memuat overview admin');
      const data = (await res.json()) as AdminOverviewResponse;
      setOverview(data);
    } catch {
      if (!background) setToast({ type: 'err', text: 'Gagal memuat data kendali ADMIN.M3CAR.ID.' });
    } finally {
      if (!background) setLoading(false);
    }
  }, [token, onLogout]);

  // The manual code tab never downloads financial history.
  useEffect(() => {if(activeTab!=='codes'&&!overview&&!loading)void fetchOverview();},[activeTab]);

  const runMutation = async (
    url: string,
    method: 'POST' | 'PUT' | 'DELETE',
    body: unknown,
    successText: string,
  ) => {
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch(url, {
        method,
        headers: authHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      if (res.status === 401) {
        onLogout();
        return null;
      }
      const data = (await res.json()) as AdminOverviewResponse & { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: data.error || 'Perubahan gagal disimpan.' });
        return null;
      }
      setOverview(data);
      setToast({ type: 'ok', text: successText });
      onConfigMutated();
      return data;
    } catch {
      setToast({ type: 'err', text: 'Tidak dapat menghubungi server.' });
      return null;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-1 flex-col lg:flex-row bg-[#0B1120] lg:overflow-hidden">
      {/* Sidebar Navigation (240px on Desktop, compact horizontal tabs on Mobile Android) */}
      <aside className="w-full shrink-0 border-b border-white/10 bg-[#0F172A] lg:w-60 lg:border-b-0 lg:border-r lg:flex lg:flex-col lg:justify-between">
        <div className="p-3 lg:p-4">
          <div className="hidden lg:block border-b border-white/10 pb-3 mb-3">
            <p className="text-[11px] font-medium text-slate-400">Administrator Pusat</p>
            <p className="font-display text-sm font-bold text-white truncate">{ADMIN_BRAND}</p>
            <p className="text-[11px] text-slate-400 truncate">{adminEmail}</p>
          </div>
          <nav
            aria-label="Menu Administrator"
            className="flex lg:flex-col gap-1 overflow-x-auto pb-1 lg:pb-0"
          >
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setToast(null);
                  }}
                  className={`flex min-h-[40px] shrink-0 items-center gap-2.5 rounded-xl px-3 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${
                    active
                      ? 'bg-orange-500 text-slate-950'
                      : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden lg:flex flex-col gap-2 border-t border-white/10 p-4">
          <button
            type="button"
            onClick={() => void fetchOverview()}
            disabled={loading || busy}
            className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-3 text-xs font-semibold text-slate-200 hover:bg-slate-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Muat Ringkasan</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-white/10 px-3 text-xs font-semibold text-slate-300 hover:bg-slate-800 hover:text-white"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Keluar Sesi</span>
          </button>
        </div>
      </aside>

      {/* Main Workspace */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-3">
          <div>
            <p className="text-xs text-slate-400">{ADMIN_BRAND} / Kendali Ekosistem</p>
            <h1 className="font-display text-xl font-bold text-white">
              {NAV_ITEMS.find((i) => i.id === activeTab)?.label}
            </h1>
          </div>
          <div className="flex items-center gap-2 lg:hidden">
            <button
              type="button"
              onClick={() => void fetchOverview()}
              className="min-h-[36px] rounded-lg bg-slate-800 px-3 text-xs font-semibold text-slate-200"
            >
              Muat Ringkasan
            </button>
            <button
              type="button"
              onClick={onLogout}
              className="min-h-[36px] rounded-lg border border-white/15 px-3 text-xs font-semibold text-slate-300"
            >
              Keluar
            </button>
          </div>
        </div>

        {toast && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-xs font-medium ${
              toast.type === 'ok'
                ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                : 'border-red-500/40 bg-red-950/60 text-red-200'
            }`}
          >
            {toast.text}
          </div>
        )}

        {activeTab==='codes'?<ManualAdminCodes token={token}/> : !overview ? (
          <div className="rounded-2xl border border-white/10 bg-[#111827] p-8 text-center text-sm text-slate-400">
            {loading?'Memuat data kendali ekosistem M3CAR...':'Data belum dimuat. Tekan Segarkan.'}
          </div>
        ) : (
          <>
            {activeTab === 'overview' && (
              <OverviewSection overview={overview} onOpenTicket={onOpenTicket} />
            )}
            {activeTab === 'routes' && (
              <RoutesSection overview={overview} busy={busy} onMutate={runMutation} />
            )}
            {activeTab === 'buses' && (
              <BusesSection overview={overview} busy={busy} onMutate={runMutation} />
            )}
            {activeTab === 'pricing' && (
              <PricingSection overview={overview} busy={busy} onMutate={runMutation} />
            )}
            {activeTab === 'bosses' && (
              <BossesSection
                overview={overview}
                busy={busy}
                onMutate={runMutation}
                onOpenTicket={onOpenTicket}
              />
            )}
            {activeTab === 'qr' && (
              <QrManagementSection
                token={token}
                overview={overview}
                busy={busy}
                onMutate={runMutation}
                onToast={setToast}
              />
            )}
            {activeTab === 'transactions' && (
              <TransactionsRecoverySection
                overview={overview}
                token={token}
                busy={busy}
                onMutate={runMutation}
                onOverviewReplace={setOverview}
                onOpenTicket={onOpenTicket}
                onToast={setToast}
              />
            )}
            {activeTab === 'reports' && <ReportsPdfSection overview={overview} onToast={setToast} />}
            {activeTab === 'settings' && (
              <SettingsSection overview={overview} busy={busy} onMutate={runMutation} />
            )}
            {activeTab === 'audit' && (
              <AuditSecuritySection
                overview={overview}
                token={token}
                busy={busy}
                onMutate={runMutation}
                onToast={setToast}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ManualAdminCodes({token}:{token:string}){
  const [code,setCode]=useState(''),[detail,setDetail]=useState<BookingRecord|null>(null),[rows,setRows]=useState<BookingRecord[]|null>(null),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(false),[message,setMessage]=useState('');
  const headers={Authorization:'Bearer '+token};
  const check=async(value=code)=>{
    const c=value.trim().toUpperCase();if(!/^M3C-[A-Z0-9-]{3,90}$/.test(c)){setMessage('Masukkan kode booking M3C-...');return;}
    setBusy(true);setMessage('');setCode(c);setDetail(null);
    try{const r=await fetch('/api/admin/booking-detail?code='+encodeURIComponent(c),{headers,cache:'no-store'});const j=await r.json();if(!r.ok)throw Error(j.error||'Gagal cek.');setDetail(j.booking);}
    catch(e){setMessage(e instanceof Error?e.message:'Gagal cek.');}finally{setBusy(false);}
  };
  const list=async(next?:string)=>{
    setBusy(true);setMessage('');
    try{const r=await fetch('/api/admin/booking-page'+(next?'?cursor='+encodeURIComponent(next):''),{headers,cache:'no-store'});const j=await r.json();if(!r.ok)throw Error(j.error||'Gagal memuat daftar.');setRows(j.bookings||[]);setCursor(j.nextCursor||null);}
    catch(e){setMessage(e instanceof Error?e.message:'Gagal memuat daftar.');}finally{setBusy(false);}
  };
  const status=(b:BookingRecord)=>b.status==='checked_in'?'SUDAH CHECK-IN':b.paymentStatus==='pending'?'BELUM BAYAR':b.paymentStatus==='paid'||b.paymentStatus==='recovered'?'SUDAH LUNAS':'DITOLAK / HANGUS';
  return <section className="rounded-2xl border border-white/10 bg-[#111827] p-4 space-y-3 text-white"><h2 className="font-bold text-lg">CEK KODE BOOKING</h2><p className="text-xs text-slate-300">Mode hemat: satu kode per cek. Ringkasan keuangan hanya dimuat saat menu terkait dibuka.</p>
  <form onSubmit={e=>{e.preventDefault();void check();}} className="flex flex-wrap gap-2"><input value={code} onChange={e=>setCode(e.target.value)} placeholder="M3C-..." className="flex-1 min-w-0 rounded-xl border border-white/15 bg-slate-900 p-3"/><button disabled={busy} className="rounded-xl bg-orange-500 px-4 py-3 text-slate-950 font-bold">CEK</button></form>
  {detail&&<article className="rounded-xl border border-white/15 p-3 space-y-2"><strong>{detail.passengerName} · {detail.bookingCode}</strong><p>{detail.route} · {detail.date} · {detail.departureTime} WIB</p><p>Kursi {detail.seatNumbers.join(', ')} · {formatRupiah(detail.totalPrice)}</p><p className={detail.paymentStatus==='paid'||detail.paymentStatus==='recovered'?'text-emerald-400 font-bold':'text-red-400 font-bold'}>{status(detail)}</p>{detail.arrivalRequestedAt&&<p className="text-xs text-sky-300">CEK KODE diterima</p>}</article>}
  <button type="button" disabled={busy} onClick={()=>void list()} className="rounded-xl bg-slate-800 px-4 py-3 text-xs font-bold">MUAT DAFTAR (20)</button>
  {rows?.map(b=><button type="button" key={b.id} disabled={busy||!b.bookingCode} onClick={()=>void check(b.bookingCode||'')} className="block w-full rounded-xl border border-white/10 p-3 text-left"><p className="font-mono">{b.bookingCode||b.id}</p><p>{b.passengerName} · {b.route}</p><p className={b.paymentStatus==='paid'||b.paymentStatus==='recovered'?'text-emerald-400':'text-red-400'}>{status(b)} · {formatRupiah(b.totalPrice)}</p></button>)}
  {cursor&&<button type="button" disabled={busy} onClick={()=>void list(cursor)} className="rounded-xl bg-slate-800 px-4 py-3 text-xs font-bold">HALAMAN BERIKUTNYA</button>}
  {message&&<p role="alert" className="text-red-400">{message}</p>}</section>;
}

function isSettledTicket(b: BookingRecord): boolean {
  const settled = b.paymentStatus === 'paid' || b.paymentStatus === 'recovered';
  const hasCode = Boolean(b.bookingCode || (b.id && b.id.startsWith('M3C-')));
  return settled && hasCode;
}

function getPaymentBadgeClasses(status?: string): string {
  if (status === 'paid') return 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
  if (status === 'recovered') return 'bg-sky-500/20 text-sky-300 border border-sky-500/30';
  if (status === 'pending') return 'bg-red-500/20 text-red-300 border border-red-500/30';
  if (status === 'failed' || status === 'cancelled') {
    return 'bg-red-500/20 text-red-300 border border-red-500/30';
  }
  return 'bg-slate-800 text-slate-200';
}

/* ============================================================================
 * 0. OVERVIEW SECTION
 * ========================================================================== */
function OverviewSection({
  overview,
  onOpenTicket,
}: {
  overview: AdminOverviewResponse;
  onOpenTicket: (b: BookingRecord) => void;
}) {
  const pendingCommission = overview.allTransactions.filter(b => b.paymentStatus === 'pending' && b.commissionDebit && !b.commissionDebit.refunded).reduce((sum,b) => sum + (b.commissionDebit?.amount ?? 0),0);
  const fleetBalance = overview.buses.reduce((sum,b) => sum + (b.walletBalance ?? 0),0);
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/10 bg-[#111827] p-4">
          <p className="text-xs text-slate-400">Total Penjualan Tiket</p>
          <p className="mt-1 font-display text-2xl font-bold text-white tabular-nums">
            {formatRupiah(overview.totals.grossRevenue)}
          </p>
          <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {overview.totals.totalBookings} transaksi lunas
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#111827] p-4">
          <p className="text-xs text-slate-400">Total Komisi Terpotong M3CAR</p>
          <p className="mt-1 font-display text-2xl font-bold text-orange-400 tabular-nums">
            {formatRupiah(overview.totals.commissionTotal + pendingCommission)}
          </p>
          <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
            Komisi lunas {formatRupiah(overview.totals.commissionTotal)} · {overview.pricing.m3carCommissionType === 'percent'
              ? `Tarif komisi ${overview.pricing.m3carCommissionValue}%`
              : `Komisi tetap ${formatRupiah(overview.pricing.m3carCommissionValue)}/kursi`}
          </p>
          <p className="text-[11px] text-amber-300">Potongan otomatis booking belum bayar: {formatRupiah(pendingCommission)} (dikembalikan jika hangus)</p>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#111827] p-4">
          <p className="text-xs text-slate-400">Saldo Top-up Armada BOS</p>
          <p className="mt-1 font-display text-2xl font-bold text-emerald-400 tabular-nums">
            {formatRupiah(fleetBalance)}
          </p>
          <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {overview.bosses.filter((b) => b.active).length} akun bos aktif
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#111827] p-4">
          <p className="text-xs text-slate-400">Rute & Armada Aktif</p>
          <p className="mt-1 font-display text-2xl font-bold text-white tabular-nums">
            {overview.totals.activeRoutes}/{overview.totals.totalRoutes} Rute
          </p>
          <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
            {overview.totals.activeBuses} unit bus beroperasi
          </p>
        </div>
      </div>

      {/* Recent Bookings Ledger */}
      <div className="rounded-2xl border border-white/10 bg-[#111827] overflow-hidden">
        <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
          <div>
            <h2 className="font-display text-sm font-bold text-white">
              Transaksi Tiket Terbaru ({overview.recentBookings.length})
            </h2>
            <p className="text-xs text-slate-400">
              Kode booking tersedia sejak reservasi. Komisi dipotong sekali; tiket belum bayar bukan pendapatan penjualan.
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 bg-slate-900/60 text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">Kode Booking & Order</th>
                <th className="px-4 py-3 font-semibold">Rute & Jadwal</th>
                <th className="px-4 py-3 font-semibold">Penumpang</th>
                <th className="px-4 py-3 font-semibold">Pembayaran</th>
                <th className="px-4 py-3 font-semibold text-right">Total</th>
                <th className="px-4 py-3 font-semibold text-right">Komisi M3CAR</th>
                <th className="px-4 py-3 font-semibold text-right">Tiket</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {overview.recentBookings.map((b) => {
                const settled = isSettledTicket(b);
                return (
                  <tr key={b.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-3 font-mono whitespace-nowrap">
                      <p className={settled ? 'font-bold text-orange-400' : 'text-amber-300'}>
                        {b.bookingCode || 'Belum Terbit'}
                      </p>
                      <p className="text-[11px] text-slate-400">{b.id}</p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-medium text-white">{b.route}</p>
                      <p className="text-[11px] text-slate-400 tabular-nums">
                        {formatIndonesianDate(b.date)} · {b.departureTime} WIB · Kursi{' '}
                        {b.seatNumbers.map((n) => String(n).padStart(2, '0')).join(', ')}
                      </p>
                    </td>
                    <td className="px-4 py-3">
                      <p className="text-white">{b.passengerName}</p>
                      <p className="font-mono text-[11px] text-slate-400 tabular-nums">{b.whatsapp}</p>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block rounded px-2 py-0.5 text-[10px] font-bold uppercase ${getPaymentBadgeClasses(
                          b.paymentStatus,
                        )}`}
                      >
                        {b.paymentStatus==='pending'?'BELUM BAYAR':b.paymentStatus==='paid'||b.paymentStatus==='recovered'?'SUDAH LUNAS':b.paymentStatus==='cancelled'?'DITOLAK / HANGUS':b.paymentStatus}
                      </span>
                      {b.arrivalRequestedAt&&<p className="text-xs text-sky-300">CEK KODE diterima</p>}{b.status==='checked_in'&&<p className="text-xs text-emerald-400">SUDAH CHECK-IN</p>}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-white tabular-nums">
                      {formatRupiah(b.totalPrice)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-orange-300 tabular-nums">
                      {formatRupiah(b.commissionAmount ?? 0)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {settled ? (
                        <button
                          type="button"
                          onClick={() => onOpenTicket(b)}
                          className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                        >
                          <Ticket className="h-3.5 w-3.5" />
                          <span>Kode</span>
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-500">-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 1. MANAJEMEN RUTE SECTION
 * ========================================================================== */
function RoutesSection({
  overview,
  busy,
  onMutate,
}: {
  overview: AdminOverviewResponse;
  busy: boolean;
  onMutate: (url: string, method: 'POST' | 'PUT' | 'DELETE', body: unknown, msg: string) => Promise<unknown>;
}) {
  const [newOrigin, setNewOrigin] = useState('');
  const [newDest, setNewDest] = useState('');
  const [newStopsText, setNewStopsText] = useState('');
  const [newPrice, setNewPrice] = useState('45000');
  const [newBusId, setNewBusId] = useState(overview.buses[0]?.id || 'bus-m3car-01');
  const [createReturn, setCreateReturn] = useState(true);

  const [selectedRouteId, setSelectedRouteId] = useState(overview.routes[0]?.id || '');
  const selectedRoute =
    overview.routes.find((r) => r.id === selectedRouteId) ?? overview.routes[0];

  const [draft, setDraft] = useState<RouteDefinition | null>(selectedRoute ? { ...selectedRoute } : null);
  const [newStopInput, setNewStopInput] = useState('');
  const [newSchedTime, setNewSchedTime] = useState('15:00');
  const [newSchedLabel, setNewSchedLabel] = useState('15:00 WIB · Sore Awal');

  useEffect(() => {
    if (selectedRoute) {
      setDraft({
        ...selectedRoute,
        stops: [...selectedRoute.stops],
        schedules: selectedRoute.schedules.map((s) => ({ ...s })),
        segmentPrices: selectedRoute.segmentPrices.map((sp) => ({ ...sp })),
      });
    }
  }, [selectedRoute]);

  const handleAddRoute = async (e: FormEvent) => {
    e.preventDefault();
    const stops = newStopsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const fullStops =
      stops.length >= 2
        ? stops
        : [newOrigin.trim(), ...stops, newDest.trim()].filter(Boolean);

    const res = await onMutate(
      '/api/admin/routes',
      'POST',
      {
        origin: newOrigin.trim(),
        destination: newDest.trim(),
        stops: fullStops,
        basePrice: Number(newPrice) || 45000,
        busId: newBusId,
        createReturnRoute: createReturn,
      },
      `Rute ${newOrigin.trim()} → ${newDest.trim()} berhasil ditambahkan.`,
    );
    if (res) {
      setNewOrigin('');
      setNewDest('');
      setNewStopsText('');
    }
  };

  const moveStop = (index: number, delta: -1 | 1) => {
    if (!draft) return;
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= draft.stops.length) return;
    const copy = [...draft.stops];
    const [item] = copy.splice(index, 1);
    copy.splice(nextIndex, 0, item);
    setDraft({
      ...draft,
      stops: copy,
      origin: copy[0],
      destination: copy[copy.length - 1],
      name: `${copy[0]} → ${copy[copy.length - 1]}`,
    });
  };

  const removeStop = (index: number) => {
    if (!draft || draft.stops.length <= 2) return;
    const copy = draft.stops.filter((_, i) => i !== index);
    setDraft({
      ...draft,
      stops: copy,
      origin: copy[0],
      destination: copy[copy.length - 1],
      name: `${copy[0]} → ${copy[copy.length - 1]}`,
    });
  };

  const addStop = () => {
    if (!draft) return;
    const city = newStopInput.trim();
    if (!city) return;
    const copy = [...draft.stops];
    // Insert right before destination so destination stays terminal unless reordered
    copy.splice(Math.max(1, copy.length - 1), 0, city);
    setDraft({ ...draft, stops: copy });
    setNewStopInput('');
  };

  const addSchedule = () => {
    if (!draft || !/^\d{2}:\d{2}$/.test(newSchedTime)) return;
    if (draft.schedules.some((s) => s.time === newSchedTime)) return;
    const next: ScheduleSlot[] = [
      ...draft.schedules,
      { time: newSchedTime, label: newSchedLabel.trim() || `${newSchedTime} WIB`, active: true },
    ].sort((a, b) => a.time.localeCompare(b.time));
    setDraft({ ...draft, schedules: next });
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      {/* Left: Route List + Add Route Form */}
      <div className="xl:col-span-5 space-y-5">
        <div className="rounded-2xl border border-white/10 bg-[#111827] p-4 space-y-3">
          <h2 className="font-display text-sm font-bold text-white">
            Daftar Rute Ekosistem ({overview.routes.length})
          </h2>
          <div className="space-y-2">
            {overview.routes.map((r) => {
              const isSelected = selectedRoute?.id === r.id;
              return (
                <div
                  key={r.id}
                  className={`rounded-xl border p-3 transition-colors ${
                    isSelected
                      ? 'border-orange-500 bg-orange-500/10'
                      : 'border-white/10 bg-slate-900/70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedRouteId(r.id)}
                      className="text-left flex-1 min-w-0"
                    >
                      <p className="font-display text-sm font-bold text-white truncate">{r.name}</p>
                      <p className="text-[11px] text-slate-400 truncate">
                        {r.stops.join(' → ')}
                      </p>
                      <p className="mt-1 text-[11px] text-slate-300 tabular-nums">
                        {formatRupiah(r.basePrice)} · {r.directionType === 'outbound' ? 'Arah Pergi' : 'Arah Pulang'} ·{' '}
                        <span className={r.active ? 'text-emerald-400' : 'text-red-400'}>
                          {r.active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </p>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        onMutate(
                          `/api/admin/routes/${encodeURIComponent(r.id)}`,
                          'PUT',
                          { active: !r.active },
                          `Rute ${r.name} ${!r.active ? 'diaktifkan' : 'dinonaktifkan'}.`,
                        )
                      }
                      className={`min-h-[34px] shrink-0 rounded-lg px-2.5 text-[11px] font-semibold ${
                        r.active
                          ? 'bg-emerald-600/25 text-emerald-300 hover:bg-emerald-600/40'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {r.active ? 'Aktif' : 'Nonaktif'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Add New Route Form */}
        <form
          onSubmit={handleAddRoute}
          className="rounded-2xl border border-white/10 bg-[#111827] p-4 space-y-3"
        >
          <h3 className="font-display text-sm font-bold text-white flex items-center gap-1.5">
            <Plus className="h-4 w-4 text-orange-400" />
            <span>Tambah Rute Baru</span>
          </h3>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Kota Asal</label>
              <input
                type="text"
                required
                value={newOrigin}
                onChange={(e) => setNewOrigin(e.target.value)}
                placeholder="Misal: Labuan"
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Kota Tujuan</label>
              <input
                type="text"
                required
                value={newDest}
                onChange={(e) => setNewDest(e.target.value)}
                placeholder="Misal: Merak"
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">
              Daftar Kota Pemberhentian (pisahkan koma)
            </label>
            <input
              type="text"
              value={newStopsText}
              onChange={(e) => setNewStopsText(e.target.value)}
              placeholder="Contoh: Pandeglang, Serang, Cilegon"
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
            />
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Tarif Dasar (Rp)</label>
              <input
                type="number"
                min={0}
                step={1000}
                value={newPrice}
                onChange={(e) => setNewPrice(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums focus:border-orange-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Unit Bus</label>
              <select
                value={newBusId}
                onChange={(e) => setNewBusId(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              >
                {overview.buses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={createReturn}
              onChange={(e) => setCreateReturn(e.target.checked)}
              className="h-4 w-4 accent-orange-500"
            />
            <span>Buat otomatis rute arah pulang (⇅) dengan urutan kota dibalik</span>
          </label>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[42px] w-full rounded-xl bg-orange-500 text-xs font-bold text-slate-950 hover:bg-orange-400 disabled:opacity-60"
          >
            Simpan Rute Baru
          </button>
        </form>
      </div>

      {/* Right: Selected Route Full Editor */}
      {draft && (
        <div className="xl:col-span-7 rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <p className="text-xs text-slate-400">Edit Rute & Jalur Kota</p>
              <h3 className="font-display text-lg font-bold text-white">{draft.name}</h3>
            </div>
            <div className="flex items-center gap-2">
              {overview.routes.length > 1 && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onMutate(
                      `/api/admin/routes/${encodeURIComponent(draft.id)}`,
                      'DELETE',
                      undefined,
                      `Rute ${draft.name} dihapus.`,
                    )
                  }
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-red-500/40 bg-red-600/20 px-3 text-xs font-semibold text-red-300 hover:bg-red-600/35"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Hapus Rute</span>
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onMutate(
                    `/api/admin/routes/${encodeURIComponent(draft.id)}`,
                    'PUT',
                    draft,
                    `Perubahan rute ${draft.name} disimpan ke database.`,
                  )
                }
                className="min-h-[38px] rounded-xl bg-orange-500 px-4 text-xs font-bold text-slate-950 hover:bg-orange-400 disabled:opacity-60"
              >
                Simpan Perubahan Rute
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">Nama Rute</label>
              <input
                type="text"
                value={draft.name}
                onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Kota Asal</label>
              <input
                type="text"
                value={draft.origin}
                onChange={(e) => {
                  const val = e.target.value;
                  const nextStops = [...draft.stops];
                  nextStops[0] = val;
                  setDraft({ ...draft, origin: val, stops: nextStops });
                }}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Kota Tujuan</label>
              <input
                type="text"
                value={draft.destination}
                onChange={(e) => {
                  const val = e.target.value;
                  const nextStops = [...draft.stops];
                  nextStops[nextStops.length - 1] = val;
                  setDraft({ ...draft, destination: val, stops: nextStops });
                }}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs text-slate-300 mb-1">Arah Perjalanan</label>
              <select
                value={draft.directionType}
                onChange={(e) =>
                  setDraft({ ...draft, directionType: e.target.value as 'outbound' | 'return' })
                }
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              >
                <option value="outbound">Arah Pergi</option>
                <option value="return">Arah Pulang</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Pasangan Tukar Arah (⇅)</label>
              <select
                value={draft.pairedRouteId || ''}
                onChange={(e) => setDraft({ ...draft, pairedRouteId: e.target.value || undefined })}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              >
                <option value="">-- Otomatis --</option>
                {overview.routes
                  .filter((r) => r.id !== draft.id)
                  .map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Armada Bus Bertugas</label>
              <select
                value={draft.busId}
                onChange={(e) => setDraft({ ...draft, busId: e.target.value })}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              >
                {overview.buses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.seatCount} kursi · {b.seatLayout})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Ordered Stops Editor */}
          <div className="border-t border-white/10 pt-4 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-semibold text-white">
                Urutan Kota Pemberhentian ({draft.stops.length} titik)
              </p>
              <span className="text-[11px] text-slate-400">
                Ubah urutan dengan panah ↑ / ↓
              </span>
            </div>
            <div className="space-y-1.5">
              {draft.stops.map((city, idx) => (
                <div
                  key={`${draft.id}-stop-${idx}`}
                  className="flex items-center gap-2 rounded-xl border border-white/10 bg-slate-900 px-3 py-2"
                >
                  <span className="w-6 font-mono text-xs text-slate-400 tabular-nums">
                    {idx + 1}.
                  </span>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => {
                      const copy = [...draft.stops];
                      copy[idx] = e.target.value;
                      setDraft({
                        ...draft,
                        stops: copy,
                        origin: copy[0],
                        destination: copy[copy.length - 1],
                      });
                    }}
                    className="flex-1 bg-transparent text-xs font-medium text-white focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveStop(idx, -1)}
                    aria-label="Naikkan urutan kota"
                    className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 disabled:opacity-30"
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === draft.stops.length - 1}
                    onClick={() => moveStop(idx, 1)}
                    aria-label="Turunkan urutan kota"
                    className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:bg-slate-700 disabled:opacity-30"
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={draft.stops.length <= 2}
                    onClick={() => removeStop(idx)}
                    aria-label="Hapus kota pemberhentian"
                    className="rounded-lg bg-red-600/20 p-1.5 text-red-300 hover:bg-red-600/35 disabled:opacity-30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newStopInput}
                onChange={(e) => setNewStopInput(e.target.value)}
                placeholder="Tambah kota pemberhentian baru..."
                className="min-h-[38px] flex-1 rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={addStop}
                className="min-h-[38px] rounded-xl bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700"
              >
                + Tambah Kota
              </button>
            </div>
          </div>

          {/* Route Schedules & Trip Info */}
          <div className="border-t border-white/10 pt-4 space-y-3">
            <p className="text-xs font-semibold text-white">Jadwal Keberangkatan Rute Ini</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {draft.schedules.map((s) => (
                <div
                  key={s.time}
                  className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-900 px-3 py-2"
                >
                  <label className="flex items-center gap-2 text-xs text-white cursor-pointer">
                    <input
                      type="checkbox"
                      checked={s.active}
                      onChange={() => {
                        setDraft({
                          ...draft,
                          schedules: draft.schedules.map((item) =>
                            item.time === s.time ? { ...item, active: !item.active } : item,
                          ),
                        });
                      }}
                      className="h-4 w-4 accent-orange-500"
                    />
                    <span className="tabular-nums">{s.label}</span>
                  </label>
                  {draft.schedules.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setDraft({
                          ...draft,
                          schedules: draft.schedules.filter((item) => item.time !== s.time),
                        })
                      }
                      className="text-red-400 hover:text-red-300"
                      aria-label={`Hapus jam ${s.time}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                type="time"
                value={newSchedTime}
                onChange={(e) => setNewSchedTime(e.target.value)}
                className="min-h-[38px] rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums focus:border-orange-500 focus:outline-none"
              />
              <input
                type="text"
                value={newSchedLabel}
                onChange={(e) => setNewSchedLabel(e.target.value)}
                placeholder="Label (misal: 15:00 WIB · Sore)"
                className="min-h-[38px] flex-1 rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={addSchedule}
                className="min-h-[38px] rounded-xl bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700"
              >
                + Tambah Jam
              </button>
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1">Informasi Perjalanan</label>
              <textarea
                rows={2}
                value={draft.tripInfo}
                onChange={(e) => setDraft({ ...draft, tripInfo: e.target.value })}
                className="w-full rounded-xl border border-white/15 bg-slate-900 p-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 2. MANAJEMEN BUS SECTION
 * ========================================================================== */
function BusesSection({
  overview,
  busy,
  onMutate,
}: {
  overview: AdminOverviewResponse;
  busy: boolean;
  onMutate: (url: string, method: 'POST' | 'PUT' | 'DELETE', body: unknown, msg: string) => Promise<unknown>;
}) {
  const [name, setName] = useState('');
  const [codeNumber, setCodeNumber] = useState('');
  const [poName,setPoName]=useState('');
  const [vehicleCode,setVehicleCode]=useState('');
  const [busSchedules,setBusSchedules]=useState(DEFAULT_SCHEDULES);
  const [seatCount, setSeatCount] = useState('20');
  const [seatLayout, setSeatLayout] = useState<SeatLayoutType>('2-2');
  const [ownerBossId, setOwnerBossId] = useState(overview.bosses[0]?.id || '');
  const [conductorName, setConductorName] = useState('');
  const [conductorEmail, setConductorEmail] = useState('');
  const [conductorPhone, setConductorPhone] = useState('');

  const handleAddBus = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await onMutate(
      '/api/admin/buses',
      'POST',
      {
        name,
        codeNumber,
        poName,vehicleCode,
        seatCount: Number(seatCount) || 20,
        seatLayout,
        ownerBossId: ownerBossId || null,
        conductorName,
        conductorEmail: conductorEmail.trim().toLowerCase() || CENTRAL_ADMIN_EMAIL,
        conductorPhone,
        schedules: busSchedules,
      },
      `Armada ${name} berhasil ditambahkan.`,
    );
    if (ok) {
      setName('');
      setCodeNumber('');setPoName('');setVehicleCode('');setBusSchedules(DEFAULT_SCHEDULES);
      setConductorName('');
      setConductorEmail('');
      setConductorPhone('');
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      <form
        onSubmit={handleAddBus}
        className="xl:col-span-4 rounded-2xl border border-white/10 bg-[#111827] p-4 space-y-3 h-fit"
      >
        <h2 className="font-display text-sm font-bold text-white flex items-center gap-1.5">
          <Plus className="h-4 w-4 text-orange-400" />
          <span>Tambah Unit Bus Baru</span>
        </h2>
        <label className="block text-xs text-slate-300">Nama PO<input className="w-full rounded-lg bg-slate-900 border border-white/15 p-2 text-white" value={poName} onChange={e=>setPoName(e.target.value)} placeholder="Asli Prima"/></label>
        <label className="block text-xs text-slate-300">Kode PO / kendaraan<input className="w-full rounded-lg bg-slate-900 border border-white/15 p-2 text-white" value={vehicleCode} onChange={e=>setVehicleCode(e.target.value)} placeholder="AP.128"/></label>
        <div>
          <label className="block text-[11px] text-slate-300 mb-1">Nama Bus</label>
          <input
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Misal: M3CAR Executive 02"
            className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-300 mb-1">Nomor / Plat Bus</label>
          <input
            type="text"
            required
            value={codeNumber}
            onChange={(e) => setCodeNumber(e.target.value)}
            placeholder="Misal: M3C-02 · A 9012 KL"
            className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Jumlah Kursi</label>
            <input
              type="number"
              min={8}
              max={44}
              value={seatCount}
              onChange={(e) => setSeatCount(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums focus:border-orange-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Susunan Kursi</label>
            <select
              value={seatLayout}
              onChange={(e) => setSeatLayout(e.target.value as SeatLayoutType)}
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
            >
              <option value="2-2">2-2 (Eksekutif)</option>
              <option value="2-1">2-1 (VIP)</option>
              <option value="1-2">1-2 (Super VIP)</option>
            </select>
          </div>
        </div>
        <div>
          <label className="block text-[11px] text-slate-300 mb-1">Pemilik (Bos Bus)</label>
          <select
            value={ownerBossId}
            onChange={(e) => setOwnerBossId(e.target.value)}
            className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
          >
            <option value="">Tanpa Pemilik</option>
            {overview.bosses.map((boss) => (
              <option key={boss.id} value={boss.id}>
                {boss.name} ({boss.companyLabel})
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Nama Kondektur</label>
            <input
              type="text"
              value={conductorName}
              onChange={(e) => setConductorName(e.target.value)}
              placeholder="Nama petugas"
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">No. HP Kondektur</label>
            <input
              type="tel"
              value={conductorPhone}
              onChange={(e) => setConductorPhone(e.target.value)}
              placeholder="08..."
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums focus:border-orange-500 focus:outline-none"
            />
          </div>
        </div>
        <div>
          <label className="block text-[11px] text-slate-300 mb-1">Email Google Kondektur (Login)</label>
          <input
            type="email"
            value={conductorEmail}
            onChange={(e) => setConductorEmail(e.target.value)}
            placeholder="kondektur@gmail.com"
            className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
          />
        </div>
        <div className="space-y-2"><p className="text-xs text-slate-300">Jam keberangkatan (WIB)</p>{busSchedules.map((s,i)=><div key={i} className="flex gap-2 items-center"><input type="time" required value={s.time} className="bg-slate-900 text-white rounded p-2" onChange={e=>setBusSchedules(old=>old.map((v,j)=>j===i?{...v,time:e.target.value,label:e.target.value+' WIB'}:v))}/><label className="text-xs"><input type="checkbox" checked={s.active} onChange={e=>setBusSchedules(old=>old.map((v,j)=>j===i?{...v,active:e.target.checked}:v))}/> Aktif</label></div>)}</div>
        <button
          type="submit"
          disabled={busy}
          className="min-h-[42px] w-full rounded-xl bg-orange-500 text-xs font-bold text-slate-950 hover:bg-orange-400 disabled:opacity-60"
        >
          Simpan Unit Bus
        </button>
      </form>

      <div className="xl:col-span-8 space-y-4">
        {overview.buses.map((bus) => (
          <BusUnitCard
            key={bus.id}
            bus={bus}
            bosses={overview.bosses}
            canDelete={overview.buses.length > 1}
            busy={busy}
            onMutate={onMutate}
          />
        ))}
      </div>
    </div>
  );
}

function BusUnitCard({
  bus,
  bosses,
  canDelete,
  busy,
  onMutate,
}: {
  bus: BusUnit;
  bosses: BossAccount[];
  canDelete: boolean;
  busy: boolean;
  onMutate: (url: string, method: 'POST' | 'PUT' | 'DELETE', body: unknown, msg: string) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<BusUnit>(bus);
  const [walletDir, setWalletDir] = useState<'credit' | 'debit'>('credit');
  const [walletAmount, setWalletAmount] = useState('100000');
  const [walletDesc, setWalletDesc] = useState('');

  useEffect(() => {
    setDraft(bus);
  }, [bus]);

  return (
    <div className="rounded-2xl border border-white/10 bg-[#111827] p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
        <div>
          <h3 className="font-display text-base font-bold text-white">{draft.name}</h3>
          <p className="text-xs text-slate-300">Berangkat: {draft.schedules.filter(s=>s.active).map(s=>s.time).join(', ')} WIB</p>
          <p className="text-xs text-slate-400 tabular-nums">
            {draft.poName||'-'} · {draft.vehicleCode||draft.codeNumber} · {draft.seatCount} Kursi ({draft.seatLayout}) ·{' '}
            <span className="font-mono font-semibold text-emerald-400">
              Saldo: {formatRupiah(bus.walletBalance ?? 0)}
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canDelete && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                onMutate(
                  `/api/admin/buses/${encodeURIComponent(bus.id)}`,
                  'DELETE',
                  undefined,
                  `Unit bus ${bus.name} dihapus.`,
                )
              }
              className="rounded-lg border border-red-500/40 bg-red-600/20 px-3 py-1.5 text-xs font-semibold text-red-300"
            >
              Hapus
            </button>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              onMutate(
                `/api/admin/buses/${encodeURIComponent(bus.id)}`,
                'PUT',
                draft,
                `Data armada ${draft.name} diperbarui.`,
              )
            }
            className="rounded-lg bg-orange-500 px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-orange-400"
          >
            Simpan Bus
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <label className="block text-xs text-slate-400">Nama PO<input className="w-full rounded-lg border border-white/15 bg-slate-900 p-2 text-white" value={draft.poName||''} onChange={e=>setDraft({...draft,poName:e.target.value})}/></label>
        <label className="block text-xs text-slate-400">Kode PO / kendaraan<input className="w-full rounded-lg border border-white/15 bg-slate-900 p-2 text-white" value={draft.vehicleCode||''} onChange={e=>setDraft({...draft,vehicleCode:e.target.value})}/></label>
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Nama Bus</label>
          <input
            type="text"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Nomor / Plat</label>
          <input
            type="text"
            value={draft.codeNumber}
            onChange={(e) => setDraft({ ...draft, codeNumber: e.target.value })}
            className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Kursi</label>
            <input
              type="number"
              min={8}
              max={44}
              value={draft.seatCount}
              onChange={(e) => setDraft({ ...draft, seatCount: Number(e.target.value) || 20 })}
              className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 text-xs text-white tabular-nums focus:border-orange-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Susunan</label>
            <select
              value={draft.seatLayout}
              onChange={(e) => setDraft({ ...draft, seatLayout: e.target.value as SeatLayoutType })}
              className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-2 text-xs text-white focus:border-orange-500 focus:outline-none"
            >
              <option value="2-2">2-2</option>
              <option value="2-1">2-1</option>
              <option value="1-2">1-2</option>
            </select>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Pemilik (Bos Bus)</label>
          <select
            value={draft.ownerBossId || ''}
            onChange={(e) => setDraft({ ...draft, ownerBossId: e.target.value || null })}
            className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
          >
            <option value="">Tanpa Pemilik</option>
            {bosses.map((boss) => (
              <option key={boss.id} value={boss.id}>
                {boss.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Kondektur</label>
          <input
            type="text"
            value={draft.conductorName}
            onChange={(e) => setDraft({ ...draft, conductorName: e.target.value })}
            className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">Email Google Kondektur</label>
          <input
            type="email"
            value={draft.conductorEmail || ''}
            onChange={(e) => setDraft({ ...draft, conductorEmail: e.target.value })}
            placeholder="kondektur@gmail.com"
            className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[11px] text-slate-400 mb-1">WA Kondektur</label>
          <input
            type="tel"
            value={draft.conductorPhone}
            onChange={(e) => setDraft({ ...draft, conductorPhone: e.target.value })}
            className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums focus:border-orange-500 focus:outline-none"
          />
        </div>
      </div>

      <div className="space-y-2"><p className="text-xs text-slate-300">Jam keberangkatan (WIB)</p>{draft.schedules.map((s,i)=><div key={i} className="flex gap-2 items-center"><input type="time" value={s.time} className="bg-slate-900 text-white rounded p-2" onChange={e=>setDraft(old=>({...old,schedules:old.schedules.map((v,j)=>j===i?{...v,time:e.target.value,label:e.target.value+' WIB'}:v)}))}/><label className="text-xs"><input type="checkbox" checked={s.active} onChange={e=>setDraft(old=>({...old,schedules:old.schedules.map((v,j)=>j===i?{...v,active:e.target.checked}:v)}))}/> Aktif</label></div>)}</div>

      {/* Per-Bus Wallet Adjustment Control */}
      <div className="border-t border-white/10 pt-3 flex flex-wrap items-end gap-2">
        <div className="w-full sm:w-32">
          <label className="block text-[10px] text-slate-400 mb-1">Aksi Saldo Unit</label>
          <select
            value={walletDir}
            onChange={(e) => setWalletDir(e.target.value === 'debit' ? 'debit' : 'credit')}
            className="min-h-[36px] w-full rounded-lg border border-white/15 bg-slate-900 px-2 text-xs text-white"
          >
            <option value="credit">+ Tambah Saldo</option>
            <option value="debit">- Potong Saldo</option>
          </select>
        </div>
        <div className="w-full sm:w-36">
          <label className="block text-[10px] text-slate-400 mb-1">Nominal (Rp)</label>
          <input
            type="number"
            min={1000}
            step={1000}
            value={walletAmount}
            onChange={(e) => setWalletAmount(e.target.value)}
            className="min-h-[36px] w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 text-xs text-white tabular-nums font-mono"
          />
        </div>
        <div className="flex-1 min-w-[160px]">
          <label className="block text-[10px] text-slate-400 mb-1">Catatan Audit Penyesuaian</label>
          <input
            type="text"
            value={walletDesc}
            onChange={(e) => setWalletDesc(e.target.value)}
            placeholder="Misal: Koreksi setoran / pencairan armada"
            className="min-h-[36px] w-full rounded-lg border border-white/15 bg-slate-900 px-2.5 text-xs text-white"
          />
        </div>
        <button
          type="button"
          disabled={busy || walletDesc.trim().length < 3 || (Number(walletAmount) || 0) <= 0}
          onClick={async () => {
            const ok = await onMutate(
              `/api/admin/buses/${encodeURIComponent(bus.id)}/wallet-adjust`,
              'POST',
              {
                direction: walletDir,
                amount: Number(walletAmount) || 0,
                description: walletDesc.trim(),
              },
              `Saldo ${bus.name} berhasil disesuaikan (${walletDir === 'credit' ? '+' : '-'}${formatRupiah(Number(walletAmount) || 0)}).`,
            );
            if (ok) setWalletDesc('');
          }}
          className="min-h-[36px] rounded-lg bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
        >
          Terapkan Saldo
        </button>
      </div>
    </div>
  );
}

/* ============================================================================
 * 3. MANAJEMEN HARGA SECTION
 * ========================================================================== */
function PricingSection({
  overview,
  busy,
  onMutate,
}: {
  overview: AdminOverviewResponse;
  busy: boolean;
  onMutate: (url: string, method: 'POST' | 'PUT' | 'DELETE', body: unknown, msg: string) => Promise<unknown>;
}) {
  const [pricingDraft, setPricingDraft] = useState<PricingSettings>(overview.pricing);
  const [routePrices, setRoutePrices] = useState<Record<string, number>>(() => {
    const map: Record<string, number> = {};
    for (const r of overview.routes) map[r.id] = r.basePrice;
    return map;
  });

  const [segRouteId, setSegRouteId] = useState(overview.routes[0]?.id || '');
  const segRoute = overview.routes.find((r) => r.id === segRouteId) ?? overview.routes[0];
  const [fromStop, setFromStop] = useState(segRoute?.stops[0] || '');
  const [toStop, setToStop] = useState(segRoute?.stops[segRoute.stops.length - 1] || '');
  const [segPrice, setSegPrice] = useState('35000');

  useEffect(() => {
    setPricingDraft(overview.pricing);
    const map: Record<string, number> = {};
    for (const r of overview.routes) map[r.id] = r.basePrice;
    setRoutePrices(map);
  }, [overview.pricing, overview.routes]);

  useEffect(() => {
    if (segRoute) {
      setFromStop(segRoute.stops[0] || '');
      setToStop(segRoute.stops[segRoute.stops.length - 1] || '');
    }
  }, [segRoute]);

  const handleAddSegment = async (e: FormEvent) => {
    e.preventDefault();
    if (!segRoute || !fromStop || !toStop || fromStop === toStop) return;
    const filtered = segRoute.segmentPrices.filter(
      (s) => !(s.fromStop === fromStop && s.toStop === toStop),
    );
    const nextSegments = [
      ...filtered,
      { id: `SEG-${Date.now()}`, fromStop, toStop, price: Number(segPrice) || 0 },
    ];
    await onMutate(
      `/api/admin/routes/${encodeURIComponent(segRoute.id)}`,
      'PUT',
      { segmentPrices: nextSegments },
      `Tarif ${fromStop} → ${toStop} disimpan untuk rute ${segRoute.name}.`,
    );
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      {/* Left: Commission, Extra Fee & Base Route Fares */}
      <div className="xl:col-span-5 space-y-5">
        <div className="rounded-2xl border border-white/10 bg-[#111827] p-4 space-y-3">
          <h2 className="font-display text-sm font-bold text-white">
            Komisi M3CAR & Biaya Tambahan
          </h2>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Tipe Komisi</label>
              <select
                value={pricingDraft.m3carCommissionType}
                onChange={(e) =>
                  setPricingDraft({
                    ...pricingDraft,
                    m3carCommissionType: e.target.value as 'percent' | 'fixed',
                  })
                }
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              >
                <option value="percent">Persentase (%)</option>
                <option value="fixed">Nominal Tetap (Rp/Kursi)</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">
                Nilai Komisi ({pricingDraft.m3carCommissionType === 'percent' ? '%' : 'Rp'})
              </label>
              <input
                type="number"
                min={0}
                value={pricingDraft.m3carCommissionValue}
                onChange={(e) =>
                  setPricingDraft({
                    ...pricingDraft,
                    m3carCommissionValue: Number(e.target.value) || 0,
                  })
                }
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums focus:border-orange-500 focus:outline-none"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Nama Biaya Tambahan</label>
              <input
                type="text"
                value={pricingDraft.extraFeeName}
                onChange={(e) => setPricingDraft({ ...pricingDraft, extraFeeName: e.target.value })}
                placeholder="Biaya Layanan"
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Nominal Tambahan (Rp)</label>
              <input
                type="number"
                min={0}
                step={500}
                value={pricingDraft.extraFeeAmount}
                onChange={(e) =>
                  setPricingDraft({
                    ...pricingDraft,
                    extraFeeAmount: Number(e.target.value) || 0,
                  })
                }
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums focus:border-orange-500 focus:outline-none"
              />
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              onMutate(
                '/api/admin/pricing',
                'PUT',
                pricingDraft,
                'Komisi M3CAR dan biaya tambahan berhasil diperbarui.',
              )
            }
            className="min-h-[42px] w-full rounded-xl bg-orange-500 text-xs font-bold text-slate-950 hover:bg-orange-400"
          >
            Simpan Komisi & Biaya Tambahan
          </button>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[#111827] p-4 space-y-3">
          <h3 className="font-display text-sm font-bold text-white">Harga Tiket Dasar per Rute</h3>
          {overview.routes.map((r) => (
            <div
              key={r.id}
              className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-900 p-3"
            >
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-white truncate">{r.name}</p>
                <p className="text-[11px] text-slate-400 tabular-nums">
                  Saat ini: {formatRupiah(r.basePrice)}
                </p>
              </div>
              <input
                type="number"
                min={0}
                step={1000}
                value={routePrices[r.id] ?? r.basePrice}
                onChange={(e) =>
                  setRoutePrices({ ...routePrices, [r.id]: Number(e.target.value) || 0 })
                }
                className="min-h-[36px] w-28 rounded-lg border border-white/15 bg-slate-950 px-2.5 text-xs text-white tabular-nums focus:border-orange-500 focus:outline-none"
              />
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  onMutate(
                    `/api/admin/routes/${encodeURIComponent(r.id)}`,
                    'PUT',
                    { basePrice: routePrices[r.id] ?? r.basePrice },
                    `Tarif rute ${r.name} diubah ke ${formatRupiah(routePrices[r.id] ?? r.basePrice)}.`,
                  )
                }
                className="min-h-[36px] rounded-lg bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700"
              >
                Simpan
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Right: City-to-City Boarding/Alighting Segment Pricing */}
      {segRoute && (
        <div className="xl:col-span-7 rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <h3 className="font-display text-base font-bold text-white">
                Tarif Khusus Kota Naik & Turun
              </h3>
              <p className="text-xs text-slate-400">
                Pemesanan baru otomatis memakai tarif segmen jika cocok, atau tarif dasar rute
              </p>
            </div>
            <select
              value={segRoute.id}
              onChange={(e) => setSegRouteId(e.target.value)}
              className="min-h-[38px] rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
            >
              {overview.routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </div>

          <form onSubmit={handleAddSegment} className="grid grid-cols-1 sm:grid-cols-4 gap-2 items-end">
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Kota Naik</label>
              <select
                value={fromStop}
                onChange={(e) => setFromStop(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-2.5 text-xs text-white"
              >
                {segRoute.stops.slice(0, -1).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Kota Turun</label>
              <select
                value={toStop}
                onChange={(e) => setToStop(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-2.5 text-xs text-white"
              >
                {segRoute.stops.slice(1).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Harga Segmen (Rp)</label>
              <input
                type="number"
                min={0}
                step={1000}
                value={segPrice}
                onChange={(e) => setSegPrice(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums"
              />
            </div>
            <button
              type="submit"
              disabled={busy}
              className="min-h-[40px] rounded-xl bg-orange-500 px-3 text-xs font-bold text-slate-950 hover:bg-orange-400"
            >
              + Atur Tarif Segmen
            </button>
          </form>

          <div className="space-y-2 pt-2">
            {segRoute.segmentPrices.length === 0 ? (
              <p className="rounded-xl border border-white/10 bg-slate-900/60 p-4 text-center text-xs text-slate-400">
                Belum ada tarif segmen khusus untuk {segRoute.name}. Seluruh perjalanan memakai tarif dasar {formatRupiah(segRoute.basePrice)}.
              </p>
            ) : (
              segRoute.segmentPrices.map((sp) => (
                <div
                  key={sp.id}
                  className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-900 px-3.5 py-2.5 text-xs"
                >
                  <div>
                    <span className="font-semibold text-white">{sp.fromStop}</span>
                    <span className="mx-2 text-orange-400">→</span>
                    <span className="font-semibold text-white">{sp.toStop}</span>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono font-bold text-orange-400 tabular-nums">
                      {formatRupiah(sp.price)}
                    </span>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        onMutate(
                          `/api/admin/routes/${encodeURIComponent(segRoute.id)}`,
                          'PUT',
                          {
                            segmentPrices: segRoute.segmentPrices.filter((item) => item.id !== sp.id),
                          },
                          `Tarif segmen ${sp.fromStop} → ${sp.toStop} dihapus.`,
                        )
                      }
                      className="text-red-400 hover:text-red-300"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 4. MANAJEMEN BOS BUS SECTION
 * ========================================================================== */
function BossesSection({
  overview,
  busy,
  onMutate,
  onOpenTicket,
}: {
  overview: AdminOverviewResponse;
  busy: boolean;
  onMutate: (url: string, method: 'POST' | 'PUT' | 'DELETE', body: unknown, msg: string) => Promise<unknown>;
  onOpenTicket: (b: BookingRecord) => void;
}) {
  const [name, setName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [contact, setContact] = useState('');
  const [companyLabel, setCompanyLabel] = useState('');

  const handleAddBoss = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await onMutate(
      '/api/admin/bosses',
      'POST',
      { name, ownerEmail, contact, companyLabel },
      `Akun bos ${name} berhasil ditambahkan.`,
    );
    if (ok) {
      setName('');
      setOwnerEmail('');
      setContact('');
      setCompanyLabel('');
    }
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <form
          onSubmit={handleAddBoss}
          className="xl:col-span-4 rounded-2xl border border-white/10 bg-[#111827] p-4 space-y-3 h-fit"
        >
          <h2 className="font-display text-sm font-bold text-white flex items-center gap-1.5">
            <Plus className="h-4 w-4 text-orange-400" />
            <span>Tambah Akun Bos Bus</span>
          </h2>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Nama Pemilik / Bos</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Misal: H. Ahmad Fauzi"
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Email Google Bos (Login BOS.M3CAR.ID)</label>
            <input
              type="email"
              required
              value={ownerEmail}
              onChange={(e) => setOwnerEmail(e.target.value)}
              placeholder="pemilikbus@gmail.com"
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">No. HP / WhatsApp</label>
            <input
              type="text"
              value={contact}
              onChange={(e) => setContact(e.target.value)}
              placeholder="0812..."
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Label Armada (Internal Admin)</label>
            <input
              type="text"
              value={companyLabel}
              onChange={(e) => setCompanyLabel(e.target.value)}
              placeholder="Grup Armada Barat"
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[42px] w-full rounded-xl bg-orange-500 text-xs font-bold text-slate-950 hover:bg-orange-400"
          >
            Tambah Akun Bos
          </button>
        </form>

        {/* Boss Accounts & Permissions + Net Balances */}
        <div className="xl:col-span-8 space-y-3">
          {overview.bosses.map((boss) => {
            const summary = overview.bossSummaries.find((s) => s.bossId === boss.id);
            return (
              <div
                key={boss.id}
                className="rounded-2xl border border-white/10 bg-[#111827] p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/10 pb-3">
                  <div>
                    <h3 className="font-display text-base font-bold text-white">{boss.name}</h3>
                    <p className="text-xs text-slate-400">
                      <span className="font-mono text-orange-300">{boss.ownerEmail}</span> · {boss.companyLabel} · {boss.contact || 'Tanpa kontak'} ·{' '}
                      <span className={boss.active ? 'text-emerald-400' : 'text-red-400'}>
                        {boss.active ? 'Aktif' : 'Nonaktif'}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        onMutate(
                          `/api/admin/bosses/${encodeURIComponent(boss.id)}`,
                          'PUT',
                          { active: !boss.active },
                          `Akun bos ${boss.name} ${!boss.active ? 'diaktifkan' : 'dinonaktifkan'}.`,
                        )
                      }
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                        boss.active
                          ? 'bg-emerald-600/25 text-emerald-300'
                          : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {boss.active ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        onMutate(
                          `/api/admin/bosses/${encodeURIComponent(boss.id)}`,
                          'DELETE',
                          undefined,
                          `Akun bos ${boss.name} dihapus.`,
                        )
                      }
                      className="rounded-lg bg-red-600/20 px-2.5 py-1.5 text-xs font-semibold text-red-300"
                    >
                      Hapus
                    </button>
                  </div>
                </div>

                {/* Saldo & Transaksi */}
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                  <div>
                    <p className="text-slate-400">Armada & Tiket</p>
                    <p className="font-semibold text-white tabular-nums">
                      {summary?.busCount ?? 0} Bus · {summary?.bookingCount ?? 0} Trx
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">Dompet Bos</p>
                    <p className="font-mono font-semibold text-sky-300 tabular-nums">
                      {formatRupiah(boss.walletBalance ?? 0)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">Penjualan Kotor</p>
                    <p className="font-mono font-semibold text-white tabular-nums">
                      {formatRupiah(summary?.grossRevenue ?? 0)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">Komisi M3CAR</p>
                    <p className="font-mono font-semibold text-orange-400 tabular-nums">
                      {formatRupiah(summary?.commissionTotal ?? 0)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">Pendapatan Bersih</p>
                    <p className="font-mono font-bold text-emerald-400 tabular-nums">
                      {formatRupiah(summary?.netBalance ?? 0)}
                    </p>
                  </div>
                </div>

                {/* Granular Hak Akses */}
                <div className="border-t border-white/10 pt-3">
                  <p className="text-[11px] font-medium text-slate-400 mb-2">Hak Akses Akun Bos:</p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                    {(
                      [
                        ['canViewManifest', 'Lihat Manifest'],
                        ['canManageBusSchedule', 'Atur Jadwal Bus'],
                        ['canAdjustPromo', 'Atur Promo'],
                        ['canExportFinance', 'Ekspor Keuangan'],
                      ] as const
                    ).map(([permKey, label]) => (
                      <label
                        key={permKey}
                        className="flex items-center gap-2 rounded-lg border border-white/10 bg-slate-900 px-2.5 py-1.5 text-slate-200 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={boss.permissions[permKey]}
                          disabled={busy}
                          onChange={() =>
                            onMutate(
                              `/api/admin/bosses/${encodeURIComponent(boss.id)}`,
                              'PUT',
                              {
                                permissions: {
                                  ...boss.permissions,
                                  [permKey]: !boss.permissions[permKey],
                                },
                              },
                              `Hak akses ${boss.name} diperbarui.`,
                            )
                          }
                          className="h-3.5 w-3.5 accent-orange-500"
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Full Bus Transactions Ledger */}
      <div className="rounded-2xl border border-white/10 bg-[#111827] overflow-hidden">
        <div className="border-b border-white/10 px-4 py-3">
          <h3 className="font-display text-sm font-bold text-white">
            Ledger Transaksi Seluruh Bus ({overview.recentBookings.length})
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 bg-slate-900/60 text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Bus</th>
                <th className="px-4 py-2.5">Kode & Rute</th>
                <th className="px-4 py-2.5 text-right">Bruto</th>
                <th className="px-4 py-2.5 text-right">Komisi</th>
                <th className="px-4 py-2.5 text-right">Bersih Bos</th>
                <th className="px-4 py-2.5 text-right">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {overview.recentBookings.map((b) => {
                const settled = isSettledTicket(b);
                return (
                  <tr key={b.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-2.5 text-slate-200">{b.busName || 'M3CAR Executive 01'}</td>
                    <td className="px-4 py-2.5">
                      <span className="font-mono text-orange-400">
                        {b.bookingCode || `Order ${b.id}`}
                      </span>{' '}
                      · <span className="text-white">{b.route}</span>{' '}
                      <span
                        className={`ml-1 inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${getPaymentBadgeClasses(
                          b.paymentStatus,
                        )}`}
                      >
                        {b.paymentStatus==='pending'?'BELUM BAYAR':b.paymentStatus==='paid'||b.paymentStatus==='recovered'?'SUDAH LUNAS':b.paymentStatus==='cancelled'?'DITOLAK / HANGUS':b.paymentStatus}
                      </span>
                      {b.arrivalRequestedAt&&<p className="text-xs text-sky-300">CEK KODE diterima</p>}{b.status==='checked_in'&&<p className="text-xs text-emerald-400">SUDAH CHECK-IN</p>}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-white">
                      {formatRupiah(b.totalPrice)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-orange-300">
                      {formatRupiah(b.commissionAmount ?? 0)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-emerald-400">
                      {formatRupiah(b.netBusRevenue ?? b.totalPrice)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {settled ? (
                        <button
                          type="button"
                          onClick={() => onOpenTicket(b)}
                          className="rounded-lg bg-slate-800 px-2 py-1 text-[11px] font-semibold text-slate-200"
                        >
                          Lihat
                        </button>
                      ) : (
                        <span className="text-[11px] text-slate-500">Belum PAID</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Top-Up Verification Queue */}
      <div className="rounded-2xl border border-white/10 bg-[#111827] overflow-hidden">
        <div className="border-b border-white/10 px-4 py-3 flex items-center justify-between gap-2">
          <div>
            <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
              <Wallet className="h-4 w-4 text-emerald-400" />
              <span>Antrean Verifikasi Isi Saldo (Top-Up) Armada ({overview.bossTopups.length})</span>
            </h3>
            <p className="text-xs text-slate-400">
              Saldo bus hanya bertambah setelah pembayaran diverifikasi Gateway Midtrans atau disetujui Admin
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 bg-slate-900/60 text-slate-400">
              <tr>
                <th className="px-4 py-2.5">ID & Waktu</th>
                <th className="px-4 py-2.5">Mitra & Unit Bus</th>
                <th className="px-4 py-2.5">Metode & Ref</th>
                <th className="px-4 py-2.5 text-right">Nominal</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5 text-right">Tindakan Admin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {overview.bossTopups.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-slate-400">
                    Belum ada permintaan top-up saldo dari mitra Bos Bus.
                  </td>
                </tr>
              ) : (
                overview.bossTopups.map((t) => (
                  <tr key={t.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-2.5 font-mono">
                      <p className="text-orange-300 font-semibold">{t.id}</p>
                      <p className="text-[10px] text-slate-400">
                        {new Date(t.createdAt).toLocaleString('id-ID')}
                      </p>
                    </td>
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-white">{t.busName || '-'}</p>
                      <p className="text-[11px] text-slate-400">{t.ownerEmail}</p>
                    </td>
                    <td className="px-4 py-2.5">
                      <p className="text-slate-200">{t.method}</p>
                      <p className="text-[10px] font-mono text-slate-400">
                        {t.payerReference ? `Ref: ${t.payerReference}` : t.note || '-'}
                      </p>
                      {t.proofDataUrl ? (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-orange-300 font-bold">Lihat bukti bayar</summary>
                          <img src={t.proofDataUrl} alt={`Bukti ${t.id}`} className="mt-2 w-72 max-w-none rounded border border-white/15 object-contain" />
                        </details>
                      ) : <p className="text-amber-300">Belum kirim bukti</p>}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-400 tabular-nums whitespace-nowrap">
                      {formatRupiah(t.amount)}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                          t.status === 'paid'
                            ? 'bg-emerald-500/20 text-emerald-300'
                            : t.status === 'pending'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-red-500/20 text-red-300'
                        }`}
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {t.status === 'pending' ? (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={busy || !t.proofDataUrl || !t.proofSubmittedAt || !t.payerReference}
                            onClick={() => {
                              if (!window.confirm('Pastikan dana ' + formatRupiah(t.amount) + ' benar-benar diterima untuk top-up ' + t.id + '. Sahkan saldo?')) return;
                              void onMutate(
                                `/api/admin/topups/${encodeURIComponent(t.id)}/verify`,
                                'POST',
                                { decision: 'paid', note: 'Disetujui Admin setelah pengecekan mutasi' },
                                `Top-up ${t.id} disetujui (PAID) dan saldo bus ditambah.`,
                              );
                            }}
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-emerald-600 px-2.5 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-40"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            <span>Setujui PAID</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              onMutate(
                                `/api/admin/topups/${encodeURIComponent(t.id)}/verify`,
                                'POST',
                                { decision: 'failed', reason: 'Bukti tidak valid atau dana tidak masuk' },
                                `Top-up ${t.id} ditolak.`,
                              )
                            }
                            className="inline-flex min-h-[32px] items-center gap-1 rounded-lg bg-red-600/25 px-2.5 text-[11px] font-semibold text-red-200 hover:bg-red-600/40"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            <span>Tolak</span>
                          </button>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          {t.verifiedBy || 'Selesai'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Global Bus Wallet Ledger */}
      <div className="rounded-2xl border border-white/10 bg-[#111827] overflow-hidden">
        <div className="border-b border-white/10 px-4 py-3">
          <h3 className="font-display text-sm font-bold text-white">
            Buku Besar Mutasi Saldo Semua Armada ({overview.walletTransactions.length})
          </h3>
        </div>
        <div className="overflow-x-auto max-h-72">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 bg-slate-900/60 text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Waktu & Bus</th>
                <th className="px-4 py-2.5">Keterangan & Aktor</th>
                <th className="px-4 py-2.5 text-right">Mutasi</th>
                <th className="px-4 py-2.5 text-right">Saldo Akhir</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {overview.walletTransactions.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-6 text-center text-slate-400">
                    Belum ada mutasi saldo yang tercatat.
                  </td>
                </tr>
              ) : (
                overview.walletTransactions.slice(0, 60).map((wt) => (
                  <tr key={wt.id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-2.5">
                      <p className="font-semibold text-white">{wt.busName || wt.busId}</p>
                      <p className="text-[10px] font-mono text-slate-400">
                        {new Date(wt.createdAt).toLocaleString('id-ID')}
                      </p>
                    </td>
                    <td className="px-4 py-2.5">
                      <p className="text-slate-200">{wt.description}</p>
                      <p className="text-[10px] font-mono text-slate-400">
                        {wt.type} · {wt.actor}
                      </p>
                    </td>
                    <td
                      className={`px-4 py-2.5 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                        wt.direction === 'credit' ? 'text-emerald-400' : 'text-orange-300'
                      }`}
                    >
                      {wt.direction === 'credit' ? '+' : '-'}
                      {formatRupiah(wt.amount)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono tabular-nums text-white whitespace-nowrap">
                      {formatRupiah(wt.balanceAfter)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 5. PENGATURAN UMUM & KETERSEDIAAN KURSI SECTION
 * ========================================================================== */
function SettingsSection({
  overview,
  busy,
  onMutate,
}: {
  overview: AdminOverviewResponse;
  busy: boolean;
  onMutate: (url: string, method: 'POST' | 'PUT' | 'DELETE', body: unknown, msg: string) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<GeneralSettings>(overview.generalSettings);
  const [blockRouteId, setBlockRouteId] = useState(overview.routes[0]?.id || '');
  const [blockDate, setBlockDate] = useState('*');
  const [blockTime, setBlockTime] = useState('*');
  const [blockSeatsInput, setBlockSeatsInput] = useState('');
  const [blockReason, setBlockReason] = useState('Kursi cadangan operasional');

  useEffect(() => {
    setDraft(overview.generalSettings);
  }, [overview.generalSettings]);

  const handleAddBlock = async (e: FormEvent) => {
    e.preventDefault();
    const nums = blockSeatsInput
      .split(',')
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 44);
    if (nums.length === 0) return;

    const ok = await onMutate(
      '/api/admin/seat-blocks',
      'POST',
      {
        routeId: blockRouteId,
        date: blockDate || '*',
        departureTime: blockTime || '*',
        seatNumbers: nums,
        reason: blockReason,
      },
      `Kursi ${nums.join(', ')} berhasil ditutup sementara.`,
    );
    if (ok) setBlockSeatsInput('');
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      <div className="xl:col-span-6 rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4">
        <h2 className="font-display text-base font-bold text-white">
          Kebijakan Pemesanan & Informasi Perjalanan
        </h2>
        <div>
          <label className="block text-xs text-slate-300 mb-1">
            Informasi Perjalanan Umum (Tampil di Dashboard Penumpang)
          </label>
          <textarea
            rows={3}
            value={draft.tripAnnouncement}
            onChange={(e) => setDraft({ ...draft, tripAnnouncement: e.target.value })}
            className="w-full rounded-xl border border-white/15 bg-slate-900 p-3 text-xs text-white focus:border-orange-500 focus:outline-none"
          />
        </div>

        <div className="space-y-2.5">
          <label className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-900 px-3.5 py-2.5 text-xs text-white cursor-pointer">
            <span>Aktifkan Pemesanan Penumpang Online</span>
            <input
              type="checkbox"
              checked={draft.bookingEnabled}
              onChange={(e) => setDraft({ ...draft, bookingEnabled: e.target.checked })}
              className="h-4 w-4 accent-orange-500"
            />
          </label>
          <label className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-900 px-3.5 py-2.5 text-xs text-white cursor-pointer">
            <span>Izinkan Pemesanan Hari yang Sama</span>
            <input
              type="checkbox"
              checked={draft.allowSameDayBooking}
              onChange={(e) => setDraft({ ...draft, allowSameDayBooking: e.target.checked })}
              className="h-4 w-4 accent-orange-500"
            />
          </label>
          <label className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-900 px-3.5 py-2.5 text-xs text-white cursor-pointer">
            <span>Wajib Validasi Format Nomor WhatsApp</span>
            <input
              type="checkbox"
              checked={draft.requireWhatsappValidation}
              onChange={(e) => setDraft({ ...draft, requireWhatsappValidation: e.target.checked })}
              className="h-4 w-4 accent-orange-500"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-slate-300 mb-1">Maks. Kursi per Transaksi</label>
            <input
              type="number"
              min={1}
              max={20}
              value={draft.maxSeatsPerBooking}
              onChange={(e) =>
                setDraft({ ...draft, maxSeatsPerBooking: Number(e.target.value) || 6 })
              }
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-300 mb-1">Tarif Fallback Sistem (Rp)</label>
            <input
              type="number"
              min={0}
              step={1000}
              value={draft.defaultPriceFallback}
              onChange={(e) =>
                setDraft({ ...draft, defaultPriceFallback: Number(e.target.value) || 45000 })
              }
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums"
            />
          </div>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() =>
            onMutate(
              '/api/admin/settings',
              'PUT',
              draft,
              'Kebijakan & pengaturan umum berhasil disimpan.',
            )
          }
          className="min-h-[44px] w-full rounded-xl bg-orange-500 text-xs font-bold text-slate-950 hover:bg-orange-400"
        >
          Simpan Pengaturan Umum
        </button>
      </div>

      {/* Seat Availability / Block Rules */}
      <div className="xl:col-span-6 rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4">
        <div>
          <h3 className="font-display text-base font-bold text-white">
            Kendali Ketersediaan & Penutupan Kursi
          </h3>
          <p className="text-xs text-slate-400">
            Tutup atau buka kembali kursi tertentu secara langsung di kabin 3D penumpang & kondektur
          </p>
        </div>

        <form onSubmit={handleAddBlock} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Rute</label>
              <select
                value={blockRouteId}
                onChange={(e) => setBlockRouteId(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-2.5 text-xs text-white"
              >
                {overview.routes.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Tanggal (* = Semua)</label>
              <input
                type="text"
                value={blockDate}
                onChange={(e) => setBlockDate(e.target.value)}
                placeholder="* atau YYYY-MM-DD"
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-2.5 text-xs text-white tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Jam (* = Semua)</label>
              <input
                type="text"
                value={blockTime}
                onChange={(e) => setBlockTime(e.target.value)}
                placeholder="* atau 06:30"
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-2.5 text-xs text-white tabular-nums"
              />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">
                Nomor Kursi (pisahkan koma)
              </label>
              <input
                type="text"
                required
                value={blockSeatsInput}
                onChange={(e) => setBlockSeatsInput(e.target.value)}
                placeholder="Contoh: 19, 20"
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Alasan Penutupan</label>
              <input
                type="text"
                value={blockReason}
                onChange={(e) => setBlockReason(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white"
              />
            </div>
          </div>
          <button
            type="submit"
            disabled={busy}
            className="min-h-[42px] w-full rounded-xl bg-slate-800 px-4 text-xs font-semibold text-white hover:bg-slate-700"
          >
            Tutup Kursi Dipilih
          </button>
        </form>

        <div className="space-y-2 border-t border-white/10 pt-3">
          {overview.seatBlocks.length === 0 ? (
            <p className="text-xs text-slate-400">
              Tidak ada pembatasan kursi aktif. Semua kursi tersedia mengikuti status pemesanan.
            </p>
          ) : (
            overview.seatBlocks.map((rule) => (
              <div
                key={rule.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-900 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <p className="font-semibold text-white">
                    Kursi {rule.seatNumbers.join(', ')} · {rule.routeId}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Jadwal: {rule.date} ({rule.departureTime}) · {rule.reason}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onMutate(
                      `/api/admin/seat-blocks/${encodeURIComponent(rule.id)}`,
                      'DELETE',
                      undefined,
                      `Kursi ${rule.seatNumbers.join(', ')} dibuka kembali.`,
                    )
                  }
                  className="rounded-lg bg-emerald-600/20 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-600/35"
                >
                  Buka Kembali
                </button>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 6. MANAJEMEN QR PEMBAYARAN SECTION
 * ========================================================================== */
function QrManagementSection({
  token,
  overview,
  busy,
  onMutate,
  onToast,
}: {
  token: string;
  overview: AdminOverviewResponse;
  busy: boolean;
  onMutate: (url: string, method: 'POST' | 'PUT' | 'DELETE', body: unknown, msg: string) => Promise<unknown>;
  onToast: (t: { type: 'ok' | 'err'; text: string } | null) => void;
}) {
  const [label, setLabel] = useState('');
  const [qrPayload, setQrPayload] = useState('');
  const [sourceType, setSourceType] = useState<'manual' | 'camera' | 'upload'>('manual');
  const [previewUrl, setPreviewUrl] = useState('');
  const [verifiedPayload, setVerifiedPayload] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [bank,setBank]=useState({bankName:'',accountNumber:'',accountHolder:''});
  const [bankReady,setBankReady]=useState(false);
  const [bankBusy,setBankBusy]=useState(false);
  const [bankError,setBankError]=useState('');
  useEffect(()=>{
    let alive=true;
    void (async()=>{try{
      const res=await fetch('/api/admin/topup-bank',{headers:{Authorization:'Bearer '+token},cache:'no-store'});
      if(!res.ok)throw Error('Rekening Admin Pusat gagal dimuat.');
      const result=await res.json();
      if(alive){setBank(result.bank??{bankName:'',accountNumber:'',accountHolder:''});setBankReady(true);setBankError('');}
    }catch(e){if(alive)setBankError(e instanceof Error?e.message:'Gagal memuat rekening.');}})();
    return()=>{alive=false;};
  },[token]);
  const saveBank=async(clear=false)=>{
    if(!bankReady||bankBusy)return;
    if(!window.confirm(clear?'Nonaktifkan rekening transfer BOS?':'Pastikan rekening ini benar-benar rekening penerima resmi Admin Pusat. Simpan?'))return;
    setBankBusy(true);setBankError('');
    try{
      const res=await fetch('/api/admin/topup-bank',{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(clear?{clear:true}:bank)});
      const result=await res.json();
      if(!res.ok)throw Error(result.error||'Gagal menyimpan rekening.');
      setBank(result.bank??{bankName:'',accountNumber:'',accountHolder:''});
      onToast({type:'ok',text:clear?'Rekening transfer dinonaktifkan.':'Rekening resmi tersimpan dan otomatis tampil di BOS.'});
    }catch(e){setBankError(e instanceof Error?e.message:'Gagal menyimpan rekening.');}finally{setBankBusy(false);}
  };

  const activeQr = overview.activePaymentQr;
  const [activeQrUrl, setActiveQrUrl] = useState('');

  useEffect(() => {
    if (!activeQr?.qrPayload) {
      setActiveQrUrl('');
      return;
    }
    let alive = true;
    QRCode.toDataURL(activeQr.qrPayload, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0B1120', light: '#FFFFFF' },
    })
      .then((u) => {
        if (alive) setActiveQrUrl(u);
      })
      .catch(() => {
        if (alive) setActiveQrUrl('');
      });
    return () => {
      alive = false;
    };
  }, [activeQr?.qrPayload]);

  useEffect(() => {
    const trimmed = qrPayload.trim();
    setVerifiedPayload(null);
    if (trimmed.length < 4) {
      setPreviewUrl('');
      return;
    }
    let alive = true;
    QRCode.toDataURL(trimmed, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0B1120', light: '#FFFFFF' },
    })
      .then((u) => {
        if (alive) setPreviewUrl(u);
      })
      .catch(() => {
        if (alive) setPreviewUrl('');
      });
    return () => {
      alive = false;
    };
  }, [qrPayload]);

  const handleTestVerifyQr = async (): Promise<boolean> => {
    const trimmed = qrPayload.trim();
    if (trimmed.length < 4) {
      onToast({ type: 'err', text: 'Masukkan atau pindai isi QR pembayaran terlebih dahulu.' });
      return false;
    }
    try {
      const canvas = document.createElement('canvas');
      await QRCode.toCanvas(canvas, trimmed, { width: 280, margin: 3, errorCorrectionLevel: 'M' });
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas tidak tersedia');
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const decoded = jsQR(imgData.data, imgData.width, imgData.height);
      if (!decoded || decoded.data !== trimmed) {
        setVerifiedPayload(null);
        onToast({ type: 'err', text: 'Pengujian gagal: QR tidak terbaca identik saat dipindai ulang.' });
        return false;
      }
      setVerifiedPayload(decoded.data);
      onToast({
        type: 'ok',
        text: `Pengujian QR berhasil! Kode terbaca valid (${decoded.data.length} karakter) dan siap diaktifkan.`,
      });
      return true;
    } catch {
      setVerifiedPayload(null);
      onToast({ type: 'err', text: 'Gagal menguji QR pembayaran.' });
      return false;
    }
  };

  const handleSaveQr = async (activateImmediately: boolean) => {
    const trimmed = qrPayload.trim();
    if (label.trim().length < 2 || trimmed.length < 4) {
      onToast({ type: 'err', text: 'Label QR dan isi data QR wajib diisi.' });
      return;
    }
    const isVerified = verifiedPayload === trimmed || (activateImmediately && await handleTestVerifyQr());
    if (activateImmediately && !isVerified) return;
    if (activateImmediately && !window.confirm('Pastikan QRIS ini milik rekening/merchant resmi Admin Pusat. Aktifkan untuk top-up BOS?')) return;
    const ok = await onMutate(
      '/api/admin/payment-qr',
      'POST',
      {
        label: label.trim(),
        qrPayload: trimmed,
        sourceType,
        verified: isVerified,
        activateImmediately,
      },
      activateImmediately
        ? `QR "${label.trim()}" diverifikasi dan langsung aktif untuk transaksi baru.`
        : `Draft QR "${label.trim()}" berhasil disimpan ke riwayat.`,
    );
    if (ok) {
      setLabel('');
      setQrPayload('');
      setVerifiedPayload(null);
    }
  };

  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-white/10 bg-[#111827] p-4 space-y-3">
        <h2 className="font-bold text-white">REKENING ISI SALDO BOS</h2>
        <p className="text-xs text-slate-300">Isi rekening resmi Admin Pusat. BOS Armada akan melihat rekening ini di menu Isi Saldo. Perubahan tidak menambah atau mengurangi saldo.</p>
        <form onSubmit={e=>{e.preventDefault();void saveBank();}} className="grid gap-3 sm:grid-cols-3">
          <label className="text-xs text-slate-300">Nama Bank<input required disabled={!bankReady||bankBusy} maxLength={80} value={bank.bankName} onChange={e=>setBank(b=>({...b,bankName:e.target.value}))} placeholder="Nama bank" className="mt-1 w-full rounded-xl bg-slate-900 border border-white/15 p-3 text-white"/></label>
          <label className="text-xs text-slate-300">Nomor Rekening<input required disabled={!bankReady||bankBusy} inputMode="numeric" pattern="[0-9]{5,30}" maxLength={30} value={bank.accountNumber} onChange={e=>setBank(b=>({...b,accountNumber:e.target.value.replace(/[^0-9]/g,'')}))} placeholder="Nomor rekening" className="mt-1 w-full rounded-xl bg-slate-900 border border-white/15 p-3 font-mono text-white"/></label>
          <label className="text-xs text-slate-300">Atas Nama<input required disabled={!bankReady||bankBusy} maxLength={100} value={bank.accountHolder} onChange={e=>setBank(b=>({...b,accountHolder:e.target.value}))} placeholder="Nama pemilik rekening" className="mt-1 w-full rounded-xl bg-slate-900 border border-white/15 p-3 text-white"/></label>
          <button type="submit" disabled={!bankReady||bankBusy} className="rounded-xl bg-orange-500 p-3 text-xs font-bold text-slate-950 disabled:opacity-50">SIMPAN REKENING</button>
          <button type="button" disabled={!bankReady||bankBusy||!bank.accountNumber} onClick={()=>void saveBank(true)} className="rounded-xl border border-red-500/40 p-3 text-xs text-red-300 disabled:opacity-50">NONAKTIFKAN REKENING</button>
        </form>
        {bankError&&<p role="alert" className="text-red-400 text-xs">{bankError}</p>}
      </section>
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Left: Create / Scan / Upload / Verify New Payment QR */}
        <div className="xl:col-span-6 rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-3">
            <div>
              <h2 className="font-display text-base font-bold text-white">
                Tambah / Ganti QRIS Top-up BOS
              </h2>
              <p className="text-xs text-slate-400">
                Mendukung input manual, scan kamera HP, atau unggah gambar QRIS/QR
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700"
              >
                <Camera className="h-3.5 w-3.5 text-orange-400" />
                <span>Kamera / Upload QR</span>
              </button>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Label QR Pembayaran</label>
              <input
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Contoh: QRIS Utama M3CAR Mei 2026"
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white focus:border-orange-500 focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] text-slate-300">Data / Payload QR Code</label>
                <span className="text-[10px] font-mono text-orange-400">
                  Sumber: {sourceType === 'camera' ? 'Kamera HP' : sourceType === 'upload' ? 'Upload Gambar' : 'Manual'}
                </span>
              </div>
              <textarea
                rows={3}
                value={qrPayload}
                onChange={(e) => {
                  setQrPayload(e.target.value);
                  setSourceType('manual');
                }}
                placeholder="Tempel payload QRIS / QR manual, atau pindai lewat tombol Kamera / Upload QR..."
                className="w-full rounded-xl border border-white/15 bg-slate-900 p-3 font-mono text-xs text-white focus:border-orange-500 focus:outline-none"
              />
            </div>

            {previewUrl && (
              <div className="flex flex-col sm:flex-row items-center gap-4 rounded-xl border border-white/10 bg-[#0B1120] p-3.5">
                <div className="rounded-xl bg-white p-2.5 shrink-0">
                  <img
                    src={previewUrl}
                    alt="Pratinjau QR Baru"
                    className="h-32 w-32 object-contain"
                    referrerPolicy="no-referrer"
                  />
                </div>
                <div className="space-y-2 text-xs flex-1">
                  <p className="font-semibold text-white">Pratinjau QR Pembayaran Baru</p>
                  <p className="text-slate-400 leading-relaxed">
                    Uji keterbacaan QR dan pastikan nama merchant/rekening penerima resmi sebelum diaktifkan.
                  </p>
                  {verifiedPayload === qrPayload.trim() ? (
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600/20 px-2.5 py-1 text-[11px] font-semibold text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Terverifikasi & Siap Aktif
                    </span>
                  ) : (
                    <button
                      type="button"
                      onClick={handleTestVerifyQr}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-sky-500/20 border border-sky-500/40 px-3 text-xs font-semibold text-sky-300 hover:bg-sky-500/30"
                    >
                      <QrCode className="h-3.5 w-3.5" />
                      <span>Uji QR Sebelum Dipakai</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <button
                type="button"
                disabled={busy}
                onClick={() => handleSaveQr(false)}
                className="min-h-[42px] rounded-xl border border-white/15 bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-60"
              >
                Simpan Draft ke Riwayat
              </button>
              <button
                type="button"
                disabled={busy || label.trim().length < 2 || qrPayload.trim().length < 4}
                onClick={() => handleSaveQr(true)}
                className="min-h-[42px] rounded-xl bg-orange-500 px-3 text-xs font-bold text-slate-950 hover:bg-orange-400 disabled:opacity-50"
              >
                Uji & Aktifkan QRIS BOS
              </button>
            </div>
          </div>
        </div>

        {/* Right: Current Active Payment QR */}
        <div className="xl:col-span-6 rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4">
          <div className="border-b border-white/10 pb-3">
            <h2 className="font-display text-base font-bold text-white">
              Status QR Pembayaran Aktif Saat Ini
            </h2>
            <p className="text-xs text-slate-400">
              QRIS ini tampil untuk pembayaran isi saldo BOS Armada. Tidak mengubah QR booking penumpang.
            </p>
          </div>

          {activeQr ? (
            <div className="flex flex-col sm:flex-row items-center gap-5 rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-4">
              {activeQrUrl && (
                <div className="rounded-xl bg-white p-3 shrink-0">
                  <img
                    src={activeQrUrl}
                    alt={activeQr.label}
                    className="h-36 w-36 object-contain"
                    referrerPolicy="no-referrer"
                  />
                </div>
              )}
              <div className="space-y-2 text-xs flex-1 min-w-0">
                <span className="inline-block rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-300">
                  AKTIF & TERVERIFIKASI
                </span>
                <h3 className="font-display text-base font-bold text-white truncate">
                  {activeQr.label}
                </h3>
                <p className="font-mono text-[11px] text-slate-300 break-all line-clamp-3">
                  {activeQr.qrPayload}
                </p>
                <p className="text-[11px] text-slate-400">
                  ID: {activeQr.id} · Sumber: {activeQr.sourceType}
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onMutate(
                      `/api/admin/payment-qr/${encodeURIComponent(activeQr.id)}`,
                      'PUT',
                      { active: false },
                      `QR pembayaran "${activeQr.label}" dinonaktifkan sementara.`,
                    )
                  }
                  className="mt-2 min-h-[36px] rounded-lg border border-red-500/40 bg-red-600/20 px-3 text-xs font-semibold text-red-300 hover:bg-red-600/30"
                >
                  Nonaktifkan QR Pembayaran
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-amber-500/30 bg-amber-950/30 p-5 text-xs text-amber-200">
              Belum ada QR pembayaran yang aktif. Uji dan aktifkan salah satu QR di bawah atau tambah QR baru.
            </div>
          )}
        </div>
      </div>

      {/* History of QR replacements */}
      <div className="rounded-2xl border border-white/10 bg-[#111827] overflow-hidden">
        <div className="border-b border-white/10 px-4 py-3">
          <h3 className="font-display text-sm font-bold text-white">
            Riwayat Pergantian QR Pembayaran ({overview.paymentQrHistory.length})
          </h3>
        </div>
        <div className="divide-y divide-white/10">
          {overview.paymentQrHistory.map((qr) => (
            <div
              key={qr.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
            >
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-white">{qr.label}</span>
                  <span className="font-mono text-[11px] text-slate-400">{qr.id}</span>
                  {qr.active && (
                    <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">
                      AKTIF
                    </span>
                  )}
                  {qr.verified && (
                    <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                      TERVERIFIKASI
                    </span>
                  )}
                </div>
                <p className="font-mono text-[11px] text-slate-400 truncate max-w-2xl">
                  {qr.qrPayload}
                </p>
                <p className="text-[11px] text-slate-500">
                  Dibuat {new Date(qr.createdAt).toLocaleString('id-ID')} ({qr.sourceType}) oleh {qr.createdBy}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {!qr.verified && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onMutate(
                        `/api/admin/payment-qr/${encodeURIComponent(qr.id)}`,
                        'PUT',
                        { verified: true },
                        `QR "${qr.label}" ditandai terverifikasi.`,
                      )
                    }
                    className="rounded-lg bg-sky-500/20 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300"
                  >
                    Verifikasi
                  </button>
                )}
                {qr.active ? (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onMutate(
                        `/api/admin/payment-qr/${encodeURIComponent(qr.id)}`,
                        'PUT',
                        { active: false },
                        `QR "${qr.label}" dinonaktifkan.`,
                      )
                    }
                    className="rounded-lg bg-red-600/20 px-3 py-1.5 text-[11px] font-semibold text-red-300"
                  >
                    Nonaktifkan
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      onMutate(
                        `/api/admin/payment-qr/${encodeURIComponent(qr.id)}`,
                        'PUT',
                        { verified: true, active: true },
                        `QR "${qr.label}" diaktifkan untuk transaksi baru.`,
                      )
                    }
                    className="rounded-lg bg-emerald-600/25 px-3 py-1.5 text-[11px] font-semibold text-emerald-300 hover:bg-emerald-600/40"
                  >
                    Aktifkan
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      <QrScannerModal
        open={scannerOpen}
        title="Pindai atau Unggah QR Pembayaran"
        subtitle="Gunakan kamera HP atau unggah gambar QRIS/QR untuk membaca isi QR baru"
        onClose={() => setScannerOpen(false)}
        onDecoded={(payload, src) => {
          setScannerOpen(false);
          setQrPayload(payload);
          setSourceType(src);
          if (!label.trim()) {
            setLabel(`QRIS ${src === 'camera' ? 'Kamera' : 'Upload'} ${getLocalTodayDate()}`);
          }
          onToast({
            type: 'ok',
            text: `QR berhasil dibaca (${src}). Tekan "Uji QR Sebelum Dipakai" lalu aktifkan.`,
          });
        }}
      />
    </div>
  );
}

/* ============================================================================
 * 7. PEMERIKSAAN & PEMULIHAN TRANSAKSI (NON-DESTRUCTIVE + AUDIT)
 * ========================================================================== */
function TransactionsRecoverySection({
  overview,
  token,
  busy,
  onMutate,
  onOverviewReplace,
  onOpenTicket,
  onToast,
}: {
  overview: AdminOverviewResponse;
  token: string;
  busy: boolean;
  onMutate: (url: string, method: 'POST' | 'PUT' | 'DELETE', body: unknown, msg: string) => Promise<unknown>;
  onOverviewReplace: (ov: AdminOverviewResponse) => void;
  onOpenTicket: (b: BookingRecord) => void;
  onToast: (t: { type: 'ok' | 'err'; text: string } | null) => void;
}) {
  const [searchQ, setSearchQ] = useState('');
  const [busFilter, setBusFilter] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [showArchived, setShowArchived] = useState(true);
  const [resyncing, setResyncing] = useState(false);

  const [inspectingProof, setInspectingProof] = useState<BookingRecord | null>(null);
  const [editingTx, setEditingTx] = useState<BookingRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editWa, setEditWa] = useState('');
  const [editTotal, setEditTotal] = useState('');
  const [editCommission, setEditCommission] = useState('');
  const [editStatus, setEditStatus] = useState<'booked' | 'checked_in'>('booked');
  const [editPaymentStatus, setEditPaymentStatus] = useState<
    'paid' | 'recovered' | 'pending' | 'failed' | 'cancelled'
  >('recovered');
  const [editReason, setEditReason] = useState('');

  const filtered = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return overview.allTransactions.filter((b) => {
      if (!showArchived && b.archived) return false;
      if (busFilter && b.busId !== busFilter) return false;
      if (dateFilter && b.date !== dateFilter) return false;
      if (q) {
        const hay = [
          b.id,
          b.bookingCode || '',
          b.txId,
          b.qrToken || '',
          b.paymentStatus || '',
          b.paymentProof?.payerReference || '',
          b.passengerName,
          b.whatsapp,
          b.busName || '',
          b.busCodeNumber || '',
          b.route,
          b.date,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [overview.allTransactions, searchQ, busFilter, dateFilter, showArchived]);

  const openRecoverModal = (b: BookingRecord) => {
    setEditingTx(b);
    setEditName(b.passengerName);
    setEditWa(b.whatsapp);
    setEditTotal(String(b.totalPrice));
    setEditCommission(String(b.commissionAmount ?? 0));
    setEditStatus(b.status);
    setEditPaymentStatus(b.paymentStatus === 'pending' ? 'pending' : 'recovered');
    setEditReason(b.archived ? 'Memulihkan transaksi yang hilang/tersembunyi dari tampilan aktif' : '');
  };

  const handleSubmitRecover = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingTx) return;
    const ok = await onMutate(
      `/api/admin/transactions/${encodeURIComponent(editingTx.id)}/recover`,
      'POST',
      {
        actionType: editingTx.archived ? 'restore' : 'correct',
        reason: editReason.trim(),
        passengerName: editName.trim(),
        whatsapp: editWa.trim(),
        totalPrice: Number(editTotal),
        commissionAmount: Number(editCommission),
        status: editStatus,
        paymentStatus: editPaymentStatus,
      },
      `Transaksi ${editingTx.txId || editingTx.id} berhasil diperbarui dan tercatat di audit log.`,
    );
    if (ok) {
      setEditingTx(null);
    }
  };

  const handleVerifyDecision = async (b: BookingRecord, decision: 'paid' | 'failed') => {
    await onMutate(
      `/api/admin/transactions/${encodeURIComponent(b.id)}/verify-payment`,
      'POST',
      {
        decision,
        reason:
          decision === 'paid'
            ? 'Verifikasi pembayaran sah oleh Admin pusat'
            : 'Ditolak oleh Admin karena pembayaran tidak valid / tidak masuk',
      },
      decision === 'paid'
        ? `Pembayaran ${b.id} diverifikasi PAID. Kode booking unik otomatis diterbitkan untuk penumpang.`
        : `Pembayaran ${b.id} ditolak (FAILED). Kursi dikembalikan menjadi tersedia tanpa kode booking.`,
    );
  };

  const handleResyncFirestore = async () => {
    setResyncing(true);
    onToast(null);
    try {
      let firestoreBookings: Array<Partial<BookingRecord>> = [];
      try {
        firestoreBookings = await fetchBookingsFromFirestoreForRecovery();
      } catch {
        firestoreBookings = [];
      }
      const res = await fetch('/api/admin/transactions/resync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ firestoreBookings }),
      });
      const data = (await res.json()) as {
        restoredCount?: number;
        overview?: AdminOverviewResponse;
        error?: string;
      };
      if (!res.ok || !data.overview) {
        onToast({ type: 'err', text: data.error || 'Sinkronisasi ulang gagal.' });
        return;
      }
      onOverviewReplace(data.overview);
      onToast({
        type: 'ok',
        text: `Sinkronisasi ulang selesai (${data.restoredCount ?? 0} transaksi dipulihkan/diselaraskan, bukti asli tetap utuh).`,
      });
    } catch {
      onToast({ type: 'err', text: 'Gagal menyinkronkan ulang transaksi.' });
    } finally {
      setResyncing(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Search & Recovery Bar */}
      <div className="rounded-2xl border border-white/10 bg-[#111827] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-base font-bold text-white">
              Pemeriksaan Pembayaran, Kode Booking & Pemulihan Transaksi
            </h2>
            <p className="text-xs text-slate-400">
              Verifikasi bukti pembayaran, pantau status PAID/PENDING/FAILED, dan terbitkan atau pulihkan kode booking secara aman.
            </p>
          </div>
          <button
            type="button"
            disabled={resyncing || busy}
            onClick={handleResyncFirestore}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-orange-500 px-3.5 text-xs font-bold text-slate-950 hover:bg-orange-400 disabled:opacity-60"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>{resyncing ? 'Menyinkronkan...' : 'Sinkronisasi Ulang Data'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <div className="sm:col-span-2 relative">
            <Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder="Cari Kode Booking, Order ID, No. Transaksi, Ref Bayar, Nama..."
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 pl-9 pr-3 text-xs text-white focus:border-orange-500 focus:outline-none"
            />
          </div>
          <select
            value={busFilter}
            onChange={(e) => setBusFilter(e.target.value)}
            className="min-h-[40px] rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white"
          >
            <option value="">Semua Armada Bus</option>
            {overview.buses.map((bus) => (
              <option key={bus.id} value={bus.id}>
                {bus.name} ({bus.codeNumber})
              </option>
            ))}
          </select>
          <input
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
            className="min-h-[40px] rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="h-3.5 w-3.5 accent-orange-500"
            />
            <span>Tampilkan transaksi yang diarsipkan / dibatalkan</span>
          </label>
          <span className="text-slate-400 tabular-nums">Menampilkan {filtered.length} transaksi</span>
        </div>
      </div>

      {/* Full Transaction Ledger */}
      <div className="rounded-2xl border border-white/10 bg-[#111827] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-white/10 bg-slate-900/70 text-slate-400">
              <tr>
                <th className="px-3.5 py-2.5">Transaksi, Order & Kode Booking</th>
                <th className="px-3.5 py-2.5">Penumpang</th>
                <th className="px-3.5 py-2.5">Armada & Rute</th>
                <th className="px-3.5 py-2.5">Tanggal</th>
                <th className="px-3.5 py-2.5 text-right">Nominal</th>
                <th className="px-3.5 py-2.5 text-right">Komisi / Bus</th>
                <th className="px-3.5 py-2.5">Status & Bukti Bayar</th>
                <th className="px-3.5 py-2.5 text-right">Verifikasi & Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                    Tidak ada transaksi yang cocok dengan pencarian Anda.
                  </td>
                </tr>
              ) : (
                filtered.map((b) => {
                  const settled = isSettledTicket(b);
                  return (
                    <tr
                      key={b.id}
                      className={b.archived ? 'bg-amber-950/20 hover:bg-amber-950/30' : 'hover:bg-slate-900/40'}
                    >
                      <td className="px-3.5 py-2.5 font-mono">
                        <p className="font-bold text-orange-400">{b.txId || '-'}</p>
                        <p className="text-[11px] text-slate-400">Order: {b.id}</p>
                        <p
                          className={`text-[11px] font-semibold ${
                            settled ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          Kode: {b.bookingCode || 'Belum Terbit'}
                        </p>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <p className="font-semibold text-white">{b.passengerName}</p>
                        <p className="font-mono text-[11px] text-slate-400">{b.whatsapp}</p>
                      </td>
                      <td className="px-3.5 py-2.5">
                        <p className="text-white">{b.busName || '-'} ({b.busCodeNumber || '-'})</p>
                        <p className="text-[11px] text-slate-400">{b.route}</p>
                      </td>
                      <td className="px-3.5 py-2.5 tabular-nums text-slate-300">
                        <p>{b.date}</p>
                        <p className="text-[11px] text-slate-400">{b.departureTime} WIB</p>
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono font-semibold text-white tabular-nums">
                        {formatRupiah(b.totalPrice)}
                      </td>
                      <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                        <p className="text-orange-300">{formatRupiah(b.commissionAmount ?? 0)}</p>
                        <p className="text-[11px] text-emerald-400">
                          {formatRupiah(b.netBusRevenue ?? b.totalPrice)}
                        </p>
                      </td>
                      <td className="px-3.5 py-2.5 space-y-1">
                        <div className="flex flex-wrap items-center gap-1">
                          <span
                            className={`inline-block rounded px-2 py-0.5 text-[10px] font-bold uppercase ${getPaymentBadgeClasses(
                              b.paymentStatus,
                            )}`}
                          >
                            {b.paymentStatus==='pending'?'BELUM BAYAR':b.paymentStatus==='paid'||b.paymentStatus==='recovered'?'LUNAS':b.paymentStatus}
                          </span>
                          {b.archived && (
                            <span className="inline-block rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-300">
                              ARSIP
                            </span>
                          )}
                        </div>
                        {b.arrivalRequestedAt&&<p className="text-xs text-sky-300">CEK KODE diterima</p>}{b.status==='checked_in'&&<p className="text-xs text-emerald-400">SUDAH CHECK-IN</p>}
                        {b.paymentMethod&&<p className="text-xs text-slate-300">{b.paymentMethod} · Kenek: {b.paymentConductorName||b.paymentVerifiedBy} · {b.paymentVerifiedAt?new Date(b.paymentVerifiedAt).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'}):'-'}</p>}
                        {b.paymentProof && (
                          <button
                            type="button"
                            onClick={() => setInspectingProof(b)}
                            className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-[10px] font-semibold text-sky-300 hover:bg-slate-700"
                          >
                            <Eye className="h-3 w-3" />
                            <span>Bukti ({b.paymentProof.payerReference})</span>
                          </button>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {b.paymentStatus === 'pending' && (
                            <>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleVerifyDecision(b, 'paid')}
                                className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                                title="Verifikasi pembayaran sah & terbitkan kode booking unik"
                              >
                                <CheckCircle2 className="h-3.5 w-3.5" />
                                <span>Verifikasi PAID</span>
                              </button>
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => handleVerifyDecision(b, 'failed')}
                                className="inline-flex items-center gap-1 rounded-lg bg-red-600/25 border border-red-500/40 px-2 py-1 text-[11px] font-semibold text-red-300 hover:bg-red-600/40 disabled:opacity-60"
                                title="Tolak pembayaran & lepaskan kursi"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                                <span>Tolak</span>
                              </button>
                            </>
                          )}
                          {settled && (
                            <button
                              type="button"
                              onClick={() => onOpenTicket(b)}
                              className="rounded-lg bg-slate-800 px-2 py-1 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                            >
                              QR
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openRecoverModal(b)}
                            className="rounded-lg bg-orange-500/20 px-2.5 py-1 text-[11px] font-semibold text-orange-300 hover:bg-orange-500/30"
                          >
                            {b.archived ? 'Pulihkan' : 'Koreksi'}
                          </button>
                          {!b.archived && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                onMutate(
                                  `/api/admin/transactions/${encodeURIComponent(b.id)}/archive`,
                                  'POST',
                                  { reason: 'Disembunyikan sementara dari tampilan aktif oleh Admin' },
                                  `Transaksi ${b.txId || b.id} diarsipkan (bukti asli tetap tersimpan).`,
                                )
                              }
                              title="Arsipkan sementara tanpa menghapus bukti asli"
                              className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:text-amber-300"
                            >
                              <Archive className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Payment Proof Inspection Modal */}
      {inspectingProof && inspectingProof.paymentProof && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4 my-auto">
            <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-white">
                  Bukti Pembayaran Penumpang
                </h3>
                <p className="font-mono text-xs text-orange-400">
                  Order {inspectingProof.id} · {inspectingProof.passengerName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectingProof(null)}
                className="rounded-lg bg-slate-800 px-2.5 py-1 text-xs text-slate-300"
              >
                Tutup
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-[#0B1120] p-3 text-xs">
              <div>
                <p className="text-[11px] text-slate-400">Kanal Pembayaran</p>
                <p className="font-semibold text-white">{inspectingProof.paymentProof.channel}</p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Referensi / RRN</p>
                <p className="font-mono text-orange-300 break-all">
                  {inspectingProof.paymentProof.payerReference}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Nominal Diklaim</p>
                <p className="font-mono font-bold text-emerald-400 tabular-nums">
                  {formatRupiah(inspectingProof.paymentProof.claimedAmount)}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-slate-400">Waktu Unggah</p>
                <p className="text-slate-200">
                  {new Date(inspectingProof.paymentProof.submittedAt).toLocaleString('id-ID')}
                </p>
              </div>
              <div className="col-span-2">
                <p className="text-[11px] text-slate-400">Sidik Jari File (SHA-256 Anti-Duplikasi)</p>
                <p className="font-mono text-[10px] text-slate-400 break-all">
                  {inspectingProof.paymentProof.proofHash}
                </p>
              </div>
            </div>

            {inspectingProof.paymentProof.dataUrl && (
              <div className="rounded-xl border border-white/10 bg-black/40 p-2 text-center">
                <img
                  src={inspectingProof.paymentProof.dataUrl}
                  alt={`Bukti pembayaran ${inspectingProof.id}`}
                  className="mx-auto max-h-64 rounded-lg object-contain"
                />
              </div>
            )}

            {inspectingProof.paymentStatus === 'pending' && (
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const target = inspectingProof;
                    setInspectingProof(null);
                    await handleVerifyDecision(target, 'paid');
                  }}
                  className="min-h-[42px] rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                >
                  Verifikasi PAID & Terbitkan Kode
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    const target = inspectingProof;
                    setInspectingProof(null);
                    await handleVerifyDecision(target, 'failed');
                  }}
                  className="min-h-[42px] rounded-xl bg-red-600/25 border border-red-500/40 text-xs font-bold text-red-200 hover:bg-red-600/40 disabled:opacity-60"
                >
                  Tolak (FAILED)
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Recovery / Correction Modal */}
      {editingTx && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSubmitRecover}
            className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4 my-auto"
          >
            <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-3">
              <div>
                <h3 className="font-display text-base font-bold text-white">
                  Pemulihan & Koreksi Transaksi
                </h3>
                <p className="font-mono text-xs text-orange-400">
                  {editingTx.txId} · Order {editingTx.id} · Kode{' '}
                  {editingTx.bookingCode || 'Belum Terbit'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                className="rounded-lg bg-slate-800 px-2.5 py-1 text-xs text-slate-300"
              >
                Tutup
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Nama Penumpang</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-3 text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">WhatsApp</label>
                <input
                  type="text"
                  required
                  value={editWa}
                  onChange={(e) => setEditWa(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-3 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Nominal Bayar (Rp)</label>
                <input
                  type="number"
                  min={0}
                  value={editTotal}
                  onChange={(e) => setEditTotal(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-3 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Komisi M3CAR (Rp)</label>
                <input
                  type="number"
                  min={0}
                  value={editCommission}
                  onChange={(e) => setEditCommission(e.target.value)}
                  className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-3 text-white font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Status Perjalanan</label>
                <select
                  value={editStatus}
                  onChange={(e) => setEditStatus(e.target.value as 'booked' | 'checked_in')}
                  className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-3 text-white"
                >
                  <option value="booked">Terpesan (Booked)</option>
                  <option value="checked_in">Sudah Check-In</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-300 mb-1">Status Pembayaran</label>
                <select
                  value={editPaymentStatus}
                  onChange={(e) =>
                    setEditPaymentStatus(
                      e.target.value as 'paid' | 'recovered' | 'pending' | 'failed' | 'cancelled',
                    )
                  }
                  className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-900 px-3 text-white"
                >
                  <option value="paid">PAID (Terbit Kode Booking)</option>
                  <option value="recovered">RECOVERED (Pulih + Terbit Kode)</option>
                  <option value="pending">PENDING (Belum Terbit Kode)</option>
                  <option value="failed">FAILED (Gagal / Tanpa Kode)</option>
                  <option value="cancelled">CANCELLED (Dibatalkan)</option>
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-300 mb-1">
                  Catatan Alasan Koreksi / Pemulihan (Wajib min. 5 karakter)
                </label>
                <textarea
                  rows={2}
                  required
                  minLength={5}
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="Contoh: Koreksi salah input nama/nominal sesuai bukti transfer penumpang..."
                  className="w-full rounded-lg border border-white/15 bg-slate-900 p-2.5 text-white"
                />
              </div>
            </div>

            {editingTx.recoveryHistory && editingTx.recoveryHistory.length > 0 && (
              <div className="rounded-xl border border-white/10 bg-[#0B1120] p-3 space-y-1.5 max-h-36 overflow-y-auto">
                <p className="text-[11px] font-semibold text-slate-300">
                  Jejak Pemulihan & Bukti Asli Sebelumnya ({editingTx.recoveryHistory.length})
                </p>
                {editingTx.recoveryHistory.map((h) => (
                  <div key={h.id} className="text-[11px] text-slate-400 border-t border-white/5 pt-1">
                    <span className="text-orange-300">{new Date(h.recoveredAt).toLocaleString('id-ID')}</span> ·{' '}
                    {h.changesSummary} · Alasan: <span className="text-white">{h.reason}</span>
                  </div>
                ))}
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="min-h-[44px] w-full rounded-xl bg-orange-500 text-xs font-bold text-slate-950 hover:bg-orange-400 disabled:opacity-60"
            >
              Simpan Pemulihan & Catat Audit Log
            </button>
          </form>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
 * 8. LAPORAN KEUANGAN PDF SECTION
 * ========================================================================== */
function ReportsPdfSection({
  overview,
  onToast,
}: {
  overview: AdminOverviewResponse;
  onToast: (t: { type: 'ok' | 'err'; text: string } | null) => void;
}) {
  const [period, setPeriod] = useState<PdfReportPeriod>('daily');
  const [referenceDate, setReferenceDate] = useState<string>(() => getLocalTodayDate());
  const [busId, setBusId] = useState<string>(overview.buses[0]?.id || '');

  const previewRows = useMemo(
    () =>
      filterTransactionsForReport(overview.allTransactions, {
        period,
        referenceDate,
        busId: period === 'by_bus' ? busId : undefined,
      }),
    [overview.allTransactions, period, referenceDate, busId],
  );

  const gross = previewRows.reduce((s, r) => s + r.totalPrice, 0);
  const comm = previewRows.reduce((s, r) => s + (r.commissionAmount ?? 0), 0);
  const net = previewRows.reduce(
    (s, r) => s + (r.netBusRevenue ?? r.totalPrice - (r.commissionAmount ?? 0)),
    0,
  );
  const totalWallet = overview.bosses.reduce((s, b) => s + (b.walletBalance ?? 0), 0);

  const handleDownload = () => {
    const filename = downloadFinancialPdf(overview, {
      period,
      referenceDate,
      busId: period === 'by_bus' ? busId : undefined,
    });
    onToast({ type: 'ok', text: `Laporan PDF "${filename}" berhasil diunduh.` });
  };

  const handleShare = async () => {
    const res = await shareFinancialPdf(overview, {
      period,
      referenceDate,
      busId: period === 'by_bus' ? busId : undefined,
    });
    onToast({
      type: 'ok',
      text:
        res.method === 'native'
          ? 'Laporan PDF berhasil dibagikan.'
          : 'Laporan PDF diunduh dan ringkasan disalin ke clipboard untuk dibagikan.',
    });
  };

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4">
        <div className="border-b border-white/10 pb-3">
          <h2 className="font-display text-base font-bold text-white">
            Generator Laporan Keuangan PDF Resmi
          </h2>
          <p className="text-xs text-slate-400">
            Mencakup pemasukan, komisi M3CAR, pendapatan setiap bus, saldo dompet bos, serta rincian transaksi
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Jenis Laporan</label>
            <select
              value={period}
              onChange={(e) => setPeriod(e.target.value as PdfReportPeriod)}
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-white"
            >
              <option value="daily">Laporan Harian</option>
              <option value="weekly">Laporan Mingguan (7 Hari)</option>
              <option value="monthly">Laporan Bulanan</option>
              <option value="by_bus">Laporan Berdasarkan Bus</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-300 mb-1">Tanggal Acuan</label>
            <input
              type="date"
              value={referenceDate}
              onChange={(e) => setReferenceDate(e.target.value)}
              className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-white tabular-nums"
            />
          </div>
          {period === 'by_bus' && (
            <div>
              <label className="block text-[11px] text-slate-300 mb-1">Pilih Armada Bus</label>
              <select
                value={busId}
                onChange={(e) => setBusId(e.target.value)}
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-white"
              >
                <option value="">Semua Bus</option>
                {overview.buses.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name} ({b.codeNumber})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex items-end gap-2">
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-3 text-xs font-bold text-slate-950 hover:bg-orange-400"
            >
              <Download className="h-4 w-4" />
              <span>Unduh PDF</span>
            </button>
            <button
              type="button"
              onClick={handleShare}
              className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700"
            >
              <Share2 className="h-4 w-4 text-orange-400" />
              <span>Bagikan</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
          <div className="rounded-xl border border-white/10 bg-[#0B1120] p-3.5">
            <p className="text-[11px] text-slate-400">Pemasukan Periode</p>
            <p className="mt-1 font-display text-lg font-bold text-white tabular-nums">
              {formatRupiah(gross)}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0B1120] p-3.5">
            <p className="text-[11px] text-slate-400">Komisi M3CAR</p>
            <p className="mt-1 font-display text-lg font-bold text-orange-400 tabular-nums">
              {formatRupiah(comm)}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0B1120] p-3.5">
            <p className="text-[11px] text-slate-400">Pendapatan Bersih Bus</p>
            <p className="mt-1 font-display text-lg font-bold text-emerald-400 tabular-nums">
              {formatRupiah(net)}
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#0B1120] p-3.5">
            <p className="text-[11px] text-slate-400">Total Saldo Bos ({previewRows.length} Trx)</p>
            <p className="mt-1 font-display text-lg font-bold text-sky-300 tabular-nums">
              {formatRupiah(totalWallet)}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ============================================================================
 * 9. RIWAYAT PERUBAHAN, BACKUP DATABASE & SINKRONISASI FIRESTORE SECTION
 * ========================================================================== */
function AuditSecuritySection({
  overview,
  token,
  busy,
  onMutate,
  onToast,
}: {
  overview: AdminOverviewResponse;
  token: string;
  busy: boolean;
  onMutate: (url: string, method: 'POST' | 'PUT' | 'DELETE', body: unknown, msg: string) => Promise<unknown>;
  onToast: (t: { type: 'ok' | 'err'; text: string } | null) => void;
}) {
  const [filterCat, setFilterCat] = useState<'all' | AuditLogEntry['category']>('all');
  const [syncingCloud, setSyncingCloud] = useState(false);

  const filteredLogs =
    filterCat === 'all'
      ? overview.auditLogs
      : overview.auditLogs.filter((l) => l.category === filterCat);

  const handleSyncCloud = async () => {
    setSyncingCloud(true);
    onToast(null);
    try {
      const check = await fetch('/api/admin/overview', { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      if (!check.ok) throw new Error('Gagal membaca database server.');
      await check.json();
      onToast({
        type: 'ok',
        text: 'Koneksi database Cloud Firestore terverifikasi. Data server adalah sumber resmi; salinan lama tidak ditulis kembali.',
      });
    } catch {
      onToast({
        type: 'err',
        text: 'Sinkronisasi ke Cloud Firestore gagal. Pastikan Anda masuk sebagai Administrator Pusat.',
      });
    } finally {
      setSyncingCloud(false);
    }
  };

  const handleDownloadBackup = async (backupId: string, filename: string) => {
    try {
      const res = await fetch(`/api/admin/backups/${encodeURIComponent(backupId)}/download`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Gagal mengunduh');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      onToast({ type: 'err', text: 'Gagal mengunduh arsip backup database.' });
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
      <div className="xl:col-span-7 rounded-2xl border border-white/10 bg-[#111827] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 p-4">
          <div>
            <h2 className="font-display text-sm font-bold text-white">
              Riwayat Perubahan & Audit Log ({filteredLogs.length})
            </h2>
            <p className="text-xs text-slate-400">
              Setiap perubahan rute, harga, QR pembayaran, dan pemulihan transaksi terekam permanen
            </p>
          </div>
          <select
            value={filterCat}
            onChange={(e) => setFilterCat(e.target.value as 'all' | AuditLogEntry['category'])}
            className="min-h-[36px] rounded-lg border border-white/15 bg-slate-900 px-3 text-xs text-white"
          >
            <option value="all">Semua Kategori</option>
            <option value="rute">Rute</option>
            <option value="bus">Bus</option>
            <option value="harga">Harga & Komisi</option>
            <option value="bos">Bos Bus</option>
            <option value="qr">QR Pembayaran</option>
            <option value="transaksi">Transaksi & Pemulihan</option>
            <option value="umum">Pengaturan Umum</option>
            <option value="keamanan">Keamanan & Backup</option>
          </select>
        </div>

        <div className="divide-y divide-white/10 max-h-[540px] overflow-y-auto">
          {filteredLogs.map((log) => (
            <div key={log.id} className="p-3.5 text-xs space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-white">
                  {log.action} · <span className="text-orange-400">{log.category}</span>
                </span>
                <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                  {new Date(log.timestamp).toLocaleString('id-ID')}
                </span>
              </div>
              <p className="text-slate-300">{log.summary}</p>
              <p className="text-[11px] text-slate-500">Oleh: {log.actor}</p>
            </div>
          ))}
        </div>
      </div>

      {/* Backup & Cloud Firestore Security Panel */}
      <div className="xl:col-span-5 space-y-4 h-fit">
        {overview.gatewayStatus && (
          <div className="rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-3">
            <div className="flex items-center justify-between gap-2 border-b border-white/10 pb-2.5">
              <h3 className="font-display text-sm font-bold text-white flex items-center gap-2">
                <Shield className="h-4 w-4 text-emerald-400" />
                <span>Status Payment Gateway & Webhook</span>
              </h3>
              <span
                className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                  overview.gatewayStatus.midtransMode === 'production'
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                }`}
              >
                {overview.gatewayStatus.midtransMode}
              </span>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">MIDTRANS_SERVER_KEY (Secrets)</span>
                <span
                  className={
                    overview.gatewayStatus.midtransServerKeyConfigured
                      ? 'font-semibold text-emerald-400'
                      : 'font-semibold text-amber-300'
                  }
                >
                  {overview.gatewayStatus.midtransServerKeyConfigured ? 'Aktif di Server' : 'Belum Diatur'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">MIDTRANS_CLIENT_KEY (Snap)</span>
                <span
                  className={
                    overview.gatewayStatus.midtransClientKeyConfigured
                      ? 'font-semibold text-emerald-400'
                      : 'text-slate-400'
                  }
                >
                  {overview.gatewayStatus.midtransClientKeyConfigured ? 'Aktif' : 'Opsional (Pakai Link Checkout)'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">PAYMENT_WEBHOOK_SECRET</span>
                <span
                  className={
                    overview.gatewayStatus.webhookSecretConfigured
                      ? 'font-semibold text-emerald-400'
                      : 'text-slate-400'
                  }
                >
                  {overview.gatewayStatus.webhookSecretConfigured ? 'Aktif di Server' : 'Belum Diatur (Webhook Custom Nonaktif)'}
                </span>
              </div>
              <div className="rounded-lg border border-white/10 bg-[#0B1120] p-2.5 mt-2">
                <p className="text-[10px] text-slate-400">URL Notification Webhook Midtrans:</p>
                <p className="font-mono text-[11px] text-orange-300 break-all">
                  {typeof window !== 'undefined'
                    ? `${window.location.origin}${overview.gatewayStatus.webhookPath}`
                    : overview.gatewayStatus.webhookPath}
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="rounded-2xl border border-white/10 bg-[#111827] p-5 space-y-4">
        <div className="flex items-center gap-2 border-b border-white/10 pb-3">
          <Shield className="h-4 w-4 text-orange-400" />
          <h3 className="font-display text-sm font-bold text-white">
            Keamanan Firebase, Cloud Sync & Backup Berkala
          </h3>
        </div>
        <p className="text-xs leading-relaxed text-slate-300">
          Otentikasi Administrator Pusat dilindungi Firebase Auth (<span className="font-mono text-orange-300">{CENTRAL_ADMIN_EMAIL}</span>) & Firestore Security Rules. Cadangan database otomatis berjalan setiap 15 menit.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              onMutate(
                '/api/admin/backups',
                'POST',
                {},
                'Snapshot backup database penuh berhasil dibuat.',
              )
            }
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-3 text-xs font-bold text-slate-950 hover:bg-orange-400 disabled:opacity-60"
          >
            <Database className="h-4 w-4" />
            <span>Buat Backup Manual</span>
          </button>

          <button
            type="button"
            disabled={syncingCloud || busy}
            onClick={handleSyncCloud}
            className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-600/20 px-3 text-xs font-semibold text-emerald-300 hover:bg-emerald-600/30 disabled:opacity-60"
          >
            <CloudUpload className="h-4 w-4" />
            <span>{syncingCloud ? 'Menyinkronkan...' : 'Sinkron ke Firestore'}</span>
          </button>
        </div>

        <div className="space-y-2 border-t border-white/10 pt-3">
          <p className="text-[11px] font-semibold text-slate-300">
            Riwayat Snapshot Backup ({overview.backups.length})
          </p>
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {overview.backups.length === 0 ? (
              <p className="text-xs text-slate-400">
                Belum ada snapshot manual. Backup otomatis berjalan berkala setiap 15 menit.
              </p>
            ) : (
              overview.backups.map((bk) => (
                <div
                  key={bk.id}
                  className="flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-900 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-mono font-semibold text-white truncate">{bk.id}</p>
                    <p className="text-[11px] text-slate-400">
                      {new Date(bk.createdAt).toLocaleString('id-ID')} · {bk.recordCounts.bookings} trx ({bk.triggerType})
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadBackup(bk.id, bk.filename)}
                    className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700 shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>JSON</span>
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
