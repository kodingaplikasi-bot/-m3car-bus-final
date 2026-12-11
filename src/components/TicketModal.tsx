import { useState } from 'react';
import { Copy, Download, X } from 'lucide-react';
import { BUS_BRAND, formatIndonesianDate, formatRupiah } from '../constants/busConfig.ts';
import type { BookingRecord } from '../types/bus.ts';

interface TicketModalProps { booking: BookingRecord | null; onClose: () => void }
export default function TicketModal({ booking, onClose }: TicketModalProps) {
  const [feedback,setFeedback]=useState('');
  if(!booking)return null;
  const b=booking;
  const code=b.bookingCode || (b.id.startsWith('M3C-')?b.id:'');
  const paid=b.paymentStatus==='paid'||b.paymentStatus==='recovered';
  const pending=b.paymentStatus==='pending';
  const status=b.status==='checked_in'?'SUDAH CHECK-IN':paid?'SUDAH LUNAS':pending?'BELUM BAYAR':'DITOLAK / HANGUS';
  const route=b.boardingStop&&b.alightingStop?b.boardingStop+' → '+b.alightingStop:b.route;
  const lines=[BUS_BRAND,code,status,b.passengerName,route,formatIndonesianDate(b.date)+' · '+b.departureTime+' WIB','Kursi '+b.seatNumbers.join(', '),formatRupiah(b.totalPrice)];
  const copy=async()=>{try{await navigator.clipboard.writeText(code);setFeedback('Kode berhasil disalin.');}catch{setFeedback('Salin kode secara manual.');}};
  const download=()=>{const url=URL.createObjectURL(new Blob([lines.join('\n')],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='Booking-'+code+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);};
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true" aria-label="Detail kode booking">
    <section className="max-h-[90dvh] w-full max-w-md overflow-auto rounded-2xl border border-white/15 bg-[#111827] p-5 text-white shadow-xl">
      <header className="flex items-center justify-between"><h2 className="text-lg font-bold">{pending?'BOOKING BERHASIL':'STATUS BOOKING'}</h2><button type="button" onClick={onClose} aria-label="Tutup"><X/></button></header>
      <div className="my-5 rounded-xl border border-orange-500/50 bg-slate-950 p-4 text-center">
        <p className="text-xs text-slate-400">KODE BOOKING</p>
        <p className="my-2 break-all font-mono text-xl font-bold text-orange-300 select-all">{code||'Belum tersedia'}</p>
        <p className={'text-lg font-bold '+(paid?'text-emerald-400':'text-red-400')}>{status}</p>
        {b.arrivalRequestedAt&&b.status!=='checked_in'&&(pending||paid)&&<p className="mt-2 text-xs text-sky-300">Kode telah dicek · Kedatangan tercatat. Kondektur dapat mengecek kode atau daftar.</p>}
      </div>
      <div className="space-y-2 text-sm"><p className="font-bold">{b.passengerName}</p><p>{route}</p><p>{[b.busPoName,b.busName,b.busVehicleCode||b.busCodeNumber].filter(Boolean).join(' · ')}</p><p>{formatIndonesianDate(b.date)} · {b.departureTime} WIB</p><p>Kursi {b.seatNumbers.join(', ')}</p><p className="text-xl font-bold">{formatRupiah(b.totalPrice)}</p></div>
      {pending&&<p className="my-3 text-sm text-red-300">Bayar di pintu bus. {b.paymentHoldExpiresAt?'Batas bayar '+new Date(b.paymentHoldExpiresAt).toLocaleString('id-ID',{timeZone:'Asia/Jakarta'})+' WIB.':''}</p>}
      {(pending||paid)&&b.status!=='checked_in'&&!b.arrivalRequestedAt&&<p className="my-3 text-sm text-slate-300">Saat tiba, buka menu CEK KODE, masukkan kode ini dan tekan CEK agar kedatangan tercatat. Untuk status terbaru, tutup lalu CEK KODE lagi.</p>}
      {b.paymentFailureReason&&!paid&&<p className="my-3 text-xs text-red-300">{b.paymentFailureReason}</p>}
      <div className="mt-4 grid grid-cols-2 gap-2">{code&&<><button type="button" onClick={()=>void copy()} className="rounded-xl bg-orange-500 p-3 font-bold text-slate-950"><Copy className="inline h-4 w-4"/> Salin kode</button><button type="button" onClick={download} className="rounded-xl bg-slate-800 p-3 font-semibold"><Download className="inline h-4 w-4"/> Simpan kode</button></>}</div>
      {feedback&&<p role="status" className="mt-2 text-xs text-slate-300">{feedback}</p>}
    </section></div>;
}
