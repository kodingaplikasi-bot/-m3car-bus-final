import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Download, Printer, X } from 'lucide-react';
import {
  BUS_BRAND,
  formatIndonesianDate,
  formatRupiah,
  getSeatDefinition,
} from '../constants/busConfig.ts';
import type { BookingRecord } from '../types/bus.ts';

interface TicketModalProps {
  booking: BookingRecord | null;
  onClose: () => void;
}

export default function TicketModal({ booking, onClose }: TicketModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [copied, setCopied] = useState(false);

  const isSettled =
    Boolean(booking) &&
    (booking!.paymentStatus === 'paid' || booking!.paymentStatus === 'recovered');
  const displayBookingCode =
    isSettled && booking
      ? booking.bookingCode || (booking.id.startsWith('M3C-') ? booking.id : null)
      : null;

  useEffect(() => {
    if (!booking || !isSettled || !displayBookingCode || !booking.qrToken) {
      setQrDataUrl('');
      return;
    }
    let active = true;
    QRCode.toDataURL(booking.qrToken, {
      width: 260,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#0B1120',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch((err) => {
        console.error('QR generation failed:', err);
      });

    return () => {
      active = false;
    };
  }, [booking, isSettled, displayBookingCode]);

  if (!booking) return null;

  // STRICT RULE 2-6: Never reveal booking code or QR if payment is not PAID/RECOVERED
  if (!isSettled || !displayBookingCode || !booking.qrToken) {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        role="dialog"
        aria-modal="true"
      >
        <div className="w-full max-w-md rounded-2xl border border-amber-500/35 bg-[#111827] p-5 text-slate-100 shadow-2xl space-y-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <h2 className="font-display text-base font-bold text-white">
              {booking.paymentStatus==='pending'?'BOOKING BERHASIL':'STATUS BOOKING'}
            </h2>
            <button
              type="button"
              onClick={onClose}
              className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-800 text-slate-300"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="font-mono text-xl font-bold text-center">{booking.bookingCode||booking.id}</p>
          <p className="text-center text-amber-300 font-bold">{booking.paymentStatus==='pending'?'BELUM BAYAR — BAYAR DI PINTU BUS':'BOOKING HANGUS / TIDAK BERLAKU'}</p>
          <p>{[booking.busPoName,booking.busName,booking.busVehicleCode||booking.busCodeNumber].filter(Boolean).join(' · ')}</p>
          <p>{booking.passengerName} · {booking.route}</p>
          <p>{formatIndonesianDate(booking.date)} · {booking.departureTime} WIB · Kursi {booking.seatNumbers.join(', ')}</p>
          <p className="font-bold">{formatRupiah(booking.totalPrice)}</p>
          {booking.paymentStatus==='pending'&&<p className="text-xs text-amber-200">Booking hangus kalau belum datang dan belum bayar sampai {booking.paymentHoldExpiresAt?new Date(booking.paymentHoldExpiresAt).toLocaleTimeString('id-ID',{timeZone:'Asia/Jakarta',hour:'2-digit',minute:'2-digit'}).replace('.',':'):'batas kedatangan'} WIB. Tunjukkan kode kepada kenek. Belum boleh naik.</p>}
          <button type="button" className="w-full rounded-lg border border-white/15 p-2" onClick={()=>void navigator.clipboard.writeText(booking.bookingCode||booking.id)}>Salin kode booking</button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] w-full rounded-xl bg-orange-500 text-xs font-bold text-slate-950"
          >
            Tutup
          </button>
        </div>
      </div>
    );
  }

  const seatDetails = booking.seatNumbers.map((num) => {
    const def = getSeatDefinition(num);
    return `Kursi ${def.label} (${def.positionLabel})`;
  });

  const routeLabel = booking.route || `${booking.origin} → ${booking.destination}`;
  const stopsText =
    Array.isArray(booking.stops) && booking.stops.length > 0
      ? booking.stops.join(' → ')
      : routeLabel;
  const segmentLabel =
    booking.boardingStop && booking.alightingStop
      ? `${booking.boardingStop} → ${booking.alightingStop}`
      : routeLabel;

  const handleCopySummary = async () => {
    const text = [
      `E-TIKET ${BUS_BRAND}`,
      `Kode Booking: ${displayBookingCode}`,
      `No. Transaksi: ${booking.txId || '-'}`,
      'Status Pembayaran: SUDAH BAYAR',
      `Bus: ${[booking.busPoName,booking.busName,booking.busVehicleCode||booking.busCodeNumber].filter(Boolean).join(' · ')}`,
      `Rute: ${routeLabel}`,
      `Pemberhentian: ${stopsText}`,
      `Tanggal: ${formatIndonesianDate(booking.date)}`,
      `Jam: ${booking.departureTime} WIB`,
      `Kursi: ${seatDetails.join(', ')}`,
      `Penumpang: ${booking.passengerName}`,
      `WhatsApp: ${booking.whatsapp}`,
      `Total: ${formatRupiah(booking.totalPrice)}`,
    ].join('\n');

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleDownloadPng = async () => {
    if (!qrDataUrl) return;
    const canvas = document.createElement('canvas');
    canvas.width = 720;
    canvas.height = 980;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // Background card
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, 720, 980);

    // Header band
    ctx.fillStyle = '#F97316';
    ctx.fillRect(0, 0, 720, 128);

    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 42px system-ui, sans-serif';
    ctx.fillText(BUS_BRAND, 44, 62);
    ctx.font = '600 22px system-ui, sans-serif';
    ctx.fillText(`E-Tiket Resmi · ${routeLabel}`, 44, 98);

    // Booking Code
    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 18px system-ui, sans-serif';
    ctx.fillText('KODE BOOKING', 44, 182);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 34px monospace';
    ctx.fillText(displayBookingCode, 44, 224);

    // QR White Box
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(220, 260, 280, 280);
    const img = new Image();
    img.src = qrDataUrl;
    await new Promise<void>((resolve) => {
      img.onload = () => resolve();
      img.onerror = () => resolve();
    });
    ctx.drawImage(img, 232, 272, 256, 256);

    // Details
    const rows: Array<[string, string]> = [
      ['Penumpang', booking.passengerName],
      ['WhatsApp', booking.whatsapp],
      ['Rute', routeLabel],
      ['Tanggal', formatIndonesianDate(booking.date)],
      ['Keberangkatan', `${booking.departureTime} WIB`],
      ['Nomor Kursi', booking.seatNumbers.map((n) => String(n).padStart(2, '0')).join(', ')],
      ['Total Harga', formatRupiah(booking.totalPrice)],
    ];

    let y = 600;
    for (const [label, val] of rows) {
      ctx.fillStyle = '#94A3B8';
      ctx.font = '500 20px system-ui, sans-serif';
      ctx.fillText(label, 44, y);
      ctx.fillStyle = '#F8FAFC';
      ctx.font = '600 22px system-ui, sans-serif';
      ctx.fillText(val, 240, y);
      y += 46;
    }

    ctx.fillStyle = '#64748B';
    ctx.font = '500 17px system-ui, sans-serif';
    ctx.fillText('Tunjukkan QR ini kepada kondektur saat naik bus.', 44, 942);

    const link = document.createElement('a');
    link.download = `Tiket-${displayBookingCode}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ticket-modal-title"
    >
      <div className="relative w-full max-w-md rounded-2xl border border-white/10 bg-[#111827] text-slate-100 shadow-2xl overflow-hidden my-auto">
        {/* Top Accent Header */}
        <div className="flex items-center justify-between bg-orange-500 px-5 py-4 text-slate-950">
          <div>
            <p className="text-xs font-semibold tracking-wide text-slate-900/80">
              E-Tiket Resmi Penumpang
            </p>
            <h2 id="ticket-modal-title" className="font-display text-xl font-bold tracking-tight">
              {BUS_BRAND}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-lg bg-black/15 text-slate-950 hover:bg-black/25 transition-colors"
            aria-label="Tutup tiket"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {/* Booking Code + Status */}
          <div className="flex items-center justify-between border-b border-white/10 pb-4">
            <div>
              <p className="text-xs text-slate-400">Kode Booking</p>
              <p className="font-mono text-lg font-semibold text-white tabular-nums">
                {displayBookingCode}
              </p>
              {booking.txId && (
                <p className="font-mono text-[11px] text-slate-400 tabular-nums">
                  Trx: {booking.txId}
                </p>
              )}
            </div>
            <div className="text-right">
              <p className="text-xs text-slate-400">Status</p>
              <p className="text-sm font-semibold text-emerald-400">
                {booking.status === 'checked_in' ? 'Sudah Check-In' : 'SUDAH BAYAR · Sah & Aktif'}
              </p>
              {booking.paymentQrLabel && (
                <p className="text-[11px] text-slate-400 truncate max-w-[170px]">
                  {booking.paymentQrLabel}
                </p>
              )}
            </div>
          </div>

          {/* Unique Scannable QR */}
          <div className="flex flex-col items-center justify-center rounded-xl bg-white p-4">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt={`QR Tiket ${displayBookingCode}`}
                className="h-44 w-44 object-contain"
                referrerPolicy="no-referrer"
              />
            ) : (
              <div className="flex h-44 w-44 items-center justify-center text-xs text-slate-500">
                Membuat QR unik...
              </div>
            )}
            <p className="mt-2 font-mono text-[11px] font-medium text-slate-600 tabular-nums">
              {displayBookingCode} · Verifikasi Kondektur
            </p>
          </div>

          <p className="text-sm font-semibold text-white">Bus: {[booking.busPoName,booking.busName,booking.busVehicleCode||booking.busCodeNumber].filter(Boolean).join(' · ')||'-'}</p>
          {/* Trip & Passenger Info */}
          <div className="space-y-2.5 text-sm">
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Rute</span>
              <span className="font-semibold text-white text-right">{routeLabel}</span>
            </div>
            {segmentLabel !== routeLabel && (
              <div className="flex justify-between gap-4">
                <span className="text-slate-400">Naik – Turun</span>
                <span className="font-medium text-orange-300 text-right">{segmentLabel}</span>
              </div>
            )}
            <div className="flex justify-between gap-4 items-start">
              <span className="text-slate-400 shrink-0">Jalur</span>
              <span className="text-xs text-slate-300 text-right">{stopsText}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Jadwal</span>
              <span className="font-medium text-slate-200 text-right tabular-nums">
                {formatIndonesianDate(booking.date)} · {booking.departureTime} WIB
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Nama</span>
              <span className="font-medium text-white text-right">{booking.passengerName}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">WhatsApp</span>
              <span className="font-mono text-slate-200 text-right tabular-nums">
                {booking.whatsapp}
              </span>
            </div>
            <div className="flex justify-between gap-4 items-start">
              <span className="text-slate-400 shrink-0">Kursi</span>
              <span className="font-medium text-orange-400 text-right">
                {seatDetails.join(', ')}
              </span>
            </div>
            {(booking.extraFee ?? 0) > 0 && (
              <div className="flex justify-between gap-4 text-xs">
                <span className="text-slate-400">Biaya Tambahan / Kursi</span>
                <span className="text-slate-200 tabular-nums">
                  {formatRupiah(booking.extraFee ?? 0)}
                </span>
              </div>
            )}
            <div className="flex justify-between gap-4 border-t border-white/10 pt-3">
              <span className="text-slate-300 font-medium">Total Pembayaran</span>
              <span className="font-display text-lg font-bold text-white tabular-nums">
                {formatRupiah(booking.totalPrice)}
              </span>
            </div>
          </div>

          {/* Actions */}
          <div className="grid grid-cols-3 gap-2 pt-1 no-print">
            <button
              type="button"
              onClick={handleDownloadPng}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700 transition-colors"
            >
              <Download className="h-4 w-4" />
              <span>Simpan</span>
            </button>
            <button
              type="button"
              onClick={handleCopySummary}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700 transition-colors"
            >
              {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
              <span>{copied ? 'Disalin' : 'Salin'}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-slate-800 px-3 py-2 text-xs font-semibold text-white hover:bg-slate-700 transition-colors"
            >
              <Printer className="h-4 w-4" />
              <span>Cetak</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full min-h-[46px] rounded-xl bg-orange-500 px-4 py-2.5 text-sm font-bold text-slate-950 hover:bg-orange-400 transition-colors no-print"
          >
            Selesai & Kembali ke Kabin 3D
          </button>
        </div>
      </div>
    </div>
  );
}
