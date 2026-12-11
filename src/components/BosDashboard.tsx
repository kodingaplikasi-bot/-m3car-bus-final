import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import QRCode from 'qrcode';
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
  Wallet,
} from 'lucide-react';
import {
  BOS_BRAND,
  formatIndonesianDate,
  formatRupiah,
  getLocalTodayDate,
} from '../constants/busConfig.ts';
import { subscribePublicSync } from '../firebase.ts';
import type {
  BookingRecord,
  BosOverviewResponse,
  BossTopupRecord,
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

function getTopupStatusBadge(status: BossTopupRecord['status']): string {
  if (status === 'paid') return 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
  if (status === 'pending') return 'bg-amber-500/20 text-amber-300 border border-amber-500/30';
  return 'bg-red-500/20 text-red-300 border border-red-500/30';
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

  // Top-up request state (pending -> Gateway or Admin verification)
  const [topupBusId, setTopupBusId] = useState('');
  const [topupAmount, setTopupAmount] = useState('250000');
  const [topupMethod, setTopupMethod] = useState('QRIS M3CAR');
  const [topupNote, setTopupNote] = useState('');
  const [activeTopupId, setActiveTopupId] = useState<string | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [renderedQrPayload,setRenderedQrPayload]=useState('');
  const [topupBank,setTopupBank]=useState<{bankName:string;accountNumber:string;accountHolder:string}|null>(null);
  const [bankLoadFailed,setBankLoadFailed]=useState(false);
  const loadBank=useCallback(async()=>{
    try{
      const res=await fetch('/api/bos/topup-bank',{headers:{Authorization:'Bearer '+token},cache:'no-store'});
      if(!res.ok)throw Error('Rekening tidak tersedia');
      const j=await res.json();setTopupBank(j.bank??null);setBankLoadFailed(false);
    }catch{setTopupBank(null);setBankLoadFailed(true);}
  },[token]);
  useEffect(()=>{
    void loadBank();
    const unsub=subscribePublicSync(event=>{if(event==='config_updated'&&!document.hidden)void loadBank();});
    const timer=window.setInterval(()=>{if(!document.hidden)void loadBank();},60000);
    const focus=()=>void loadBank();
    window.addEventListener('focus',focus);
    return()=>{unsub();window.clearInterval(timer);window.removeEventListener('focus',focus);};
  },[loadBank]);
  const [proofRef, setProofRef] = useState('');
  const [proofDataUrl, setProofDataUrl] = useState('');
  const [proofFileName, setProofFileName] = useState('');

  // Per-bus operational balance deduction state
  const [deductBusId, setDeductBusId] = useState('');
  const [deductAmount, setDeductAmount] = useState('50000');
  const [deductType, setDeductType] = useState<'operational_deduction' | 'settlement_payout'>(
    'operational_deduction',
  );
  const [deductDesc, setDeductDesc] = useState('');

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
        setTopupBusId((prev) => prev || json.buses[0].id);
        setDeductBusId((prev) => prev || json.buses[0].id);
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

  // Real-time Firestore public_sync subscription
  useEffect(() => {
    const unsubscribe = subscribePublicSync(() => {
      if (!document.hidden) void fetchOverview(true);
    });
    const interval = window.setInterval(() => { if (!document.hidden) void fetchOverview(true); }, 60000);
    return () => { unsubscribe(); window.clearInterval(interval); };
  }, [fetchOverview]);

  // Render active QRIS M3CAR payload for pending top-ups
  useEffect(() => {
    const payload = data?.activePaymentQr?.qrPayload;
    setRenderedQrPayload('');
    setQrDataUrl('');
    if (!payload) {
      setQrDataUrl('');
      return;
    }
    let alive = true;
    QRCode.toDataURL(payload, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0B1120', light: '#FFFFFF' },
    })
      .then((url) => {
        if (alive) {setQrDataUrl(url);setRenderedQrPayload(payload);}
      })
      .catch(() => {
        if (alive) setQrDataUrl('');
      });
    return () => {
      alive = false;
    };
  }, [data?.activePaymentQr?.qrPayload]);

  const handleCreateTopup = async (e: FormEvent) => {
    e.preventDefault();
    if (topupMethod==='QRIS M3CAR' && !data?.activePaymentQr) {
      setToast({type:'err',text:'QRIS resmi belum aktif. Pilih transfer bank jika rekening tersedia.'});return;
    }
    if (topupMethod==='Transfer Bank' && !topupBank) {
      setToast({type:'err',text:'Rekening resmi belum tersedia. Hubungi Admin Pusat.'});return;
    }
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/bos/topup', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          busId: topupBusId || undefined,
          amount: Number(topupAmount) || 0,
          method: topupMethod,
          note: topupNote,
        }),
      });
      const json = (await res.json()) as BosOverviewResponse & {
        createdTopup?: BossTopupRecord;
        error?: string;
      };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal membuat permintaan isi saldo.' });
        return;
      }
      setData(json);
      setTopupNote('');
      if (json.createdTopup) {
        setActiveTopupId(json.createdTopup.id);
      }
      setToast({
        type: 'ok',
        text: `Permintaan isi saldo ${json.createdTopup?.id || ''} dibuat (status PENDING). Bayar melalui QRIS atau rekening resmi lalu unggah bukti. Saldo bertambah hanya setelah disetujui Admin Pusat.`,
      });
    } catch {
      setToast({ type: 'err', text: 'Gagal menghubungi server.' });
    } finally {
      setBusy(false);
    }
  };

  const handleLaunchTopupMidtrans = async (topupId: string) => {
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch(`/api/bos/topups/${encodeURIComponent(topupId)}/midtrans-snap`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json()) as {
        snapToken?: string;
        redirectUrl?: string;
        clientKey?: string | null;
        snapScriptUrl?: string;
        error?: string;
      };
      if (!res.ok || !json.redirectUrl || !json.snapToken) {
        setToast({
          type: 'err',
          text: json.error || 'Gateway Midtrans tidak tersedia. Gunakan QRIS + bukti bayar.',
        });
        return;
      }

      if (json.clientKey && json.snapScriptUrl) {
        const loaded = await new Promise<boolean>((resolve) => {
          if (window.snap) {
            resolve(true);
            return;
          }
          const existing = document.querySelector<HTMLScriptElement>('script[data-m3car-snap="1"]');
          if (existing) {
            existing.addEventListener('load', () => resolve(Boolean(window.snap)), { once: true });
            existing.addEventListener('error', () => resolve(false), { once: true });
            return;
          }
          const script = document.createElement('script');
          script.src = json.snapScriptUrl!;
          script.dataset.clientKey = json.clientKey!;
          script.dataset.m3carSnap = '1';
          script.async = true;
          script.onload = () => resolve(Boolean(window.snap));
          script.onerror = () => resolve(false);
          document.head.appendChild(script);
        });
        if (loaded && window.snap) {
          window.snap.pay(json.snapToken, {
            onSuccess: () => void handleCheckTopupStatus(topupId),
            onPending: () => void handleCheckTopupStatus(topupId),
            onError: () => void handleCheckTopupStatus(topupId),
            onClose: () => void handleCheckTopupStatus(topupId),
          });
          return;
        }
      }

      await fetchOverview();
      setToast({
        type: 'ok',
        text: 'Link checkout Midtrans siap. Klik "Buka Link Midtrans" di kartu top-up lalu cek status.',
      });
    } catch {
      setToast({ type: 'err', text: 'Gagal menghubungkan ke Midtrans Gateway.' });
    } finally {
      setBusy(false);
    }
  };

  const handleCheckTopupStatus = async (topupId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/bos/topups/${encodeURIComponent(topupId)}/status`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = (await res.json()) as BosOverviewResponse & { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal memeriksa status top-up.' });
        return;
      }
      setData(json);
      const updated = json.topups.find((t) => t.id === topupId);
      if (updated?.status === 'paid') {
        setActiveTopupId(null);
        setToast({
          type: 'ok',
          text: `Top-up ${topupId} telah lunas (PAID) dan saldo armada sudah ditambahkan!`,
        });
      } else {
        setToast({
          type: 'ok',
          text: `Status top-up ${topupId}: ${(updated?.status || 'pending').toUpperCase()}.`,
        });
      }
    } catch {
      setToast({ type: 'err', text: 'Gagal memeriksa status top-up.' });
    } finally {
      setBusy(false);
    }
  };

  const handlePickProofFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(file.type)) {
      setToast({ type: 'err', text: 'Format bukti transfer harus PNG, JPG, atau WebP.' });
      return;
    }
    if (file.size > 640 * 1024) {
      setToast({ type: 'err', text: 'Ukuran gambar maksimal 640 KB. Kompres atau potong gambar bukti tanpa menghilangkan rincian transaksi.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProofDataUrl(reader.result);
        setProofFileName(file.name);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitTopupProof = async (e: FormEvent, topupId: string) => {
    e.preventDefault();
    if (proofRef.trim().length < 6 || !proofDataUrl) {
      setToast({
        type: 'err',
        text: 'Masukkan nomor referensi minimal 6 karakter dan pilih gambar bukti transfer.',
      });
      return;
    }
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch(`/api/bos/topups/${encodeURIComponent(topupId)}/submit-proof`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          payerReference: proofRef.trim(),
          channel: data?.topups.find(t=>t.id===topupId)?.method || topupMethod,
          proofImageDataUrl: proofDataUrl,
        }),
      });
      const json = (await res.json()) as BosOverviewResponse & { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Bukti top-up ditolak server.' });
        return;
      }
      setData(json);
      setProofRef('');
      setProofDataUrl('');
      setProofFileName('');
      setActiveTopupId(null);
      setToast({
        type: 'ok',
        text: 'Bukti transfer top-up dikirim. Saldo akan otomatis masuk setelah diverifikasi Administrator.',
      });
    } catch {
      setToast({ type: 'err', text: 'Gagal mengirim bukti transfer.' });
    } finally {
      setBusy(false);
    }
  };

  const handleDeductWallet = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setToast(null);
    try {
      const res = await fetch('/api/bos/wallet-deduct', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          busId: deductBusId,
          amount: Number(deductAmount) || 0,
          type: deductType,
          description: deductDesc.trim(),
        }),
      });
      const json = (await res.json()) as BosOverviewResponse & { error?: string };
      if (!res.ok) {
        setToast({ type: 'err', text: json.error || 'Gagal mencatat pemotongan saldo armada.' });
        return;
      }
      setData(json);
      setDeductDesc('');
      setToast({
        type: 'ok',
        text: `Pemotongan saldo sebesar ${formatRupiah(Number(deductAmount) || 0)} berhasil dicatat ke buku besar.`,
      });
    } catch {
      setToast({ type: 'err', text: 'Gagal menghubungi server.' });
    } finally {
      setBusy(false);
    }
  };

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

  const activeTopup = data?.topups.find((t) => t.id === activeTopupId && t.status === 'pending') ?? null;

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
          Memuat data armada dan saldo milik Anda...
        </div>
      ) : (
        <>
          {/* 4 KPI Cards (Strictly Owned Buses Only) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-white/10 bg-[#111827] p-4">
              <p className="text-xs text-slate-400">Total Saldo Armada</p>
              <p className="mt-1 font-display text-xl sm:text-2xl font-bold text-emerald-400 tabular-nums">
                {formatRupiah(data.totals.busWalletTotal ?? data.totals.walletBalance)}
              </p>
              <p className="mt-1 text-[11px] text-slate-400">
                {data.topups.filter((t) => t.status === 'paid').length} top-up terverifikasi
              </p>
              <p className="text-[11px] text-amber-300">Komisi booking belum bayar sudah terpotong: {formatRupiah(data.bookings.filter(b => b.paymentStatus === 'pending' && b.commissionDebit && !b.commissionDebit.refunded).reduce((sum,b) => sum + (b.commissionDebit?.amount ?? 0),0))}</p>
            </div>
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
            {/* Left Column: Top-Up (Verified Only), Deduct, Owned Buses & Schedules */}
            <div className="xl:col-span-5 space-y-5">
              {/* Top-Up Saldo (Starts PENDING; requires Midtrans or QRIS proof + Admin verify) */}
              <div className="rounded-2xl border border-white/10 bg-[#111827] p-4 sm:p-5 space-y-4">
                <form onSubmit={handleCreateTopup} className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="font-display text-sm font-bold text-white flex items-center gap-2">
                      <Wallet className="h-4 w-4 text-emerald-400" />
                      <span>Isi Saldo Unit Bus</span>
                    </h2>
                    <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                      <ShieldCheck className="h-3 w-3" />
                      Wajib Verifikasi
                    </span>
                  </div>

                  <section className="rounded-xl border border-emerald-500/30 bg-slate-950 p-4 space-y-4">
                    <h3 className="font-bold text-white">TUJUAN PEMBAYARAN RESMI ADMIN PUSAT</h3>
                    {data.activePaymentQr && qrDataUrl && renderedQrPayload===data.activePaymentQr.qrPayload ? <div className="flex flex-col items-center gap-2">
                      <div className="rounded-xl bg-white p-2"><img src={qrDataUrl} alt="QRIS resmi isi saldo BOS" className="h-52 w-52 max-w-full object-contain"/></div>
                      <p className="font-bold text-emerald-300">{data.activePaymentQr.label}</p>
                      <a href={qrDataUrl} download="QRIS-Topup-M3CAR-BUS.png" className="rounded-lg bg-slate-800 px-4 py-2 text-xs text-white">Simpan QRIS</a>
                    </div>:<p className="text-xs text-amber-300">{data.activePaymentQr?'Memuat QRIS resmi...':'QRIS resmi belum diaktifkan Admin Pusat.'}</p>}
                    <div className="border-t border-white/10 pt-3">
                      <p className="text-xs text-slate-400">TRANSFER BANK</p>
                      {topupBank?<div className="space-y-1">
                        <p className="font-bold text-white">{topupBank.bankName}</p>
                        <p className="font-mono text-xl text-emerald-300 select-all break-all">{topupBank.accountNumber}</p>
                        <p className="text-sm text-white">A.n. {topupBank.accountHolder}</p>
                        <button type="button" onClick={async()=>{try{await navigator.clipboard.writeText(topupBank.accountNumber);setToast({type:'ok',text:'Nomor rekening disalin.'});}catch{setToast({type:'err',text:'Salin nomor rekening secara manual.'});}}} className="rounded-lg bg-slate-800 px-3 py-2 text-xs text-white">SALIN NOMOR REKENING</button>
                      </div>:<p className="text-xs text-amber-300">{bankLoadFailed?'Rekening gagal dimuat. Jangan transfer; coba segarkan.':'Rekening resmi belum diisi Admin Pusat.'}</p>}
                    </div>
                    <p className="text-xs text-slate-300">Buat permintaan sesuai nominal, bayar ke tujuan resmi di atas, lalu unggah bukti. Saldo hanya bertambah setelah Admin Pusat menyetujui.</p>
                  </section>

                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">Unit Bus Tujuan</label>
                    <select
                      value={topupBusId}
                      onChange={(e) => setTopupBusId(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white"
                    >
                      {data.buses.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.name} ({b.codeNumber}) — Saldo {formatRupiah(b.walletBalance ?? 0)}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-slate-300 mb-1">Nominal (Rp)</label>
                      <input
                        type="number"
                        min={10000}
                        step={10000}
                        required
                        value={topupAmount}
                        onChange={(e) => setTopupAmount(e.target.value)}
                        className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-300 mb-1">Metode Pembayaran</label>
                      <select
                        value={topupMethod}
                        onChange={(e) => setTopupMethod(e.target.value)}
                        className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white"
                      >
                        <option value="QRIS M3CAR">QRIS M3CAR</option>
                        <option value="Transfer Bank">Transfer Bank</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">Catatan (Opsional)</label>
                    <input
                      type="text"
                      value={topupNote}
                      onChange={(e) => setTopupNote(e.target.value)}
                      placeholder="Contoh: Tambahan operasional solar minggu ini"
                      className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy || data.buses.length === 0}
                    className="min-h-[42px] w-full rounded-xl bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                  >
                    Buat Permintaan Isi Saldo
                  </button>
                </form>

                {/* Active Pending Top-Up Verification Panel */}
                {activeTopup && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-3.5 space-y-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-bold text-amber-300">{activeTopup.id}</span>
                      <span className="rounded bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-amber-200">
                        Menunggu Pembayaran
                      </span>
                    </div>
                    <p className="text-slate-200">
                      Tujuan: <strong>{activeTopup.busName || '-'}</strong> · Nominal:{' '}
                      <strong className="text-emerald-300">{formatRupiah(activeTopup.amount)}</strong>
                    </p>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCheckTopupStatus(activeTopup.id)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Cek Status</span>
                      </button>
                    </div>

                    <p className="text-xs text-slate-300">Gunakan QRIS atau rekening resmi di bagian atas. Setelah bayar, kirim bukti transaksi di bawah.</p>

                    <form onSubmit={(e) => void handleSubmitTopupProof(e, activeTopup.id)} className="space-y-2">
                      <input
                        type="text"
                        required
                        minLength={6}
                        value={proofRef}
                        onChange={(e) => setProofRef(e.target.value)}
                        placeholder="No. Referensi / RRN Transfer (min 6 karakter)"
                        className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-xs text-white font-mono"
                      />
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        onChange={handlePickProofFile}
                        className="block w-full text-[11px] text-slate-300 file:mr-2 file:rounded-lg file:border-0 file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white"
                      />
                      {proofFileName && (
                        <p className="text-[11px] text-emerald-300">File siap: {proofFileName}</p>
                      )}
                      <button
                        type="submit"
                        disabled={busy}
                        className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-lg bg-orange-500 text-xs font-bold text-slate-950 hover:bg-orange-400"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        <span>Kirim Bukti Transfer untuk Verifikasi Admin</span>
                      </button>
                    </form>
                  </div>
                )}

                {data.topups.length > 0 && (
                  <div className="border-t border-white/10 pt-3 space-y-2 max-h-60 overflow-y-auto">
                    <p className="text-[11px] font-semibold text-slate-400">Riwayat Isi Saldo ({data.topups.length})</p>
                    {data.topups.map((t) => (
                      <div
                        key={t.id}
                        className="rounded-xl border border-white/5 bg-slate-900 px-3 py-2.5 text-xs space-y-1.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-semibold text-white truncate">
                              {t.busName || t.method}
                            </p>
                            <p className="text-[10px] text-slate-400 font-mono">
                              {t.id} · {t.method}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <p className="font-mono font-bold text-emerald-400 tabular-nums">
                              +{formatRupiah(t.amount)}
                            </p>
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 text-[9px] font-bold uppercase ${getTopupStatusBadge(
                                t.status,
                              )}`}
                            >
                              {t.status}
                            </span>
                          </div>
                        </div>
                        {t.status === 'pending' && (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/5">
                            <span className="text-[10px] text-amber-300">
                              {t.proofSubmittedAt
                                ? 'Bukti terkirim · Menunggu persetujuan Admin'
                                : 'Belum dibayar / belum unggah bukti'}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setActiveTopupId(t.id)}
                                className="rounded bg-amber-500/20 px-2 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-500/30"
                              >
                                {t.proofSubmittedAt ? 'Detail' : 'Bayar / Unggah Bukti'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleCheckTopupStatus(t.id)}
                                className="rounded bg-slate-800 px-2 py-1 text-[10px] font-semibold text-slate-200 hover:bg-slate-700"
                              >
                                Cek
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Operational Balance Deduction */}
              <form
                onSubmit={handleDeductWallet}
                className="rounded-2xl border border-white/10 bg-[#111827] p-4 sm:p-5 space-y-3"
              >
                <h2 className="font-display text-sm font-bold text-white flex items-center gap-2">
                  <ArrowDownRight className="h-4 w-4 text-orange-400" />
                  <span>Pemotongan / Pencairan Saldo Unit Bus</span>
                </h2>
                <div>
                  <label className="block text-[11px] text-slate-300 mb-1">Unit Bus</label>
                  <select
                    value={deductBusId}
                    onChange={(e) => setDeductBusId(e.target.value)}
                    className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white"
                  >
                    {data.buses.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name} — Saldo {formatRupiah(b.walletBalance ?? 0)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">Jenis Pemotongan</label>
                    <select
                      value={deductType}
                      onChange={(e) =>
                        setDeductType(
                          e.target.value === 'settlement_payout'
                            ? 'settlement_payout'
                            : 'operational_deduction',
                        )
                      }
                      className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white"
                    >
                      <option value="operational_deduction">Operasional (Solar / Tol / Servis)</option>
                      <option value="settlement_payout">Penarikan / Settlement Armada</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">Nominal (Rp)</label>
                    <input
                      type="number"
                      min={1000}
                      step={1000}
                      required
                      value={deductAmount}
                      onChange={(e) => setDeductAmount(e.target.value)}
                      className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white tabular-nums"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-300 mb-1">Keterangan Pengeluaran *</label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={deductDesc}
                    onChange={(e) => setDeductDesc(e.target.value)}
                    placeholder="Contoh: Isi BBM Solar & Tol Merak-Kalideres"
                    className="min-h-[40px] w-full rounded-xl border border-white/15 bg-slate-900 px-3 text-xs text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy || data.buses.length === 0}
                  className="min-h-[42px] w-full rounded-xl bg-orange-500 text-xs font-bold text-slate-950 hover:bg-orange-400 disabled:opacity-60"
                >
                  Catat Pemotongan Saldo Bus
                </button>
              </form>

              {/* Owned Buses + Per-Bus Wallet + Schedule Management */}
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
                        <span className="font-mono font-bold text-emerald-400 tabular-nums">
                          Saldo: {formatRupiah(bus.walletBalance ?? 0)}
                        </span>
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

            {/* Right Column: PDF Export (if permitted), Drivers CRUD, Wallet Ledger, Owned Transactions */}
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

              {/* Wallet Ledger (All Credits & Debits per Bus) */}
              <div className="rounded-2xl border border-white/10 bg-[#111827] overflow-hidden">
                <div className="border-b border-white/10 px-4 py-3">
                  <h2 className="font-display text-sm font-bold text-white">
                    Buku Besar Mutasi Saldo Armada ({data.walletTransactions.length})
                  </h2>
                  <p className="text-xs text-slate-400">
                    Catatan otomatis pemasukan tiket, komisi, top-up terverifikasi, dan pemotongan operasional
                  </p>
                </div>
                <div className="overflow-x-auto max-h-72">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-white/10 bg-slate-900/60 text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5">Waktu & Bus</th>
                        <th className="px-4 py-2.5">Keterangan</th>
                        <th className="px-4 py-2.5 text-right">Mutasi</th>
                        <th className="px-4 py-2.5 text-right">Saldo Akhir</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {data.walletTransactions.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-6 text-center text-slate-400">
                            Belum ada mutasi saldo yang tercatat.
                          </td>
                        </tr>
                      ) : (
                        data.walletTransactions.map((wt) => (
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
                              <span className="inline-flex items-center gap-0.5">
                                {wt.direction === 'credit' ? (
                                  <ArrowUpRight className="h-3.5 w-3.5" />
                                ) : (
                                  <ArrowDownRight className="h-3.5 w-3.5" />
                                )}
                                {wt.direction === 'credit' ? '+' : '-'}
                                {formatRupiah(wt.amount)}
                              </span>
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

              {/* Owned Bus Transactions */}
              <div className="rounded-2xl border border-white/10 bg-[#111827] overflow-hidden">
                <div className="border-b border-white/10 px-4 py-3">
                  <h2 className="font-display text-sm font-bold text-white">
                    Transaksi Tiket Armada Anda ({data.bookings.length})
                  </h2>
                  <p className="text-xs text-slate-400">
                    Booking belum bayar, lunas dan hangus untuk armada milik Anda sendiri. Pendapatan hanya dari tiket lunas.
                  </p>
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
