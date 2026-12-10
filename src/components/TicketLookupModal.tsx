import { useState, type FormEvent } from 'react';
import { Search, Ticket, X } from 'lucide-react';
import { formatIndonesianDate, formatRupiah } from '../constants/busConfig.ts';
import type { BookingRecord } from '../types/bus.ts';

interface TicketLookupModalProps {
  open: boolean;
  onClose: () => void;
  onSelectTicket: (booking: BookingRecord) => void;
}

export default function TicketLookupModal({
  open,
  onClose,
  onSelectTicket,
}: TicketLookupModalProps) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [results, setResults] = useState<BookingRecord[] | null>(null);

  if (!open) return null;

  const handleSearch = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) {
      setError('Masukkan Kode Tiket atau Nomor WhatsApp Anda.');
      return;
    }

    setLoading(true);
    setError('');
    try {
      const upper = trimmed.toUpperCase();
      const isCode =
        upper.startsWith('M3C-') || upper.startsWith('ORD-') || upper.startsWith('TRX-');
      const params = new URLSearchParams();
      if (isCode) {
        params.set('code', trimmed);
      } else {
        params.set('whatsapp', trimmed);
      }

      const res = await fetch(`/api/bookings/lookup?${params.toString()}`);
      const data = (await res.json()) as { bookings?: BookingRecord[]; error?: string };
      if (!res.ok) {
        setError(data.error ?? 'Gagal mencari tiket.');
        setResults([]);
        return;
      }
      setResults(data.bookings ?? []);
    } catch {
      setError('Tidak dapat terhubung ke server.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="lookup-title"
    >
      <div className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111827] p-5 text-slate-100 shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 pb-3">
          <div>
            <h2 id="lookup-title" className="font-display text-lg font-bold text-white">
              Cek Booking M3CAR BUS
            </h2>
            <p className="text-xs text-slate-400">
              Cari menggunakan Kode Booking, ID Order, atau Nomor WhatsApp
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-800 text-slate-300 hover:bg-slate-700"
            aria-label="Tutup pencarian tiket"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSearch} className="mt-4 flex gap-2">
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="M3C-..., ORD-..., atau 0812..."
            className="min-h-[44px] flex-1 rounded-xl border border-white/15 bg-slate-900 px-3.5 text-sm text-white placeholder:text-slate-500 focus:border-orange-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-orange-500 px-4 text-sm font-semibold text-slate-950 hover:bg-orange-400 disabled:opacity-60"
          >
            <Search className="h-4 w-4" />
            <span>{loading ? '...' : 'Cari'}</span>
          </button>
        </form>

        {error && <p className="mt-3 text-xs font-medium text-red-400">{error}</p>}

        <div className="mt-4 max-h-72 space-y-2.5 overflow-y-auto">
          {results !== null && results.length === 0 && (
            <p className="rounded-xl border border-white/10 bg-slate-900/60 p-4 text-center text-xs text-slate-400">
              Data tidak ditemukan. Pastikan Kode Booking, ID Order, atau Nomor WhatsApp sesuai.
            </p>
          )}
          {results?.map((b) => {
            const isPaid =
              (b.paymentStatus === 'paid' || b.paymentStatus === 'recovered') &&
              Boolean(b.bookingCode || (b.id.startsWith('M3C-') && b.qrToken));
            const badgeColor = isPaid
              ? 'bg-emerald-500/20 text-emerald-300'
              : b.paymentStatus === 'pending'
                ? 'bg-amber-500/20 text-amber-300'
                : 'bg-red-500/20 text-red-300';
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => onSelectTicket(b)}
                className="flex w-full items-center justify-between rounded-xl border border-white/10 bg-slate-900 p-3.5 text-left hover:border-orange-500/60 transition-colors"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <p className="font-mono text-sm font-semibold text-white">
                      {b.bookingCode || b.id}
                    </p>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${badgeColor}`}>
                      {isPaid?'LUNAS':b.paymentStatus==='pending'?'BELUM BAYAR':'HANGUS'}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs font-medium text-orange-300">{b.route}</p>
                  <p className="mt-0.5 text-xs text-slate-300">
                    {b.passengerName} · Kursi{' '}
                    {b.seatNumbers.map((n) => String(n).padStart(2, '0')).join(', ')}
                  </p>
                  <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
                    {formatIndonesianDate(b.date)} · {b.departureTime} WIB
                  </p>
                </div>
                <div className="flex flex-col items-end gap-1">
                  <span className="text-xs font-semibold text-orange-400 tabular-nums">
                    {formatRupiah(b.totalPrice)}
                  </span>
                  <span className="inline-flex items-center gap-1 text-xs text-slate-300">
                    <Ticket className="h-3.5 w-3.5" />
                    {isPaid
                      ? 'Buka QR'
                      : b.paymentStatus === 'pending'
                        ? 'Lihat Kode'
                        : 'Detail Status'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
