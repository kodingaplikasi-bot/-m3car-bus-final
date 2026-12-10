import { useCallback, useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatRupiah } from '../constants/busConfig.ts';
import { subscribePublicSync } from '../firebase.ts';
import type { SecondaryPaymentDestination } from '../types/bus.ts';
import BosFleet from './VehicleFields.tsx';
import QrScannerModal from './QrScannerModal.tsx';

type Row = { busPoName?:string;busVehicleCode?:string;busPlateNumber?:string;busConductorName?:string;txId?:string;id: string; code: string; paidAt: string; route: string; gross: number; commission: number; net: number };
type Income = { totals: { gross: number; commission: number; net: number }; scope: string; regionName: string; regionSlot: number; tokens: {remaining:number;used:number;available:number}; rows: Row[] };
const fmtDate = (s: string) => new Date(s).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

export default function SecondaryIncome({ token, onLogout }: { token: string; onLogout: () => void }) {
  const [data, setData] = useState<Income | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [destination, setDestination] = useState<SecondaryPaymentDestination>({bankName:'',accountNumber:'',accountHolder:'',qrPayload:''});
  const [paymentReady, setPaymentReady] = useState(false);
  const [scanOpen, setScanOpen] = useState(false);
  useEffect(() => {
    setPaymentReady(false);
    fetch('/api/admin/access/payment',{headers:{Authorization:'Bearer '+token},cache:'no-store'})
      .then(async r=>{ if(!r.ok) throw Error('Gagal memuat rekening sendiri.'); const body=await r.json(); if(body.destination) setDestination(body.destination); setPaymentReady(true); })
      .catch(e=>setMessage(e.message));
  },[token]);
  async function savePayment() {
    if (!paymentReady) return;
    setBusy(true); setMessage('');
    try {
      const r = await fetch('/api/admin/access/payment',{method:'PUT',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(destination)});
      const body=await r.json(); if(!r.ok) throw Error(body.error || 'Gagal menyimpan.');
      setMessage('Rekening / QRIS milik Anda tersimpan untuk pesanan baru.');
    } catch(e) {setMessage(e instanceof Error?e.message:'Gagal menghubungi server.');}
    finally {setBusy(false);}
  }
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
    autoTable(doc,{startY:48,head:[['Kode','Waktu bayar','Bus / Plat / Kenek','Rute','Masuk','Komisi','Bersih']],body:data.rows.map(b=>[b.code,fmtDate(b.paidAt),[b.busPoName,b.busVehicleCode,b.busPlateNumber,b.busConductorName].filter(Boolean).join(' / '),b.route,formatRupiah(b.gross),formatRupiah(b.commission),formatRupiah(b.net)]),styles:{fontSize:8}});
    doc.save('M3CAR-BUS-pemasukan-'+new Date().toISOString().slice(0,10)+'.pdf');
  };
  return <section className="flex-1 overflow-auto p-4 text-white space-y-4 bg-[#111827]">
    <header className="flex justify-between items-center gap-2"><h1 className="font-bold text-lg">Pendapatan Admin Kedua</h1><button onClick={onLogout} className="underline">Keluar</button></header>
    <p className="text-sm text-slate-300">Hanya pembayaran yang terverifikasi. Angka merupakan catatan aplikasi, bukan saldo bank.</p>
    <BosFleet token={token}/>
    <form className="space-y-2 rounded-xl border border-slate-700 p-3" onSubmit={e=>{e.preventDefault();void savePayment();}}>
      <h2 className="font-bold">Rekening / QRIS saya</h2>
      <p className="text-xs text-slate-300">Hanya Anda yang bisa mengubah tujuan pembayaran milik Anda. Gunakan rekening atau QRIS statis resmi milik sendiri. Pesanan yang sudah dibuat tidak berubah.</p>
      {([['bankName','Nama bank'],['accountNumber','Nomor rekening'],['accountHolder','Nama pemilik rekening'],['qrPayload','Payload QRIS statis']] as const).map(([key,label])=><label key={key} className="block text-xs">{label}<input className="block w-full rounded-lg border border-slate-600 bg-slate-800 p-2 text-white" value={destination[key]} onChange={e=>setDestination(d=>({...d,[key]:e.target.value}))} inputMode={key==='accountNumber'?'numeric':'text'} /></label>)}
      <button type="button" onClick={()=>setScanOpen(true)} disabled={!paymentReady} className="block border border-slate-600 rounded-lg px-3 py-2">Pindai / Unggah gambar QRIS</button>
      <button disabled={busy||!paymentReady} className="rounded-lg bg-orange-500 px-3 py-2 text-slate-950 font-bold disabled:opacity-50">Simpan rekening / QRIS saya</button>
    </form>
    {data && <><div className="rounded-xl border border-slate-700 p-3"><h2 className="font-bold">Daerah {data.regionName}</h2><p className="text-xl font-bold">Sisa Token: {data.tokens.remaining}</p><p>Terpakai: {data.tokens.used} · Tersedia untuk booking baru: {data.tokens.available}</p>{data.tokens.available===0&&<p className="text-orange-400">Booking baru ditutup. Hubungi Admin Utama untuk isi ulang.</p>}</div><div className="grid gap-2 sm:grid-cols-3">{[['Uang masuk',data.totals.gross],['Potongan komisi',data.totals.commission],['Pendapatan bersih',data.totals.net]].map(([name,value])=><div key={name} className="rounded-xl border border-slate-700 p-3"><p className="text-xs text-slate-400">{name}</p><p className="font-bold text-xl">{formatRupiah(Number(value))}</p></div>)}</div>
      <p className="text-xs text-slate-400">Cakupan: transaksi daerah Anda saja. Riwayat transaksi dan komisi tidak dapat dihapus.</p>
      <div className="flex flex-wrap gap-2"><button onClick={pdf} className="bg-orange-500 text-slate-950 font-bold rounded-lg px-3 py-2">Simpan PDF</button><button onClick={()=>void load()} className="underline">Segarkan</button></div>
      <div className="space-y-2">{data.rows.map(b=><article key={b.id} className="rounded-lg border border-slate-700 p-3"><div className="flex justify-between gap-2"><strong>{b.code}</strong><span className="text-green-400">SUDAH BAYAR</span></div><p>{b.busPoName||'-'} - {b.busVehicleCode||'-'} | Plat: {b.busPlateNumber||'-'}</p><p>{b.route} · Kenek: {b.busConductorName||'-'}</p><p className="text-xs text-slate-400">{fmtDate(b.paidAt)}</p><p className="text-sm">Masuk {formatRupiah(b.gross)} · Komisi {formatRupiah(b.commission)}</p><div className="flex justify-between"><strong>Bersih {formatRupiah(b.net)}</strong></div></article>)}{!data.rows.length&&<p>Belum ada riwayat yang tampil.</p>}</div>
    </>}{message&&<p role="status">{message}</p>}{!data&&!message&&<p>Memuat pemasukan...</p>}
    <QrScannerModal open={scanOpen} title="QRIS milik saya" onClose={()=>setScanOpen(false)} onDecoded={payload=>{setDestination(d=>({...d,qrPayload:payload}));setScanOpen(false);}} />
  </section>;
}
