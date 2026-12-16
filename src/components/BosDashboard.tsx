import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bus,
  Clock,
  CreditCard,
  Download,
  ExternalLink,
  LogOut,
  Plus,
  QrCode,
  RefreshCw,
  Share2,
  ShieldCheck,
  Ticket,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react';
import {
  BOS_BRAND,
  formatIndonesianDate,
  formatRupiah,
  getLocalTodayDate,
} from '../constants/busConfig.ts';
import type {
  BookingRecord,
  BosOverviewResponse,
  BusUnit,
  ScheduleSlot,
} from '../types/bus.ts';
import {
  downloadBosFinancialPdf,
  shareBosFinancialPdf,
  type PdfReportPeriod,
} from '../utils/pdfReport.ts';

declare global {
  interface Window {
    snap?: {
      pay: (
        snapToken: string,
        callbacks?: {
          onSuccess?: () => void;
          onPending?: () => void;
          onError?: () => void;
          onClose?: () => void;
        },
      ) => void;
    };
  }
}

interface BosDashboardProps {
  token: string;
  email: string;
  onLogout: () => void;
  onOpenTicket: (booking: BookingRecord) => void;
}

export default function BosDashboard({
  token,
  email,
  onLogout,
  onOpenTicket,
}: BosDashboardProps) {
  const [data, setData] = useState<BosOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Driver CRUD state
  const [driverBusId, setDriverBusId] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverPhone, setDriverPhone] = useState('');
  const [driverLicense, setDriverLicense] = useState('SIM-B1');

  // Schedule editor drafts (when canManageBusSchedule is enabled)
  const [scheduleDrafts, setScheduleDrafts] = useState<Record<string, ScheduleSlot[]>>({});

  // PDF Report filter
  const [pdfPeriod, setPdfPeriod] = useState<PdfReportPeriod>('monthly');
  const [pdfDate, setPdfDate] = useState(() => getLocalTodayDate());

  const fetchOverview = useCallback(async (background = false) => {
    if (!background) setLoading(true);
    try {
      const res = await fetch('/api/bos/overview', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.status === 401 || res.status === 403) {
        onLogout();
        return;
      }
      if (!res.ok) throw new Error('Gagal memuat data');
      const json = (await res.json()) as BosOverviewResponse;
      setData(json);
      if (!background && json.buses.length > 0) {
        setDriverBusId((prev) => prev || json.buses[0].id);
        const schedMap: Record<string, ScheduleSlot[]> = {};
        for (const b of json.buses) {
          schedMap[b.id] = b.schedules.map((s) => ({ ...s }));
        }
        setScheduleDrafts(schedMap);
      }
    } catch {
      if (!background) setToast({ type: 'err', text: 'Gagal memuat data operasional Bos Bus.' });
    } finally {
      if (!background) setLoading(false);
    }
  }, [token, onLogout]);

  useEffect(() => {
    void fetchOverview();
  }, [fetchOverview]);

  const handleToggleBusSchedule = (bus: BusUnit, time: string) => {
    const current = scheduleDrafts[bus.id] ?? bus.schedules;
    const next = current.map((s) => (s.time === time ? { ...s, active: !s.active } : s));
    setScheduleDrafts((prev) => ({ ...prev, [bus.id]: next }));
  };

  const handleSaveBusSchedules = async (busId: string) => {
    const schedules = scheduleDrafts[busId];
    if (!schedules) return;
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch(`/api/bos/buses/${encodeURIComponent(busId)}/schedules`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ schedules }),
      });
      const json = (await res.json()) as BosOverviewResponse & { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menyimpan jadwal keberangkatan.' });
        return;
      }
      setData(json);
      setToast({ type: 'ok', text: 'Jadwal keberangkatan armada berhasil diperbarui.' });
    } catch {
      setToast({ type: 'err', text: 'Gagal menyimpan jadwal armada.' });
    } finally {
      setBusy(false);
    }
  };

  const handleAddDriver = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/bos/drivers', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          busId: driverBusId,
          name: driverName,
          phone: driverPhone,
          licenseNumber: driverLicense,
        }),
      });
      const json = (await res.json()) as BosOverviewResponse & { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal menambahkan sopir.' });
        return;
      }
      setData(json);
      setDriverName('');
      setDriverPhone('');
      setToast({ type: 'ok', text: 'Data sopir berhasil ditambahkan.' });
    } catch {
      setToast({ type: 'err', text: 'Gagal menghubungi server.' });
    } finally {
      setBusy(false);
    }
  };

  const handleToggleDriver = async (driverId: string, active: boolean) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/bos/drivers/${encodeURIComponent(driverId)}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ active: !active }),
      });
      const json = (await res.json()) as BosOverviewResponse & { error?: string };
      if (res.ok) {
        setData(json);
        setToast({ type: 'ok', text: 'Status sopir diperbarui.' });
      } else {
        setToast({ type: 'err', text: json.error || 'Gagal memperbarui status sopir.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDriver = async (driverId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/bos/drivers/${encodeURIComponent(driverId)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json()) as BosOverviewResponse & { error?: string };
      if (res.ok) {
        setData(json);
        setToast({ type: 'ok', text: 'Sopir dihapus dari daftar armada.' });
      } else {
        setToast({ type: 'err', text: json.error || 'Gagal menghapus sopir.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleClearHistory = async () => {
    setBusy(true);
    setToast(null);
    try {
      const res=await fetch('/api/bos/history',{method:'DELETE',headers:{Authorization:`Bearer ${token}`}});
      const json=await res.json() as BosOverviewResponse & {error?:string;deletedCount?:number};
      if(!res.ok){
        setToast({type:'err',text:json.error||'Gagal menghapus riwayat.'});
        await fetchOverview(true);
        return;
      }
      setData(json);
      setToast({type:'ok',text:`${json.deletedCount??0} riwayat transaksi dihapus. Tiket aktif tetap tersedia.`});
    }catch{
      setToast({type:'err',text:'Gagal menghubungi server. Muat ulang dan coba lagi.'});
      await fetchOverview(true);
    }finally{setBusy(false);}
  };

  const handleDownloadPdf = () => {
    if (!data) return;
    const filename = downloadBosFinancialPdf(data, { period: pdfPeriod, referenceDate: pdfDate });
    setToast({ type: 'ok', text: `Laporan PDF armada diunduh: ${filename}` });
  };

  const handleSharePdf = async () => {
    if (!data) return;
    const res = await shareBosFinancialPdf(data, { period: pdfPeriod, referenceDate: pdfDate });
    setToast({
      type: 'ok',
      text:
        res.method === 'native'
          ? 'Laporan keuangan armada dibagikan.'
          : 'PDF diunduh dan ringkasan disalin ke clipboard.',
    });
  };


  return (
    <div className="flex-1 overflow-y-auto bg-[#0B1120] p-3 sm:p-6 space-y-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#111827] p-4">
        <div className="min-w-0">
          <p className="text-xs text-slate-400 truncate">
            {BOS_BRAND} · {data?.boss.companyLabel || 'Pemilik Armada'}
          </p>
          <h1 className="font-display text-lg sm:text-xl font-bold text-white truncate">
            {data?.boss.name || 'Dashboard Bos Bus'}
          </h1>
          <p className="font-mono text-[11px] text-emerald-400 truncate">{email}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchOverview()}
            disabled={loading || busy}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Segarkan</span>
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/15 px-3 text-xs font-semibold text-slate-300 hover:bg-slate-800"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Keluar</span>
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

      {!data ? (
        <div className="rounded-2xl border border-white/10 bg-[#111827] p-8 text-center text-sm text-slate-400">
          Memuat data armada milik Anda...
        </div>
      ) : (
        <>
          {/* 4 KPI Cards (Strictly Owned Buses Only) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-white/10 bg-[#111827] p-4">
              <p className="text-xs text-slate-400">Pendapatan Bersih Tiket</p>
              <p className="mt-1 font-display text-xl sm:text-2xl font-bold text-white tabular-nums">
                {formatRupiah(data.totals.netEarnings)}
              </p>
              <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
                Bruto {formatRupiah(data.totals.grossRevenue)} · Komisi {formatRupiah(data.totals.commissionTotal)}
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#111827] p-4">
              <p className="text-xs text-slate-400">Armada Bus Milik Saya</p>
              <p className="mt-1 font-display text-xl sm:text-2xl font-bold text-orange-400 tabular-nums">
                {data.buses.length} Unit
              </p>
              <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
                {data.totals.totalBookings} tiket terbayar
              </p>
            </div>
            <div className="rounded-xl border border-white/10 bg-[#111827] p-4">
              <p className="text-xs text-slate-400">Sopir Aktif</p>
              <p className="mt-1 font-display text-xl sm:text-2xl font-bold text-white tabular-nums">
                {data.totals.activeDrivers} / {data.drivers.length}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">Khusus armada milik Anda</p>
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            {/* Left Column: Owned Buses & Schedules */}
            <div className="xl:col-span-5 space-y-5">
              {/* Owned Buses and Schedule Management */}
              <div className="rounded-2xl border border-white/10 bg-[#111827] p-4 sm:p-5 space-y-3">
                <h2 className="font-display text-sm font-bold text-white flex items-center gap-2">
                  <Bus className="h-4 w-4 text-orange-400" />
                  <span>Armada Bus Milik Anda ({data.buses.length})</span>
                </h2>
                {data.buses.map((bus) => {
                  const slots = scheduleDrafts[bus.id] ?? bus.schedules;
                  return (
                    <div
                      key={bus.id}
                      className="rounded-xl border border-white/10 bg-slate-900 p-3.5 text-xs space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-display font-bold text-white">{bus.name}</span>

                      </div>
                      <p className="text-slate-400">
                        {bus.codeNumber} · {bus.seatCount} Kursi ({bus.seatLayout}) ·{' '}
                        <span className={bus.active ? 'text-emerald-400' : 'text-red-400'}>
                          {bus.active ? 'Aktif' : 'Nonaktif'}
                        </span>
                      </p>
                      <p className="text-slate-300">
                        Kondektur: {bus.conductorName} ({bus.conductorPhone || '-'})
                      </p>

                      {data.boss.permissions?.canManageBusSchedule && (
                        <div className="border-t border-white/10 pt-2.5 space-y-2">
                          <p className="flex items-center gap-1 text-[11px] font-semibold text-slate-300">
                            <Clock className="h-3.5 w-3.5 text-orange-400" />
                            <span>Atur Jadwal Keberangkatan:</span>
                          </p>
                          <div className="flex flex-wrap gap-1.5">
                            {slots.map((slot) => (
                              <button
                                key={slot.time}
                                type="button"
                                onClick={() => handleToggleBusSchedule(bus, slot.time)}
                                className={`min-h-[32px] rounded-lg px-2.5 text-[11px] font-mono font-semibold transition-colors ${
                                  slot.active
                                    ? 'bg-emerald-600/30 text-emerald-200 border border-emerald-500/40'
                                    : 'bg-slate-800 text-slate-400 border border-white/10'
                                }`}
                              >
                                {slot.time}
                              </button>
                            ))}
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleSaveBusSchedules(bus.id)}
                            className="min-h-[36px] rounded-lg bg-slate-800 px-3 text-[11px] font-semibold text-white hover:bg-slate-700"
                          >
                            Simpan Jadwal {bus.name}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Right Column: PDF Export (if permitted), Drivers CRUD, Owned Transactions */}
            <div className="xl:col-span-7 space-y-5">
              {/* Financial Report Export (gated by canExportFinance permission) */}
              {data.boss.permissions?.canExportFinance && (
                <div className="rounded-2xl border border-white/10 bg-[#111827] p-4 sm:p-5 space-y-3">
                  <h2 className="font-display text-sm font-bold text-white">
                    Ekspor Laporan Keuangan Armada (PDF)
                  </h2>
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 text-xs">
                    <select
                      value={pdfPeriod}
                      onChange={(e) => setPdfPeriod(e.target.value as PdfReportPeriod)}
                      className="min-h-[40px] rounded-xl border border-white/15 bg-slate-900 px-3 text-white"
                    >
                      <option value="daily">Harian</option>
                      <option value="weekly">Mingguan</option>
                      <option value="monthly">Bulanan</option>
                      <option value="by_bus">Semua Armada Anda</option>
                    </select>
                    <input
                      type="date"
                      value={pdfDate}
                      onChange={(e) => setPdfDate(e.target.value)}
                      className="min-h-[40px] rounded-xl border border-white/15 bg-slate-900 px-3 text-white"
                    />
                    <button
                      type="button"
                      onClick={handleDownloadPdf}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-3 font-bold text-white hover:bg-emerald-500"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Unduh PDF</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSharePdf()}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-3 font-semibold text-white hover:bg-slate-700"
                    >
                      <Share2 className="h-3.5 w-3.5" />
                      <span>Bagikan</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Driver Management */}
              <div className="rounded-2xl border border-white/10 bg-[#111827] p-4 sm:p-5 space-y-4">
                <h2 className="font-display text-sm font-bold text-white flex items-center gap-2">
                  <UserCheck className="h-4 w-4 text-orange-400" />
                  <span>Kelola Sopir Armada</span>
                </h2>

                <form onSubmit={handleAddDriver} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                  <select
                    value={driverBusId}
                    onChange={(e) => setDriverBusId(e.target.value)}
                    className="min-h-[40px] rounded-xl border border-white/15 bg-slate-900 px-2.5 text-xs text-white"
                  >
                    {data.buses.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    required
                    value={driverName}
                    onChange={(e) => setDriverName(e.target.value)}
                    placeholder="Nama Sopir"
                    className="min-h-[40px] rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white"
                  />
                  <input
                    type="tel"
                    value={driverPhone}
                    onChange={(e) => setDriverPhone(e.target.value)}
                    placeholder="No. HP (08...)"
                    className="min-h-[40px] rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={driverLicense}
                      onChange={(e) => setDriverLicense(e.target.value)}
                      placeholder="SIM B1"
                      className="min-h-[40px] w-24 rounded-xl border border-white/15 bg-slate-900 px-2.5 text-xs text-white"
                    />
                    <button
                      type="submit"
                      disabled={busy || data.buses.length === 0}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1 rounded-xl bg-orange-500 px-3 text-xs font-bold text-slate-950 hover:bg-orange-400"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Tambah</span>
                    </button>
                  </div>
                </form>

                <div className="space-y-2">
                  {data.drivers.length === 0 ? (
                    <p className="text-xs text-slate-400">Belum ada sopir terdaftar.</p>
                  ) : (
                    data.drivers.map((drv) => {
                      const busName =
                        data.buses.find((b) => b.id === drv.busId)?.name || drv.busId;
                      return (
                        <div
                          key={drv.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-slate-900 px-3.5 py-2.5 text-xs"
                        >
                          <div>
                            <p className="font-semibold text-white">
                              {drv.name} · <span className="text-orange-400">{busName}</span>
                            </p>
                            <p className="text-[11px] text-slate-400 font-mono">
                              {drv.phone || '-'} · {drv.licenseNumber}
                            </p>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleToggleDriver(drv.id, drv.active)}
                              className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-semibold ${
                                drv.active
                                  ? 'bg-emerald-600/25 text-emerald-300'
                                  : 'bg-slate-800 text-slate-300'
                              }`}
                            >
                              {drv.active ? 'Aktif' : 'Nonaktif'}
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void handleDeleteDriver(drv.id)}
                              className="min-h-[34px] min-w-[34px] inline-flex items-center justify-center rounded-lg bg-red-600/20 text-red-300 hover:bg-red-600/35"
                              aria-label={`Hapus sopir ${drv.name}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>

              {/* Owned Bus Transactions */}
              <div className="rounded-2xl border border-white/10 bg-[#111827] overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3">
                  <div>
                    <h2 className="font-display text-sm font-bold text-white">
                      Transaksi Tiket Armada Anda ({data.bookings.length})
                    </h2>
                    <p className="text-xs text-slate-400">
                      Hapus riwayat armada sendiri. Tiket aktif hari ini dan berikutnya tetap tersedia.
                    </p>
                  </div>
                  <button type="button" disabled={busy||loading} onClick={()=>void handleClearHistory()}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-red-600 px-3 text-xs font-bold text-white hover:bg-red-500 disabled:opacity-60">
                    <Trash2 className="h-4 w-4"/> Hapus Semua Riwayat
                  </button>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/10 bg-slate-900/60 text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5">Transaksi & Tiket</th>
                        <th className="px-4 py-2.5">Penumpang & Rute</th>
                        <th className="px-4 py-2.5 text-right">Bruto</th>
                        <th className="px-4 py-2.5 text-right">Komisi</th>
                        <th className="px-4 py-2.5 text-right">Bersih Anda</th>
                        <th className="px-4 py-2.5 text-right">Kode</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {data.bookings.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-4 py-6 text-center text-slate-400">
                            Belum ada booking pada armada Anda.
                          </td>
                        </tr>
                      ) : (
                        data.bookings.map((b) => (
                          <tr key={b.id} className="hover:bg-slate-900/40">
                            <td className="px-4 py-2.5 font-mono">
                              <p className="text-orange-400 font-semibold">{b.txId}</p>
                              <p className="text-[11px] text-slate-200">{b.bookingCode || b.id}</p>
                              <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${b.paymentStatus === 'pending' ? 'bg-red-500/20 text-red-300' : b.paymentStatus === 'paid' || b.paymentStatus === 'recovered' ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300'}`}>
                                {b.paymentStatus === 'pending' ? 'BELUM BAYAR' : b.paymentStatus === 'paid' || b.paymentStatus === 'recovered' ? 'SUDAH LUNAS' : b.paymentStatus === 'cancelled' ? 'DITOLAK / HANGUS' : b.paymentStatus}
                              </span>
                              {b.arrivalRequestedAt&&<p className="text-xs text-sky-300">CEK KODE diterima</p>}{b.status==='checked_in'&&<p className="text-xs text-emerald-400">SUDAH CHECK-IN</p>}
                            </td>
                            <td className="px-4 py-2.5">
                              <p className="font-medium text-white">{b.passengerName}</p>
                              <p className="text-[11px] text-slate-400">
                                {b.busName} · {b.route} · {formatIndonesianDate(b.date)}
                              </p>
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-white">
                              {formatRupiah(b.totalPrice)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono tabular-nums text-orange-300">
                              {formatRupiah(b.commissionAmount ?? 0)}
                            </td>
                            <td className="px-4 py-2.5 text-right font-mono font-bold tabular-nums text-emerald-400">
                              {b.paymentStatus === 'paid' || b.paymentStatus === 'recovered' ? formatRupiah(b.netBusRevenue ?? b.totalPrice) : '—'}
                            </td>
                            <td className="px-4 py-2.5 text-right">
                              <button
                                type="button"
                                disabled={!b.bookingCode}
                                onClick={() => onOpenTicket(b)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-slate-800 px-2.5 text-[11px] font-semibold text-slate-200 hover:bg-slate-700"
                              >
                                <Ticket className="h-3.5 w-3.5" />
                                <span>Kode</span>
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
