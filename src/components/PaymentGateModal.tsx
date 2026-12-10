import { useCallback, useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  BUS_BRAND,
  formatIndonesianDate,
  formatRupiah,
  getSeatDefinition,
} from '../constants/busConfig.ts';
import { subscribePublicSync } from '../firebase.ts';
import type { BookingRecord, PublicPaymentQr, PublicSystemConfig } from '../types/bus.ts';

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

interface PaymentGateModalProps {
  order: BookingRecord | null;
  activePaymentQr: PublicPaymentQr | null;
  paymentGateway?: PublicSystemConfig['paymentGateway'] | null;
  onClose: () => void;
  onPaymentVerified: (paidBooking: BookingRecord) => void;
  onOrderInvalidated: () => void;
}

export default function PaymentGateModal({
  order,
  activePaymentQr: legacyPaymentQr,
  paymentGateway,
  onClose,
  onPaymentVerified,
  onOrderInvalidated,
}: PaymentGateModalProps) {
  const [liveOrder, setLiveOrder] = useState<BookingRecord | null>(order);
  const destination = liveOrder?.secondaryPayment;
  const activePaymentQr = destination
    ? (destination.qrPayload ? { id: 'secondary', label: 'QRIS Admin Kedua', qrPayload: destination.qrPayload } : null)
    : legacyPaymentQr;
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  const [channel, setChannel] = useState('QRIS M3CAR');
  const [payerReference, setPayerReference] = useState('');
  const [claimedAmount, setClaimedAmount] = useState('');
  const [proofDataUrl, setProofDataUrl] = useState('');
  const [proofFileName, setProofFileName] = useState('');

  const [checkingStatus, setCheckingStatus] = useState(false);
  const [creatingSnap, setCreatingSnap] = useState(false);
  const [snapRedirectUrl, setSnapRedirectUrl] = useState<string | null>(null);
  const [submittingProof, setSubmittingProof] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    setLiveOrder(order);
    setFeedback(null);
    setProofDataUrl('');
    setProofFileName('');
    setSnapRedirectUrl(order?.gatewayRedirectUrl || null);
    setPayerReference(order?.paymentProof?.payerReference || '');
    setClaimedAmount(order ? String(order.totalPrice) : '');
  }, [order]);

  useEffect(() => {
    if (!activePaymentQr?.qrPayload) {
      setQrDataUrl('');
      return;
    }
    let alive = true;
    QRCode.toDataURL(activePaymentQr.qrPayload, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#0B1120', light: '#FFFFFF' },
    })
      .then((url) => {
        if (alive) setQrDataUrl(url);
      })
      .catch(() => {
        if (alive) setQrDataUrl('');
      });
    return () => {
      alive = false;
    };
  }, [activePaymentQr?.qrPayload]);

  const checkStatusNow = useCallback(
    async (silent = false) => {
      if (!liveOrder) return;
      if (!silent) setCheckingStatus(true);
      try {
        const res = await fetch(`/api/payments/${encodeURIComponent(liveOrder.id)}/status`);
        if (!res.ok) return;
        const data = (await res.json()) as { booking?: BookingRecord };
        if (!data.booking) return;
        setLiveOrder(data.booking);

        if (
          (data.booking.paymentStatus === 'paid' || data.booking.paymentStatus === 'recovered') &&
          data.booking.bookingCode &&
          data.booking.qrToken
        ) {
          onPaymentVerified(data.booking);
        } else if (
          data.booking.paymentStatus === 'failed' ||
          data.booking.paymentStatus === 'cancelled'
        ) {
          onOrderInvalidated();
        }
      } catch {
        if (!silent) {
          setFeedback({ type: 'err', text: 'Gagal memeriksa status pembayaran ke server.' });
        }
      } finally {
        if (!silent) setCheckingStatus(false);
      }
    },
    [liveOrder, onPaymentVerified, onOrderInvalidated],
  );

  // Countdown timer for payment hold
  useEffect(() => {
    if (!liveOrder?.paymentHoldExpiresAt || liveOrder.paymentStatus !== 'pending') {
      setSecondsLeft(null);
      return;
    }
    const updateClock = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(liveOrder.paymentHoldExpiresAt!).getTime() - Date.now()) / 1000),
      );
      setSecondsLeft(diff);
      if (diff === 0) {
        void checkStatusNow(true);
      }
    };
    updateClock();
    const timer = setInterval(updateClock, 1000);
    return () => clearInterval(timer);
  }, [liveOrder?.paymentHoldExpiresAt, liveOrder?.paymentStatus, checkStatusNow]);

  // Real-time Firestore sync + periodic 4s server status poll while pending
  useEffect(() => {
    if (!liveOrder || liveOrder.paymentStatus !== 'pending') return;
    const pollId = setInterval(() => {
      void checkStatusNow(true);
    }, 4000);

    const unsubscribeSync = subscribePublicSync((eventType) => {
      if (eventType === 'payment_updated' || eventType === 'booking_cancelled') {
        void checkStatusNow(true);
      }
    });

    return () => {
      clearInterval(pollId);
      unsubscribeSync();
    };
  }, [liveOrder?.id, liveOrder?.paymentStatus, checkStatusNow]);

  if (!liveOrder) return null;

  const isPending = liveOrder.paymentStatus === 'pending';
  const isInvalid = liveOrder.paymentStatus === 'failed' || liveOrder.paymentStatus === 'cancelled';

  const handleFilePick = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/jpg', 'image/webp'].includes(file.type)) {
      setFeedback({ type: 'err', text: 'Format bukti harus gambar PNG, JPG, atau WebP.' });
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      setFeedback({ type: 'err', text: 'Ukuran file maksimal 2 MB.' });
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setProofDataUrl(reader.result);
        setProofFileName(file.name);
        setFeedback(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSubmitProof = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (payerReference.trim().length < 6) {
      setFeedback({
        type: 'err',
        text: 'Masukkan nomor referensi / RRN transfer minimal 6 karakter.',
      });
      return;
    }
    if (!proofDataUrl) {
      setFeedback({ type: 'err', text: 'Unggah screenshot atau foto bukti pembayaran.' });
      return;
    }

    setSubmittingProof(true);
    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(liveOrder.id)}/submit-proof`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel,
          payerReference: payerReference.trim(),
          claimedAmount: Number(claimedAmount) || liveOrder.totalPrice,
          proofImageDataUrl: proofDataUrl,
        }),
      });
      const data = (await res.json()) as {
        booking?: BookingRecord;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.booking) {
        setFeedback({ type: 'err', text: data.error || 'Bukti pembayaran ditolak server.' });
        return;
      }
      setLiveOrder(data.booking);
      setProofDataUrl('');
      setFeedback({
        type: 'ok',
        text:
          data.message ||
          'Bukti pembayaran terkirim. Menunggu verifikasi server / Admin sebelum kode booking terbit.',
      });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal mengirim bukti pembayaran ke server.' });
    } finally {
      setSubmittingProof(false);
    }
  };

  const handleCancelOrder = async () => {
    setCancelling(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(liveOrder.id)}/cancel`, {
        method: 'POST',
      });
      const data = (await res.json()) as { booking?: BookingRecord; error?: string };
      if (!res.ok || !data.booking) {
        setFeedback({ type: 'err', text: data.error || 'Gagal membatalkan pesanan.' });
        return;
      }
      setLiveOrder(data.booking);
      onOrderInvalidated();
    } catch {
      setFeedback({ type: 'err', text: 'Gagal menghubungi server.' });
    } finally {
      setCancelling(false);
    }
  };

  const loadMidtransSnapScript = (scriptUrl: string, clientKey: string): Promise<boolean> => {
    return new Promise((resolve) => {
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
      script.src = scriptUrl;
      script.dataset.clientKey = clientKey;
      script.dataset.m3carSnap = '1';
      script.async = true;
      script.onload = () => resolve(Boolean(window.snap));
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
  };

  const handleLaunchMidtransSnap = async () => {
    if (!liveOrder) return;
    setCreatingSnap(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(liveOrder.id)}/midtrans-snap`, {
        method: 'POST',
      });
      const data = (await res.json()) as {
        snapToken?: string;
        redirectUrl?: string;
        clientKey?: string | null;
        snapScriptUrl?: string;
        mode?: 'sandbox' | 'production';
        booking?: BookingRecord;
        error?: string;
      };
      if (!res.ok || !data.snapToken || !data.redirectUrl) {
        setFeedback({
          type: 'err',
          text: data.error || 'Gagal membuat sesi pembayaran Midtrans.',
        });
        return;
      }
      if (data.booking) setLiveOrder(data.booking);
      setSnapRedirectUrl(data.redirectUrl);

      if (data.clientKey && data.snapScriptUrl) {
        const loaded = await loadMidtransSnapScript(data.snapScriptUrl, data.clientKey);
        if (loaded && window.snap) {
          window.snap.pay(data.snapToken, {
            onSuccess: () => void checkStatusNow(false),
            onPending: () => void checkStatusNow(false),
            onError: () => void checkStatusNow(false),
            onClose: () => void checkStatusNow(false),
          });
          return;
        }
      }

      setFeedback({
        type: 'ok',
        text: 'Link pembayaran Midtrans siap. Klik "Lanjutkan ke Halaman Midtrans" di bawah, lalu kembali untuk verifikasi status PAID.',
      });
    } catch {
      setFeedback({ type: 'err', text: 'Gagal menghubungi gateway Midtrans.' });
    } finally {
      setCreatingSnap(false);
    }
  };

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-gate-title"
    >
      <div className="relative w-full max-w-lg rounded-2xl border border-white/10 bg-[#111827] text-slate-100 shadow-2xl overflow-hidden my-auto">
        {/* Header */}
        <div
          className={`flex items-center justify-between px-5 py-4 ${
            isInvalid ? 'bg-red-600 text-white' : 'bg-orange-500 text-slate-950'
          }`}
        >
          <div>
            <p className="text-xs font-semibold opacity-85">{BUS_BRAND} · Verifikasi Pembayaran</p>
            <h2 id="payment-gate-title" className="font-display text-lg font-bold tracking-tight">
              {isInvalid
                ? `Pembayaran ${liveOrder.paymentStatus === 'failed' ? 'Gagal' : 'Dibatalkan'}`
                : 'Selesaikan Pembayaran Terlebih Dahulu'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg bg-black/15 hover:bg-black/25"
            aria-label="Tutup halaman pembayaran"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Status Banner — STRICT RULE: NEVER show bookingCode while PENDING/FAILED/CANCELLED */}
          <div
            className={`rounded-xl border p-3.5 text-xs space-y-1.5 ${
              isInvalid
                ? 'border-red-500/40 bg-red-950/60 text-red-100'
                : 'border-amber-500/40 bg-amber-950/50 text-amber-100'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wide">
                {isInvalid ? (
                  <XCircle className="h-4 w-4 text-red-400" />
                ) : (
                  <Clock className="h-4 w-4 text-amber-400" />
                )}
                Status Pembayaran: {liveOrder.paymentStatus.toUpperCase()}
              </span>
              {secondsLeft !== null && isPending && (
                <span className="rounded bg-black/40 px-2 py-0.5 font-mono font-bold text-amber-300 tabular-nums">
                  Sisa waktu {formatTimer(secondsLeft)}
                </span>
              )}
            </div>
            <p className="leading-relaxed">
              {isInvalid
                ? liveOrder.paymentFailureReason ||
                  'Pesanan tidak sah dan kursi telah dikembalikan menjadi tersedia. Kode booking tidak diterbitkan.'
                : 'Kode booking dan QR E-Tiket belum diterbitkan. Sistem akan otomatis menerbitkan kode booking unik setelah pembayaran berstatus PAID dan terverifikasi server.'}
            </p>
          </div>

          {/* Order Summary (Order ID & Trx ID only — NO booking code shown) */}
          <div className="rounded-xl border border-white/10 bg-[#0B1120] p-3.5 text-xs space-y-2">
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">ID Pesanan</span>
              <span className="font-mono font-semibold text-white">{liveOrder.id}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">No. Transaksi</span>
              <span className="font-mono text-slate-300">{liveOrder.txId}</span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Kode Booking</span>
              <span className="font-mono font-semibold text-amber-300">
                {isInvalid ? 'Tidak Diterbitkan' : 'Menunggu Verifikasi PAID'}
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Rute & Jadwal</span>
              <span className="text-right text-white">
                {liveOrder.route} · {formatIndonesianDate(liveOrder.date)} ({liveOrder.departureTime} WIB)
              </span>
            </div>
            <div className="flex justify-between gap-2">
              <span className="text-slate-400">Penumpang & Kursi</span>
              <span className="text-right text-orange-300 font-medium">
                {liveOrder.passengerName} ·{' '}
                {liveOrder.seatNumbers
                  .map((n) => getSeatDefinition(n).label)
                  .join(', ')}
              </span>
            </div>
            <div className="flex justify-between gap-2 border-t border-white/10 pt-2">
              <span className="font-semibold text-slate-200">Total Tagihan Resmi</span>
              <span className="font-display text-lg font-bold text-orange-400 tabular-nums">
                {formatRupiah(liveOrder.totalPrice)}
              </span>
            </div>
          </div>

          {feedback && (
            <div
              role="alert"
              className={`rounded-xl border px-3.5 py-2.5 text-xs font-medium ${
                feedback.type === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-950/60 text-emerald-200'
                  : 'border-red-500/40 bg-red-950/60 text-red-200'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {isPending && (
            <>
              {/* Existing gateway only for legacy orders; direct-payment orders never use the global merchant. */}
              {!destination && <div className="rounded-xl border border-white/10 bg-slate-900/90 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                    <CreditCard className="h-4 w-4 text-orange-400" />
                    Pembayaran Online Midtrans
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                      paymentGateway?.midtransConfigured
                        ? paymentGateway.midtransMode === 'production'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'bg-amber-500/20 text-amber-300'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {paymentGateway?.midtransConfigured
                      ? paymentGateway.midtransMode === 'production'
                        ? 'Midtrans Production'
                        : 'Midtrans Sandbox'
                      : 'Menunggu Secrets Midtrans'}
                  </span>
                </div>

                {paymentGateway?.midtransConfigured ? (
                  <div className="space-y-2">
                    <button
                      type="button"
                      disabled={creatingSnap}
                      onClick={handleLaunchMidtransSnap}
                      className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 text-xs font-bold text-white hover:bg-emerald-500 disabled:opacity-60"
                    >
                      <CreditCard className="h-4 w-4" />
                      <span>
                        {creatingSnap
                          ? 'Menghubungkan ke Midtrans...'
                          : `Bayar Sekarang via Midtrans (${
                              paymentGateway.midtransMode === 'production' ? 'Resmi' : 'Sandbox'
                            })`}
                      </span>
                    </button>
                    {snapRedirectUrl && (
                      <a
                        href={snapRedirectUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-950/50 px-3 text-xs font-semibold text-emerald-200 hover:bg-emerald-900/60"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        <span>Lanjutkan ke Halaman Checkout Midtrans</span>
                      </a>
                    )}
                  </div>
                ) : (
                  <p className="text-[11px] leading-relaxed text-slate-400">
                    Gateway otomatis Midtrans belum diaktifkan di Secrets server. Silakan selesaikan pembayaran melalui QRIS resmi di bawah lalu unggah bukti bayar untuk verifikasi server / Admin.
                  </p>
                )}
              </div>}
              {destination && <div className="rounded-xl border border-white/10 bg-slate-900/80 p-3 text-xs space-y-2">
                <p className="font-bold text-white">Bayar langsung ke Admin Kedua</p>
                {destination.accountNumber && <><p>Bank: {destination.bankName}</p><p>No. rekening: <strong>{destination.accountNumber}</strong></p><p>Atas nama: {destination.accountHolder}</p></>}
                <p>Jumlah: <strong>{formatRupiah(liveOrder.totalPrice)}</strong>. Cocokkan nama penerima pada aplikasi bank sebelum transfer. Unggah bukti; tiket terbit setelah dana terverifikasi.</p>
              </div>}

              {/* Official Payment QR */}
              {activePaymentQr && qrDataUrl && (
                <div className="flex flex-col sm:flex-row items-center gap-4 rounded-xl border border-white/10 bg-slate-900/80 p-3.5">
                  <div className="rounded-xl bg-white p-2.5 shrink-0">
                    <img
                      src={qrDataUrl}
                      alt={activePaymentQr.label}
                      className="h-32 w-32 object-contain"
                      referrerPolicy="no-referrer"
                    />
                  </div>
                  <div className="space-y-1.5 text-xs">
                    <p className="font-semibold text-white">{activePaymentQr.label}</p>
                    <p className="text-slate-300 leading-relaxed">
                      Scan QRIS resmi ini dan bayar tepat sebesar{' '}
                      <strong className="text-orange-400">{formatRupiah(liveOrder.totalPrice)}</strong>.
                    </p>
                    <p className="inline-flex items-center gap-1 text-[11px] text-emerald-300">
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Terlindungi verifikasi server anti-duplikasi
                    </p>
                  </div>
                </div>
              )}

              {/* Proof Submission Form */}
              {liveOrder.paymentProof ? (
                <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/35 p-3.5 text-xs space-y-1.5">
                  <p className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                    <CheckCircle2 className="h-4 w-4" />
                    Bukti Pembayaran Sudah Dikirim
                  </p>
                  <p className="text-slate-300">
                    Ref: <span className="font-mono text-white">{liveOrder.paymentProof.payerReference}</span> ·{' '}
                    {liveOrder.paymentProof.channel} · {formatRupiah(liveOrder.paymentProof.claimedAmount)}
                  </p>
                  <p className="text-[11px] text-amber-200">
                    Menunggu konfirmasi gateway / verifikasi Administrator. Halaman ini akan otomatis membuka E-Tiket Anda segera setelah status menjadi PAID.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleSubmitProof} className="space-y-3 rounded-xl border border-white/10 bg-slate-900/60 p-3.5">
                  <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <Upload className="h-3.5 w-3.5 text-orange-400" />
                    Kirim Bukti Pembayaran untuk Verifikasi Server
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <label className="block text-[11px] text-slate-300 mb-1">Metode / Channel</label>
                      <select
                        value={channel}
                        onChange={(e) => setChannel(e.target.value)}
                        className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 text-white"
                      >
                        <option value="QRIS M3CAR">QRIS M3CAR</option>
                        <option value="Transfer Bank BCA/BRI/Mandiri">Transfer Bank</option>
                        <option value="E-Wallet (GoPay/OVO/DANA)">E-Wallet</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-300 mb-1">
                        Nominal Transfer (Rp)
                      </label>
                      <input
                        type="number"
                        required
                        value={claimedAmount}
                        onChange={(e) => setClaimedAmount(e.target.value)}
                        className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 text-white font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">
                      Nomor Referensi / RRN / ID Transaksi Bank *
                    </label>
                    <input
                      type="text"
                      required
                      minLength={6}
                      value={payerReference}
                      onChange={(e) => setPayerReference(e.target.value)}
                      placeholder="Contoh: RRN8829104421 / No. Ref Struk"
                      className="min-h-[38px] w-full rounded-lg border border-white/15 bg-slate-950 px-3 text-xs text-white font-mono"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-300 mb-1">
                      Unggah Bukti Pembayaran (PNG / JPG / WebP, maks 2MB) *
                    </label>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      onChange={handleFilePick}
                      className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-800 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-slate-700"
                    />
                    {proofFileName && (
                      <p className="mt-1 text-[11px] text-emerald-300">
                        File siap: {proofFileName}
                      </p>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={submittingProof}
                    className="min-h-[42px] w-full rounded-xl bg-orange-500 text-xs font-bold text-slate-950 hover:bg-orange-400 disabled:opacity-60"
                  >
                    {submittingProof ? 'Mengirim & Memverifikasi Bukti...' : 'Kirim Bukti Pembayaran'}
                  </button>
                </form>
              )}

              {/* Poll Status & Cancel Controls */}
              <div className="grid grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  disabled={checkingStatus}
                  onClick={() => void checkStatusNow(false)}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-3 text-xs font-semibold text-white hover:bg-slate-700 disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${checkingStatus ? 'animate-spin' : ''}`} />
                  <span>{checkingStatus ? 'Memeriksa...' : 'Cek Status PAID'}</span>
                </button>
                <button
                  type="button"
                  disabled={cancelling}
                  onClick={handleCancelOrder}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-red-500/40 bg-red-600/20 px-3 text-xs font-semibold text-red-200 hover:bg-red-600/35 disabled:opacity-60"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>{cancelling ? 'Membatalkan...' : 'Batalkan Pesanan'}</span>
                </button>
              </div>
            </>
          )}

          {isInvalid && (
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] w-full rounded-xl bg-slate-800 text-xs font-bold text-white hover:bg-slate-700"
            >
              Tutup & Pilih Kursi Kembali
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
