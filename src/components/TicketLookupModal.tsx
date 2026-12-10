import { useState, type FormEvent } from 'react';
import { Search, X } from 'lucide-react';
import type { BookingRecord } from '../types/bus.ts';

interface TicketLookupModalProps {open:boolean;onClose:()=>void;onSelectTicket:(booking:BookingRecord)=>void}
export default function TicketLookupModal({open,onClose,onSelectTicket}:TicketLookupModalProps){
  const [code,setCode]=useState('');const [loading,setLoading]=useState(false);const [error,setError]=useState('');
  if(!open)return null;
  const check=async(e:FormEvent)=>{e.preventDefault();const value=code.trim().toUpperCase();
    if(!/^M3C-[A-Z0-9-]{3,90}$/.test(value)){setError('Masukkan kode booking M3C-... yang valid.');return;}
    setLoading(true);setError('');
    try{const r=await fetch('/api/bookings/check-code',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code:value}),cache:'no-store'});
      const j=await r.json() as {booking?:BookingRecord;error?:string};if(!r.ok||!j.booking)throw Error(j.error||'Kode tidak ditemukan.');
      setCode('');onSelectTicket(j.booking);
    }catch(e){setError(e instanceof Error?e.message:'Gagal menghubungi server.');}finally{setLoading(false);}
  };
  return <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true" aria-label="Cek kode booking"><section className="w-full max-w-md rounded-2xl border border-white/10 bg-[#111827] p-5 text-white"><header className="flex items-center justify-between"><h2 className="text-lg font-bold">CEK KODE BOOKING</h2><button type="button" onClick={onClose} aria-label="Tutup"><X/></button></header><p className="my-3 text-sm text-slate-300">Masukkan kode booking saat tiba. Kondektur dan Admin armada akan menerima informasi kedatangan secara otomatis.</p><form onSubmit={check} className="space-y-3"><input aria-label="Kode booking" value={code} onChange={e=>setCode(e.target.value.toUpperCase())} placeholder="M3C-..." autoComplete="off" autoCapitalize="characters" maxLength={94} className="w-full rounded-xl border border-white/15 bg-slate-900 p-3 font-mono text-white"/><button type="submit" disabled={loading} className="w-full rounded-xl bg-orange-500 p-3 font-bold text-slate-950 disabled:opacity-50"><Search className="inline h-4 w-4"/> {loading?'MENGECEK...':'CEK'}</button></form>{error&&<p role="alert" className="mt-3 text-red-400">{error}</p>}</section></div>;
}
