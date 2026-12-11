import { useMemo, useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  LogOut,
  Search,
  UserPlus,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  DEFAULT_ROUTES,
  DEFAULT_SCHEDULES,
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
  ConductorManifestResponse,
  PublicSeatState,
  PublicSystemConfig,
  RouteDirectionId,
  SeatLayoutType,
} from '../types/bus.ts';
import BusCabin3D from './BusCabin3D.tsx';

interface ConductorDashboardProps {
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
  onSwapRoute: () => void;
  onRouteChange: (routeId: RouteDirectionId) => void;
  onDateChange: (date: string) => void;
  onTimeChange: (time: string) => void;
  onRefresh: () => Promise<void>;
  onOpenTicket: (booking: BookingRecord) => void;
  onOrderCreated?: (booking: BookingRecord) => void;
  onLogout: () => void;
}

export default function ConductorDashboard({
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
  onSwapRoute,
  onRouteChange,
  onDateChange,
  onTimeChange,
  onRefresh,
  onOrderCreated,
  onLogout,
}: ConductorDashboardProps) {
  const allRoutes = publicConfig?.routes.length ? publicConfig.routes : DEFAULT_ROUTES;
  const routes = useMemo(() => {
    if (isAdmin || assignedRouteIds.length === 0) return allRoutes;
    const filtered = allRoutes.filter((r) => assignedRouteIds.includes(r.id));
    return filtered.length > 0 ? filtered : allRoutes;
  }, [allRoutes, isAdmin, assignedRouteIds]);

  const activeRoute = useMemo(
    () => routes.find((r) => r.id === routeId) ?? routes[0],
    [routes, routeId],
  );
  const activeSchedules = useMemo(() => {
    const list = activeRoute.schedules.filter((s) => s.active);
    return list.length > 0 ? list : DEFAULT_SCHEDULES;
  }, [activeRoute]);

  const seatCount = manifest?.seatCount ?? 20;
  const seatLayout: SeatLayoutType = manifest?.seatLayout ?? '2-2';
  const seatDefs = useMemo(
    () => generateSeatDefinitions(seatCount, seatLayout),
    [seatCount, seatLayout],
  );
  const { leftCols, rightCols, colsPerRow } = useMemo(
    () => getLayoutColumnMeta(seatLayout),
    [seatLayout],
  );

  const [viewMode, setViewMode] = useState<'3d' | 'grid'>('3d');
  const [inspectedSeat, setInspectedSeat] = useState<number>(1);
  const [searchTerm, setSearchTerm] = useState('');
  const [walkInName, setWalkInName] = useState('');
  const [walkInWa, setWalkInWa] = useState('');
  const [busyAction,setBusyAction]=useState(false);
  const [manualCode,setManualCode]=useState('');
  const [manualBooking,setManualBooking]=useState<BookingRecord|null>(null);
  const [localChanges,setLocalChanges]=useState<Record<string,BookingRecord>>({});
  const [pageBookings,setPageBookings]=useState<BookingRecord[]|null>(null);
  const [nextCursor,setNextCursor]=useState<string|null>(null);
  const [pageBus,setPageBus]=useState('');
  const checkCode=async()=>{
    if(busyAction)return;
    const code=manualCode.trim().toUpperCase();if(!/^M3C-[A-Z0-9-]{3,90}$/.test(code)){setNotice({type:'err',text:'Masukkan kode M3C-...'});return;}
    setBusyAction(true);setNotice(null);setManualBooking(null);
    try{const r=await fetch('/api/conductor/booking-detail?code='+encodeURIComponent(code),{headers:{Authorization:'Bearer '+token},cache:'no-store'});
      const j=await r.json();if(!r.ok||!j.booking)throw Error(j.error||'Booking tidak ditemukan.');setManualBooking(j.booking);
    }catch(e){setNotice({type:'err',text:e instanceof Error?e.message:'Gagal cek kode.'});}finally{setBusyAction(false);}
  };
  const loadPage=async(cursor?:string)=>{
    const busId=manifest?.busId||activeRoute.busId;if(!busId||busyAction)return;
    setBusyAction(true);setNotice(null);
    try{const q=new URLSearchParams({busId});if(cursor)q.set('cursor',cursor);
      const r=await fetch('/api/conductor/booking-page?'+q,{headers:{Authorization:'Bearer '+token},cache:'no-store'});
      const j=await r.json();if(!r.ok)throw Error(j.error||'Daftar gagal dimuat.');setPageBus(busId);setPageBookings(j.bookings||[]);setNextCursor(j.nextCursor||null);
    }catch(e){setNotice({type:'err',text:e instanceof Error?e.message:'Gagal memuat daftar.'});}finally{setBusyAction(false);}
  };
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [cameraPreset, setCameraPreset] = useState<CameraPresetId>('overview');
  const [cameraRequestTick, setCameraRequestTick] = useState(0);
  const [zoomRequest, setZoomRequest] = useState<{ delta: number; tick: number }>({
    delta: 0,
    tick: 0,
  });

  const publicSeats: PublicSeatState[] = useMemo(() => {
    if (!manifest) {
      return seatDefs.map((s) => ({ seatNumber: s.number, status: 'available' }));
    }
    return manifest.seats.map((s) => ({ seatNumber: s.seatNumber, status: s.status }));
  }, [manifest, seatDefs]);

  const inspectedDetail = useMemo(() => {
    const seat=manifest?.seats.find(s=>s.seatNumber===inspectedSeat);
    if(!seat?.booking)return seat??null;
    const updated=localChanges[seat.booking.id];
    if(!updated)return seat;
    if(updated.paymentStatus==='cancelled'||updated.paymentStatus==='failed')return {...seat,status:'available' as const,booking:null};
    return {...seat,status:updated.status,booking:updated};
  }, [manifest, inspectedSeat,localChanges]);

  const inspectedDef = getSeatDefinition(inspectedSeat, seatCount, seatLayout);

  const filteredBookings = useMemo(() => {
    const list = (manifest?.bookings ?? []).map(b=>localChanges[b.id]||b).filter(b=>b.paymentStatus!=='cancelled'&&b.paymentStatus!=='failed');
    const q = searchTerm.trim().toLowerCase();
    if (!q) return list;
    return list.filter((b) => {
      const seatsStr = b.seatNumbers.map((n) => String(n).padStart(2, '0')).join(' ');
      return (
        b.passengerName.toLowerCase().includes(q) ||
        b.whatsapp.includes(q) ||
        b.id.toLowerCase().includes(q) ||
        (b.bookingCode || '').toLowerCase().includes(q) ||
        seatsStr.includes(q)
      );
    });
  }, [manifest, searchTerm,localChanges]);

  const handleAction = async (b:BookingRecord, action:'pay'|'checkin'|'reject', paymentMethod?:'CASH'|'TRANSFER') => {
    if(!b.bookingCode||busyAction)return;
    if(action==='pay'&&!window.confirm('Pastikan dana '+formatRupiah(b.totalPrice)+' benar-benar diterima melalui '+paymentMethod+'.'))return;
    if(action==='reject'&&!window.confirm('Tolak booking '+b.bookingCode+'? Kursi akan dilepas dan komisi dikembalikan.'))return;
    setBusyAction(true);setNotice(null);
    try{
      const res=await fetch('/api/conductor/checkin',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({code:b.bookingCode,action,paymentMethod})});
      const data=await res.json() as {booking?:BookingRecord;error?:string};
      if(!res.ok||!data.booking)throw Error(data.error||'Gagal memperbarui booking.');
      setNotice({type:'ok',text:(action==='pay'?'Pembayaran LUNAS. Lanjut CHECK-IN.':action==='reject'?'Booking ditolak, kursi dilepas.':'CHECK-IN berhasil.')+' '+b.passengerName});
      setManualBooking(data.booking);
      setManualCode(data.booking.bookingCode||'');
      setLocalChanges(prev=>({...prev,[data.booking!.id]:data.booking!}));
      setPageBookings(prev=>prev?.map(x=>x.id===data.booking!.id?data.booking!:x)??null);
    }catch(e){setNotice({type:'err',text:e instanceof Error?e.message:'Gagal menghubungi server.'});}finally{setBusyAction(false);}
  };
  const renderActions=(b:BookingRecord)=>{
    if(b.status==='checked_in')return <span className="text-emerald-400 font-bold">SUDAH CHECK-IN</span>;
    if(b.paymentStatus==='pending')return <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busyAction} onClick={()=>void handleAction(b,'pay','CASH')} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold disabled:opacity-50">BAYAR CASH</button>
      <button type="button" disabled={busyAction} onClick={()=>void handleAction(b,'pay','TRANSFER')} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold disabled:opacity-50">BAYAR TRANSFER</button>
      <button type="button" disabled={busyAction} onClick={()=>void handleAction(b,'reject')} className="rounded-lg bg-red-700 px-3 py-2 text-xs font-bold disabled:opacity-50">TOLAK</button></div>;
    if(b.paymentStatus==='paid'||b.paymentStatus==='recovered')return <button type="button" disabled={busyAction} onClick={()=>void handleAction(b,'checkin')} className="rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold disabled:opacity-50">CHECK-IN</button>;
    return <span className="text-red-400 font-bold">DITOLAK / HANGUS</span>;
  };

  const handleWalkInBooking = async (e: FormEvent) => {
    e.preventDefault();
    if (!inspectedDetail || inspectedDetail.status !== 'available') {
      setNotice({ type: 'err', text: 'Pilih kursi kosong (hijau) terlebih dahulu.' });
      return;
    }
    if (walkInName.trim().length < 2) {
      setNotice({ type: 'err', text: 'Nama penumpang wajib diisi.' });
      return;
    }
    if (!isValidWhatsapp(walkInWa)) {
      setNotice({ type: 'err', text: 'Nomor WhatsApp wajib diisi dengan format valid.' });
      return;
    }

    setBusyAction(true);
    setNotice(null);
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          routeId: activeRoute.id,
          passengerName: walkInName.trim(),
          whatsapp: walkInWa.trim(),
          date,
          departureTime,
          seatNumbers: [inspectedSeat],
          source: 'kondektur',
        }),
      });
      const data = (await res.json()) as { booking?: BookingRecord; error?: string };
      if (!res.ok || !data.booking) {
        setNotice({ type: 'err', text: data.error ?? 'Gagal memesan kursi.' });
        await onRefresh();
        return;
      }
      setWalkInName('');
      setWalkInWa('');
      setNotice({
        type: 'ok',
        text: `Booking ${data.booking.bookingCode} dibuat. Pilih CASH atau TRANSFER setelah dana diterima.`,
      });
      onOrderCreated?.(data.booking);
      await onRefresh();
    } catch {
      setNotice({ type: 'err', text: 'Gagal menghubungi server.' });
    } finally {
      setBusyAction(false);
    }
  };

  const stats = manifest?.stats ?? {
    totalSeats: seatCount,
    availableCount: seatCount,
    bookedCount: 0,
    checkedInCount: 0,
    blockedCount: 0,
    revenue: 0,
  };

  const totalRows = Math.ceil(seatDefs.length / colsPerRow);
  const gridTemplateCols =
    seatLayout === '2-2'
      ? 'grid-cols-[1fr_1fr_24px_1fr_1fr]'
      : seatLayout === '2-1'
        ? 'grid-cols-[1fr_1fr_24px_1fr]'
        : 'grid-cols-[1fr_24px_1fr_1fr]';

  return (
    <div className="flex flex-1 flex-col overflow-y-auto bg-[#0B1120] p-4 sm:p-6 space-y-5">
      {/* Top schedule and live code queue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end rounded-2xl border border-white/10 bg-[#111827] p-4">
        <div className="lg:col-span-4 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs text-slate-400">
                {manifest ? `${manifest.busName} · ${manifest.conductorName}` : 'Panel Operasional Kondektur'}
              </p>
              <h2 className="font-display text-lg font-bold text-white" data-testid="conductor-route-title">
                {activeRoute.name}
              </h2>
              <p className="text-xs text-slate-400 tabular-nums">
                {formatIndonesianDate(date)} · {departureTime} WIB
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onSwapRoute}
                aria-label="Tukar arah perjalanan"
                title="Tukar arah perjalanan"
                data-testid="conductor-swap-btn"
                className="inline-flex min-h-[38px] items-center gap-1 rounded-xl border border-orange-500/40 bg-orange-500/15 px-2.5 text-xs font-bold text-orange-400 hover:bg-orange-500 hover:text-slate-950 whitespace-nowrap transition-colors"
              >
                <span>⇅</span>
                <span>Tukar</span>
              </button>
              <button
                type="button"
                onClick={onLogout}
                title={`Keluar (${conductorEmail})`}
                className="inline-flex min-h-[38px] items-center justify-center rounded-xl border border-white/15 bg-slate-900 px-2.5 text-xs text-slate-300 hover:text-white"
                aria-label="Keluar sesi kondektur"
              >
                <LogOut className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              aria-label="Pilih arah rute kondektur"
              value={activeRoute.id}
              onChange={(e) => onRouteChange(e.target.value)}
              className="min-h-[36px] rounded-lg border border-white/15 bg-slate-900 px-2.5 text-xs font-medium text-slate-200 focus:border-orange-500 focus:outline-none"
            >
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-400 truncate" title={activeRoute.stops.join(' → ')}>
              Petugas: <span className="font-mono text-slate-300">{conductorEmail}</span>
            </p>
          </div>
        </div>

        <div className="lg:col-span-2">
          <label htmlFor="cond-date" className="block text-xs font-medium text-slate-300 mb-1">
            Tanggal
          </label>
          <input
            id="cond-date"
            type="date"
            value={date}
            onChange={(e) => onDateChange(e.target.value)}
            className="min-h-[42px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-sm text-white focus:border-orange-500 focus:outline-none tabular-nums"
          />
        </div>

        <div className="lg:col-span-2">
          <label htmlFor="cond-time" className="block text-xs font-medium text-slate-300 mb-1">
            Jam Keberangkatan
          </label>
          <select
            id="cond-time"
            value={departureTime}
            onChange={(e) => onTimeChange(e.target.value)}
            className="min-h-[42px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-sm text-white focus:border-orange-500 focus:outline-none"
          >
            {activeSchedules.map((s) => (
              <option key={s.time} value={s.time}>
                {s.label}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-4 text-sm text-slate-300">Mode hemat: cek kode atau muat daftar saat diperlukan. Tidak ada refresh otomatis.</div>
      </div>
      <section className="rounded-2xl border border-emerald-500/40 bg-[#111827] p-4 space-y-3">
        <h2 className="text-lg font-bold text-white">CEK KODE BOOKING</h2>
        <form onSubmit={e=>{e.preventDefault();void checkCode();}} className="flex flex-wrap gap-2"><input value={manualCode} onChange={e=>setManualCode(e.target.value.toUpperCase())} placeholder="M3C-..." className="min-w-0 flex-1 rounded-xl bg-slate-900 border border-white/15 p-3 text-white font-mono"/><button disabled={busyAction} className="rounded-xl bg-orange-500 px-4 py-3 font-bold text-slate-950">CEK / REFRESH</button></form>
        {manualBooking&&<article className="rounded-xl border border-white/15 bg-slate-900 p-3 space-y-2">
          <div className="flex flex-wrap justify-between gap-2"><strong>{manualBooking.passengerName}</strong><strong className={manualBooking.paymentStatus==='paid'||manualBooking.paymentStatus==='recovered'?'text-emerald-400':'text-red-400'}>{manualBooking.status==='checked_in'?'SUDAH CHECK-IN':manualBooking.paymentStatus==='pending'?'BELUM BAYAR':manualBooking.paymentStatus==='paid'||manualBooking.paymentStatus==='recovered'?'SUDAH LUNAS':'DITOLAK / HANGUS'}</strong></div>
          <p className="font-mono text-orange-300 break-all">{manualBooking.bookingCode}</p><p>{manualBooking.route} · Kursi {manualBooking.seatNumbers.join(', ')}</p><p>{formatIndonesianDate(manualBooking.date)} · {manualBooking.departureTime} WIB</p><p className="font-bold">{formatRupiah(manualBooking.totalPrice)}</p>{renderActions(manualBooking)}
        </article>}
        <button type="button" disabled={busyAction} onClick={()=>void loadPage()} className="rounded-xl bg-slate-800 px-4 py-3 text-xs font-bold text-white">MUAT DAFTAR BOOKING (20)</button>
        {pageBus===(manifest?.busId||activeRoute.busId)&&pageBookings?.map(b=><article key={b.id} className="rounded-xl border border-white/15 p-3 space-y-2">
          <p className="font-bold">{b.passengerName} · {b.bookingCode}</p><p>{b.route} · {b.date} · {b.departureTime} WIB · Kursi {b.seatNumbers.join(', ')}</p><p>{formatRupiah(b.totalPrice)} · <strong className={b.paymentStatus==='paid'||b.paymentStatus==='recovered'?'text-emerald-400':'text-red-400'}>{b.status==='checked_in'?'SUDAH CHECK-IN':b.paymentStatus==='pending'?'BELUM BAYAR':b.paymentStatus==='paid'||b.paymentStatus==='recovered'?'SUDAH LUNAS':'DITOLAK / HANGUS'}</strong></p>{b.arrivalRequestedAt&&<p className="text-xs text-sky-300">Penumpang sudah CEK KODE</p>}{renderActions(b)}
        </article>)}
        {pageBus===(manifest?.busId||activeRoute.busId)&&nextCursor&&<button type="button" disabled={busyAction} onClick={()=>void loadPage(nextCursor)} className="rounded-xl bg-slate-800 p-3 text-white text-xs font-bold">HALAMAN BERIKUTNYA</button>}
      </section>

      <button type="button" disabled={loading||busyAction} onClick={()=>void onRefresh()} className="rounded-xl bg-slate-800 px-4 py-3 text-xs font-bold text-white">{loading?'MEMUAT...':'MUAT / SEGARKAN MANIFEST KURSI'}</button>
      {manifest&&<>
      {/* 4 KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/10 bg-[#111827] p-4">
          <p className="text-xs text-slate-400">Kursi Terisi</p>
          <p className="mt-1 font-display text-2xl font-bold text-white tabular-nums">
            {stats.bookedCount} / {stats.totalSeats}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#111827] p-4">
          <p className="text-xs text-slate-400">Kursi Tersedia</p>
          <p className="mt-1 font-display text-2xl font-bold text-emerald-400 tabular-nums">
            {stats.availableCount}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#111827] p-4">
          <p className="text-xs text-slate-400">Sudah Check-In</p>
          <p className="mt-1 font-display text-2xl font-bold text-orange-400 tabular-nums">
            {stats.checkedInCount}
          </p>
        </div>
        <div className="rounded-xl border border-white/10 bg-[#111827] p-4">
          <p className="text-xs text-slate-400">Total Pendapatan</p>
          <p className="mt-1 font-display text-2xl font-bold text-white tabular-nums">
            {formatRupiah(stats.revenue)}
          </p>
        </div>
      </div>

      </>}
      {notice && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs font-medium ${
            notice.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
              : 'border-red-500/40 bg-red-950/60 text-red-200'
          }`}
        >
          {notice.text}
        </div>
      )}

      {manifest&&<>
      {/* Main Split: 3D/2D Seat Inspector + Passenger Manifest */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-5 space-y-4">
          <div className="rounded-2xl border border-white/10 bg-[#111827] overflow-hidden">
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-3">
              <div>
                <h3 className="font-display text-sm font-bold text-white">
                  Status Kursi ({seatCount} Kursi · {seatLayout})
                </h3>
                <p className="text-[11px] text-slate-400">
                  Sentuh kursi untuk cek penumpang dan sahkan pembayaran
                </p>
              </div>
              <div className="flex items-center gap-1 rounded-lg bg-slate-900 p-1">
                <button
                  type="button"
                  onClick={() => setViewMode('3d')}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                    viewMode === '3d' ? 'bg-orange-500 text-slate-950' : 'text-slate-300'
                  }`}
                >
                  3D Kabin
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('grid')}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold ${
                    viewMode === 'grid' ? 'bg-orange-500 text-slate-950' : 'text-slate-300'
                  }`}
                >
                  Denah {seatCount}
                </button>
              </div>
            </div>

            {viewMode === '3d' ? (
              <div className="relative h-[320px] w-full">
                <BusCabin3D
                  seats={publicSeats}
                  selectedSeats={
                    inspectedDetail?.status === 'available' ? [inspectedSeat] : []
                  }
                  cameraPreset={cameraPreset}
                  cameraRequestTick={cameraRequestTick}
                  zoomRequest={zoomRequest}
                  roofOpen={true}
                  routeLedLabel={activeRoute.ledLabel}
                  seatCount={seatCount}
                  seatLayout={seatLayout}
                  onSeatTap={(num) => setInspectedSeat(num)}
                />
                <div className="absolute bottom-2 left-2 right-2 flex flex-wrap items-center justify-between gap-1 rounded-xl border border-white/10 bg-[#0F172A]/95 p-1.5">
                  <div className="flex gap-1">
                    {(['overview', 'front', 'top'] as CameraPresetId[]).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setCameraPreset(preset);
                          setCameraRequestTick((t) => t + 1);
                        }}
                        className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${
                          cameraPreset === preset
                            ? 'bg-orange-500 text-slate-950'
                            : 'bg-slate-800 text-slate-200'
                        }`}
                      >
                        {preset === 'overview' ? '360°' : preset === 'front' ? 'Depan' : 'Atas'}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setZoomRequest((z) => ({ delta: 1, tick: z.tick + 1 }))}
                      className="rounded-lg bg-slate-800 p-1.5 text-slate-200"
                      aria-label="Zoom in"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoomRequest((z) => ({ delta: -1, tick: z.tick + 1 }))}
                      className="rounded-lg bg-slate-800 p-1.5 text-slate-200"
                      aria-label="Zoom out"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="p-4 space-y-2">
                {Array.from({ length: totalRows }, (_, rIdx) => rIdx + 1).map((row) => {
                  const rowSeats = seatDefs.filter((s) => s.row === row);
                  return (
                    <div key={row} className={`grid ${gridTemplateCols} gap-2 items-center`}>
                      {rowSeats.map((s, idx) => {
                        const detail = manifest?.seats.find((d) => d.seatNumber === s.number);
                        const st = detail?.status ?? 'available';
                        const isInspected = inspectedSeat === s.number;

                        let cls = 'bg-emerald-600/20 border-emerald-500/50 text-emerald-300';
                        if (st === 'booked') {
                          cls = 'bg-red-600/25 border-red-500/50 text-red-200';
                        } else if (st === 'checked_in' || st === 'blocked') {
                          cls = 'bg-slate-700 border-slate-500 text-slate-200';
                        }
                        if (isInspected) {
                          cls += ' ring-2 ring-orange-400';
                        }

                        return (
                          <div key={s.number} className="contents">
                            {idx === leftCols && rightCols > 0 && (
                              <div className="text-center text-xs text-slate-500">{row}</div>
                            )}
                            <button
                              type="button"
                              onClick={() => setInspectedSeat(s.number)}
                              className={`min-h-[44px] rounded-xl border px-2 py-1.5 text-center transition-colors ${cls}`}
                            >
                              <div className="font-mono text-xs font-bold tabular-nums">
                                {s.label}
                              </div>
                              <div className="truncate text-[10px] opacity-85">
                                {detail?.booking
                                  ? detail.booking.passengerName.split(' ')[0]
                                  : st === 'blocked'
                                    ? 'Ditutup'
                                    : 'Kosong'}
                              </div>
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Seat Inspector / Action Card */}
          <div className="rounded-2xl border border-white/10 bg-[#111827] p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
              <div>
                <h4 className="font-display text-base font-bold text-white">
                  Kursi {inspectedDef.label}
                </h4>
                <p className="text-xs text-slate-400">{inspectedDef.positionLabel}</p>
              </div>
              <span
                className={`text-xs font-semibold ${
                  inspectedDetail?.status === 'booked'
                    ? 'text-red-400'
                    : inspectedDetail?.status === 'checked_in' || inspectedDetail?.status === 'blocked'
                      ? 'text-slate-300'
                      : 'text-emerald-400'
                }`}
              >
                {inspectedDetail?.status === 'booked'
                  ? 'Terpesan'
                  : inspectedDetail?.status === 'checked_in'
                    ? 'Sudah Check-In'
                    : inspectedDetail?.status === 'blocked'
                      ? 'Ditutup Admin'
                      : 'Tersedia'}
              </span>
            </div>

            {inspectedDetail?.status === 'blocked' ? (
              <p className="rounded-xl border border-white/10 bg-slate-900 p-3 text-xs text-slate-300">
                Kursi ini ditutup sementara oleh Administrator ({inspectedDetail.blockReason || 'Kebijakan Operasional'}).
              </p>
            ) : inspectedDetail?.booking ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 text-xs">
                  <div>
                    <p className="text-slate-400">Penumpang</p>
                    <p className="font-semibold text-white">
                      {inspectedDetail.booking.passengerName}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">WhatsApp</p>
                    <p className="font-mono text-slate-200 tabular-nums">
                      {inspectedDetail.booking.whatsapp}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">Kode Booking Resmi</p>
                    <p className="font-mono text-orange-400">
                      {inspectedDetail.booking.bookingCode || inspectedDetail.booking.id}
                    </p>
                    <p className={'text-[10px] font-semibold '+(inspectedDetail.booking.paymentStatus==='pending'?'text-red-400':'text-emerald-400')}>
                      {inspectedDetail.booking.paymentStatus==='pending'?'BELUM BAYAR':'SUDAH LUNAS'}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">Kursi Pesanan</p>
                    <p className="font-mono text-slate-200">
                      {inspectedDetail.booking.seatNumbers
                        .map((n) => String(n).padStart(2, '0'))
                        .join(', ')}
                    </p>
                  </div>
                </div>

                <p className="text-sm text-white">{inspectedDetail.booking.route} · {formatRupiah(inspectedDetail.booking.totalPrice)}</p>
                {renderActions(inspectedDetail.booking)}
              </div>
            ) : (
              <form onSubmit={handleWalkInBooking} className="space-y-2.5">
                <p className="text-xs text-slate-400 flex items-center gap-1.5">
                  <UserPlus className="h-3.5 w-3.5 text-emerald-400" />
                  <span>Pemesanan Langsung (On-Spot) untuk Kursi {inspectedDef.label}</span>
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    value={walkInName}
                    onChange={(e) => setWalkInName(e.target.value)}
                    placeholder="Nama Penumpang"
                    className="min-h-[42px] rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 focus:outline-none"
                  />
                  <input
                    type="tel"
                    value={walkInWa}
                    onChange={(e) => setWalkInWa(e.target.value)}
                    placeholder="No. WhatsApp (08...)"
                    className="min-h-[42px] rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 focus:outline-none tabular-nums"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busyAction}
                  className="min-h-[42px] w-full rounded-xl bg-orange-500 text-xs font-bold text-slate-950 hover:bg-orange-400 disabled:opacity-60"
                >
                  Pesan Kursi {inspectedDef.label} · {formatRupiah(manifest?.pricePerSeat ?? activeRoute.basePrice)}
                </button>
              </form>
            )}
          </div>
        </div>

        {/* Right: Passenger Manifest List */}
        <div className="xl:col-span-7 rounded-2xl border border-white/10 bg-[#111827] flex flex-col overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-white/10 p-4">
            <div>
              <h3 className="font-display text-base font-bold text-white">
                Manifest Penumpang ({filteredBookings.length})
              </h3>
              <p className="text-xs text-slate-400">
                Booking belum bayar dan lunas. Pastikan dana diterima sebelum sahkan.
              </p>
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Cari nama, WA, kursi, kode..."
                className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 pl-9 pr-3 text-xs text-white placeholder:text-slate-500 focus:border-orange-500 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex-1 overflow-x-auto">
            {loading && !manifest ? (
              <div className="p-8 text-center text-sm text-slate-400">
                Memuat manifest penumpang...
              </div>
            ) : filteredBookings.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-400">
                Belum ada booking pada jadwal ini.
              </div>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/10 bg-slate-900/60 text-slate-400">
                  <tr>
                    <th className="px-4 py-3 font-semibold">Kursi</th>
                    <th className="px-4 py-3 font-semibold">Penumpang</th>
                    <th className="px-4 py-3 font-semibold">Kode & Status</th>
                    <th className="px-4 py-3 font-semibold text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {filteredBookings.map((b) => (
                    <tr key={b.id} className="hover:bg-slate-900/40 transition-colors">
                      <td className="px-4 py-3 font-mono font-bold text-orange-400 tabular-nums whitespace-nowrap">
                        {b.seatNumbers.map((n) => String(n).padStart(2, '0')).join(', ')}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-semibold text-white">{b.passengerName}</p>
                        <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                          {b.whatsapp}
                          {b.boardingStop && b.alightingStop
                            ? ` · ${b.boardingStop} → ${b.alightingStop}`
                            : ''}
                        </p>
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-[11px] font-semibold text-orange-300">
                          {b.bookingCode || b.id}
                        </p><p className="text-xs text-slate-300">{[b.busPoName,b.busName,b.busVehicleCode||b.busCodeNumber].filter(Boolean).join(' · ')} · {b.departureTime} WIB</p>
                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                          <span className={'rounded px-1.5 py-0.5 text-[10px] font-bold '+(b.paymentStatus==='pending'?'bg-red-500/20 text-red-300':'bg-emerald-500/20 text-emerald-300')}>
                            {b.paymentStatus==='pending'?'BELUM BAYAR':`SUDAH LUNAS${b.paymentMethod?' - '+b.paymentMethod:''}`}
                          </span>
                          <span
                            className={`text-[11px] font-semibold ${
                              b.status === 'checked_in' ? 'text-emerald-400' : 'text-amber-400'
                            }`}
                          >
                            {b.status === 'checked_in' ? 'Sudah Check-In' : 'Menunggu Naik'}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <p className="mb-2 text-white font-bold">{formatRupiah(b.totalPrice)}</p>
                        {renderActions(b)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>

      </>}
    </div>
  );
}
