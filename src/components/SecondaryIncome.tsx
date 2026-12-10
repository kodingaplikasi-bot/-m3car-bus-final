import { useCallback, useEffect, useState } from 'react';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatRupiah } from '../constants/busConfig.ts';
import { subscribePublicSync } from '../firebase.ts';

type Row = { id: string; code: string; paidAt: string; route: string; gross: number; commission: number; net: number };
type Income = { totals: { gross: number; commission: number; net: number }; scope: string; rows: Row[] };
const fmtDate = (s: string) => new Date(s).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' });

export default function SecondaryIncome({ token, onLogout }: { token: string; onLogout: () => void }) {
  const [data, setData] = useState<Income | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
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
  const hide = async (ids: string[]) => {
    if (!ids.length || !window.confirm('Hapus riwayat dari tampilan Anda? Data asli dan total pendapatan tetap tersimpan.')) return;
    setBusy(true); setMessage('');
    try {
      for (let i=0;i<ids.length;i+=200) {
        const r = await fetch('/api/admin/access/income/hide', { method:'PUT', headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({ids:ids.slice(i,i+200)}) });
        if (!r.ok) throw new Error('Sebagian atau seluruh riwayat gagal disembunyikan.');
      }
      setMessage('Riwayat di tampilan Anda disembunyikan.');
    } catch(e) { setMessage(e instanceof Error ? e.message : 'Gagal menyimpan.'); }
    finally { await load(); setBusy(false); }
  };
  const pdf = () => {
    if (!data) return;
    const doc = new jsPDF();
    doc.setFontSize(15); doc.text('M3CAR BUS - LAPORAN PEMASUKAN', 14, 16);
    doc.setFontSize(9); doc.text('Dicetak: '+fmtDate(new Date().toISOString()),14,23);
    doc.text('Laporan riwayat yang tampil; bukan bukti saldo rekening bank.',14,29);
    const total = data.rows.reduce((a,b)=>({gross:a.gross+b.gross,commission:a.commission+b.commission,net:a.net+b.net}),{gross:0,commission:0,net:0});
    doc.text('Bruto: '+formatRupiah(total.gross)+' | Komisi: '+formatRupiah(total.commission),14,36);
    doc.text('Bersih: '+formatRupiah(total.net),14,42);
    autoTable(doc,{startY:48,head:[['Kode','Waktu bayar','Rute','Masuk','Komisi','Bersih']],body:data.rows.map(b=>[b.code,fmtDate(b.paidAt),b.route,formatRupiah(b.gross),formatRupiah(b.commission),formatRupiah(b.net)]),styles:{fontSize:8}});
    doc.save('M3CAR-BUS-pemasukan-'+new Date().toISOString().slice(0,10)+'.pdf');
  };
  return <section className="flex-1 overflow-auto p-4 text-white space-y-4 bg-[#111827]">
    <header className="flex justify-between items-center gap-2"><h1 className="font-bold text-lg">Pendapatan Admin Kedua</h1><button onClick={onLogout} className="underline">Keluar</button></header>
    <p className="text-sm text-slate-300">Hanya pembayaran yang terverifikasi. Angka merupakan catatan aplikasi, bukan saldo bank.</p>
    {data && <><div className="grid gap-2 sm:grid-cols-3">{[['Uang masuk',data.totals.gross],['Potongan komisi',data.totals.commission],['Pendapatan bersih',data.totals.net]].map(([name,value])=><div key={name} className="rounded-xl border border-slate-700 p-3"><p className="text-xs text-slate-400">{name}</p><p className="font-bold text-xl">{formatRupiah(Number(value))}</p></div>)}</div>
      <p className="text-xs text-slate-400">{data.scope==='all_bus'?'Cakupan: seluruh BUS (diizinkan Admin Utama)':'Cakupan: transaksi dengan email pemilik yang sama.'} Total tidak berubah ketika riwayat disembunyikan.</p>
      <div className="flex flex-wrap gap-2"><button onClick={pdf} className="bg-orange-500 text-slate-950 font-bold rounded-lg px-3 py-2">Simpan PDF</button><button disabled={busy||!data.rows.length} onClick={()=>void hide(data.rows.map(b=>b.id))} className="border border-slate-600 rounded-lg px-3 py-2 disabled:opacity-50">Hapus riwayat tampilan</button><button onClick={()=>void load()} className="underline">Segarkan</button></div>
      <div className="space-y-2">{data.rows.map(b=><article key={b.id} className="rounded-lg border border-slate-700 p-3"><div className="flex justify-between gap-2"><strong>{b.code}</strong><span className="text-green-400">SUDAH BAYAR</span></div><p>{b.route}</p><p className="text-xs text-slate-400">{fmtDate(b.paidAt)}</p><p className="text-sm">Masuk {formatRupiah(b.gross)} · Komisi {formatRupiah(b.commission)}</p><div className="flex justify-between"><strong>Bersih {formatRupiah(b.net)}</strong><button disabled={busy} onClick={()=>void hide([b.id])} className="underline text-slate-300">Hapus tampilan</button></div></article>)}{!data.rows.length&&<p>Belum ada riwayat yang tampil.</p>}</div>
    </>}{message&&<p role="status">{message}</p>}{!data&&!message&&<p>Memuat pemasukan...</p>}
  </section>;
}
