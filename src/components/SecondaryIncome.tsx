import { useCallback, useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatRupiah } from '../constants/busConfig.ts';
import { subscribePublicSync } from '../firebase.ts';

type Row = {paymentMethod?:string;paymentConductorName?:string;tokenSeatsConsumed?:number;busName?:string;busPoName?:string;busVehicleCode?:string;departureTime?:string; id: string; code: string; paidAt: string; route: string; gross: number; commission: number; net: number };
type Income = { totals: { gross: number; commission: number; net: number }; scope: string; regionName: string; regionSlot: number; tokens: {remaining:number;used:number;available:number}; rows: Row[]; checkedBookings?: {id:string;code:string;passengerName:string;route:string;seatNumbers:number[];totalPrice:number;date:string;departureTime:string;paymentStatus:string;status:string}[] };
const fmtDate = (s: string) => new Date(s).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

export default function SecondaryIncome({ token, onLogout }: { token: string; onLogout: () => void }) {
  const [data, setData] = useState<Income | null>(null);
  const [message, setMessage] = useState('');
  const load = useCallback(async () => {
    try {
      const r = await fetch('/api/admin/access/income', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
      if (r.status === 401 || r.status === 403) { setData(null); setMessage('Akses tidak aktif. Silakan masuk kembali.'); return; }
      if (!r.ok) throw new Error('Gagal memuat pemasukan.');
      setData(await r.json());
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Server tidak tersedia.'); }
  }, [token]);
  useEffect(() => {
    void load();
    const unsub = subscribePublicSync(() => void load());
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 12000);
    return () => { unsub(); clearInterval(timer); };
  }, [load]);
  const pdf = () => {
    if (!data) return;
    const doc = new jsPDF();
    doc.setFontSize(15); doc.text('M3CAR BUS - LAPORAN PEMASUKAN', 14, 16);
    doc.setFontSize(9); doc.text('Dicetak: '+fmtDate(new Date().toISOString()),14,23);
    doc.text('Laporan riwayat yang tampil; bukan bukti saldo rekening bank.',14,29);
    const total = data.rows.reduce((a,b)=>({gross:a.gross+b.gross,commission:a.commission+b.commission,net:a.net+b.net}),{gross:0,commission:0,net:0});
    doc.text('Bruto: '+formatRupiah(total.gross)+' | Komisi: '+formatRupiah(total.commission),14,36);
    doc.text('Bersih: '+formatRupiah(total.net),14,42);
    autoTable(doc,{startY:48,head:[['Kode','Waktu bayar','Bus / Berangkat','Rute','Masuk','Komisi','Bersih']],body:data.rows.map(b=>[b.code,fmtDate(b.paidAt),[b.busPoName,b.busName,b.busVehicleCode,b.departureTime].filter(Boolean).join(' / '),b.route,formatRupiah(b.gross),formatRupiah(b.commission),formatRupiah(b.net)]),styles:{fontSize:8}});
    doc.save('M3CAR-BUS-pemasukan-'+new Date().toISOString().slice(0,10)+'.pdf');
  };
  return <section className="flex-1 overflow-auto p-4 text-white space-y-4 bg-[#111827]">
    <header className="flex justify-between items-center gap-2"><h1 className="font-bold text-lg">Pendapatan Admin Kedua</h1><button onClick={onLogout} className="underline">Keluar</button></header>
    <p className="text-sm text-slate-300">Hanya pembayaran yang terverifikasi. Angka merupakan catatan aplikasi, bukan saldo bank.</p>

    {data && <><div className="rounded-xl border border-slate-700 p-3"><h2 className="font-bold">Daerah {data.regionName}</h2><p className="text-xl font-bold">Sisa Token: {data.tokens.remaining}</p><p>Terpakai: {data.tokens.used} · Tersedia untuk booking baru: {data.tokens.available}</p>{data.tokens.available===0&&<p className="text-orange-400">Booking baru ditutup. Hubungi Admin Utama untuk isi ulang.</p>}</div><div className="grid gap-2 sm:grid-cols-3">{[['Uang masuk',data.totals.gross],['Potongan komisi',data.totals.commission],['Pendapatan bersih',data.totals.net]].map(([name,value])=><div key={name} className="rounded-xl border border-slate-700 p-3"><p className="text-xs text-slate-400">{name}</p><p className="font-bold text-xl">{formatRupiah(Number(value))}</p></div>)}</div>
      <p className="text-xs text-slate-400">Cakupan: transaksi daerah Anda saja. Riwayat transaksi dan komisi tidak dapat dihapus.</p>
      <div className="flex flex-wrap gap-2"><button onClick={pdf} className="bg-orange-500 text-slate-950 font-bold rounded-lg px-3 py-2">Simpan PDF</button><button onClick={()=>void load()} className="underline">Segarkan</button></div>
      <section className="space-y-2"><h2 className="font-bold">CEK KODE LIVE — Daerah Anda</h2>{data.checkedBookings?.map(b=><article key={b.id} className="rounded-lg border border-slate-700 p-3"><strong>{b.passengerName} · {b.code}</strong><p>{b.route} · {b.date} · {b.departureTime} WIB · Kursi {b.seatNumbers.join(', ')}</p><p>{formatRupiah(b.totalPrice)}</p><strong className={b.paymentStatus==='paid'||b.paymentStatus==='recovered'?'text-emerald-400':'text-red-400'}>{b.status==='checked_in'?'SUDAH CHECK-IN':b.paymentStatus==='pending'?'BELUM BAYAR':b.paymentStatus==='paid'||b.paymentStatus==='recovered'?'SUDAH LUNAS':'DITOLAK / HANGUS'}</strong></article>)}</section>
      <div className="space-y-2">{data.rows.map(b=><article key={b.id} className="rounded-lg border border-slate-700 p-3"><div className="flex justify-between gap-2"><strong>{b.code}</strong><span className="text-green-400">SUDAH BAYAR</span></div><p>{[b.busPoName,b.busName,b.busVehicleCode].filter(Boolean).join(' · ')}</p><p>{b.route} · {b.departureTime||'-'} WIB</p><p className="text-xs">{b.paymentMethod||'-'} · Kenek: {b.paymentConductorName||'-'} · Token: {b.tokenSeatsConsumed??'-'}</p><p className="text-xs text-slate-400">{fmtDate(b.paidAt)}</p><p className="text-sm">Masuk {formatRupiah(b.gross)} · Komisi {formatRupiah(b.commission)}</p><div className="flex justify-between"><strong>Bersih {formatRupiah(b.net)}</strong></div></article>)}{!data.rows.length&&<p>Belum ada riwayat yang tampil.</p>}</div>
    </>}{message&&<p role="status">{message}</p>}{!data&&!message&&<p>Memuat pemasukan...</p>}
  </section>;
}
