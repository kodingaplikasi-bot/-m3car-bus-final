import { useCallback, useEffect, useState } from 'react';

type AccessData = { primary: boolean; admins: { email: string; active: boolean; regionSlot?: number; regionName?: string; tokens?: {remaining:number;used:number;available:number} }[]; buses: { id: string; name: string; codeNumber: string; conductorEmail: string }[] };

export default function AdminAccessPanel({ token, primary, onLogout }: { token: string; primary: boolean; onLogout: () => void }) {
  const [data, setData] = useState<AccessData | null>(null);
  const [adminEmail, setAdminEmail] = useState('');
  const [regionSlot,setRegionSlot]=useState('1');
  const [regionName,setRegionName]=useState('');
  const [amounts,setAmounts]=useState<Record<string,string>>({});
  const [busId, setBusId] = useState('');
  const [conductorEmail, setConductorEmail] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const res = await fetch('/api/admin/access', { headers: { Authorization: 'Bearer ' + token } });
    const json = await res.json();
    if (!res.ok) throw new Error(json.error || 'Gagal membaca akses BUS.');
    setData(json as AccessData);
  }, [token]);
  useEffect(() => { load().catch(e => setMessage(e.message)); }, [load]);
  async function save(path: string, payload: object) {
    setBusy(true);
    setMessage('');
    try {
      const res = await fetch('/api/admin/access/' + path, { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: JSON.stringify(payload) });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Gagal menyimpan.');
      setMessage('Berhasil disimpan.');
      await load();
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Gagal menghubungi server.'); }
    finally { setBusy(false); }
  }
  const inputClass = 'w-full rounded-lg bg-slate-800 text-white px-3 py-2 border border-slate-600';
  const buttonClass = 'rounded-lg bg-orange-500 text-slate-950 font-bold px-4 py-2 disabled:opacity-50';
  return <section className="bg-[#111827] text-white p-4 border border-slate-700 rounded-xl m-2 space-y-4">
    <details open={!primary || undefined}>
      <summary className="cursor-pointer font-bold">Manajemen Akses BUS — {primary ? 'Admin Utama' : 'Admin Kedua'}</summary>
      <div className="space-y-4 pt-4">
        {primary && <div className="space-y-2">
          <h2 className="font-semibold">Daftarkan Admin Kedua</h2>
          <p className="text-xs text-slate-300">Daerah opsional untuk laporan. Booking dan login kondektur/BOS tidak memerlukan aktivasi daerah atau token. Akses tetap sesuai pemilik atau penugasan armada.</p>
          <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void save('secondary', { email: adminEmail, active: true, regionSlot:Number(regionSlot), regionName }); }}>
            <input className={inputClass} type="email" required placeholder="Email Google Admin Kedua" value={adminEmail} onChange={e => setAdminEmail(e.target.value)} />
            <label className="text-xs">Slot daerah<select className={inputClass} value={regionSlot} onChange={e=>setRegionSlot(e.target.value)}>{Array.from({length:50},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}</select></label>
            <input required className={inputClass} placeholder="Nama daerah" value={regionName} onChange={e=>setRegionName(e.target.value)} />
            <button className={buttonClass} disabled={busy}>Daftarkan / Aktifkan</button>
          </form>
          <p className="text-xs">Terdaftar: {data?.admins.filter(a=>a.regionSlot).length||0}/50 daerah</p>
          {data?.admins.map(a=><div key={a.email} className="rounded-xl border border-slate-700 p-3 space-y-2">
            <p className="font-semibold">{a.regionSlot? a.regionSlot+'. '+a.regionName:'Belum ditetapkan daerah'}</p><p className="text-xs">{a.email} · {a.active?'Aktif':'Nonaktif'}</p>
            <p>Sisa token: {a.tokens?.remaining||0} · Terpakai: {a.tokens?.used||0} · Tersedia: {a.tokens?.available||0}</p>
            <div className="flex flex-wrap gap-2"><input type="number" min="1" max="100000" className={inputClass} placeholder="Jumlah token" value={amounts[a.email]||''} onChange={e=>setAmounts(v=>({...v,[a.email]:e.target.value}))}/><button disabled={busy||!a.regionSlot||Number(amounts[a.email])<1} className={buttonClass} onClick={()=>void save('tokens',{email:a.email,amount:Number(amounts[a.email]),requestId:crypto.randomUUID()})}>Isi ulang token</button>
            <button className="underline" disabled={busy||!a.regionSlot} onClick={()=>void save('secondary',{email:a.email,active:!a.active})}>{a.active?'Nonaktifkan':'Aktifkan'}</button>
            <button className="text-red-400 underline" disabled={busy||!a.regionSlot} onClick={async()=>{try{const res=await fetch('/api/admin/access/purge-preview?email='+encodeURIComponent(a.email),{headers:{Authorization:'Bearer '+token}});const v=await res.json();if(!res.ok)throw Error(v.error);const expected='HAPUS DAERAH '+a.regionSlot;const answer=window.prompt('Hapus PERMANEN '+v.regionName+'? '+v.bookings+' booking, '+v.ledger+' catatan saldo/komisi. Seluruh tiket daerah menjadi tidak berlaku, saldo dan token menjadi nol. Cadangan aplikasi dibersihkan. Ketik '+expected);if(answer===expected)await save('purge',{email:a.email,regionSlot:a.regionSlot,confirmation:answer});else setMessage('Penghapusan dibatalkan.');}catch(e){setMessage(e instanceof Error?e.message:'Gagal memeriksa riwayat.');}}}>Hapus permanen riwayat daerah</button></div>
          </div>)}
        </div>}
        <form className="space-y-2" onSubmit={e => { e.preventDefault(); void save('conductor', { busId, email: conductorEmail }); }}>
          <h2 className="font-semibold">Daftarkan Email Kondektur</h2>
          <select className={inputClass} required value={busId} onChange={e => { setBusId(e.target.value); setConductorEmail(data?.buses.find(b => b.id === e.target.value)?.conductorEmail || ''); }}>
            <option value="">Pilih bus</option>
            {data?.buses.map(b => <option key={b.id} value={b.id}>{b.name} — {b.codeNumber}</option>)}
          </select>
          <input className={inputClass} required type="email" placeholder="Email Google Kondektur" value={conductorEmail} onChange={e => setConductorEmail(e.target.value)} />
          <button className={buttonClass} disabled={busy || !busId}>Simpan Kondektur</button>
        </form>
        <p className="text-sm text-slate-300">Kondektur masuk dengan email Google yang didaftarkan dan hanya dapat mengakses bus yang ditugaskan.</p>
        {message && <p role="status" className="text-sm">{message}</p>}
        {!primary && <button className="underline" onClick={onLogout}>Keluar</button>}
      </div>
    </details>
  </section>;
}
