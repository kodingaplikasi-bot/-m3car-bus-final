import { useCallback, useEffect, useState } from 'react';

type AccessData = { primary: boolean; admins: { email: string; active: boolean; allBusIncome?: boolean }[]; buses: { id: string; name: string; codeNumber: string; conductorEmail: string }[] };

export default function AdminAccessPanel({ token, primary, onLogout }: { token: string; primary: boolean; onLogout: () => void }) {
  const [data, setData] = useState<AccessData | null>(null);
  const [adminEmail, setAdminEmail] = useState('');
  const [allBusIncome, setAllBusIncome] = useState(false);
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
          <p className="text-xs text-slate-300">Untuk menerima pembayaran, gunakan email Admin Kedua yang sama pada profil pemilik (Bos) armada. Rekening dan QRIS hanya diisi oleh Admin Kedua sendiri.</p>
          <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); void save('secondary', { email: adminEmail, active: true, allBusIncome }); }}>
            <input className={inputClass} type="email" required placeholder="Email Google Admin Kedua" value={adminEmail} onChange={e => setAdminEmail(e.target.value)} />
            <label className="text-sm flex gap-2 items-center"><input type="checkbox" checked={allBusIncome} onChange={e=>setAllBusIncome(e.target.checked)} /> Izinkan melihat seluruh pemasukan BUS</label>
            <button className={buttonClass} disabled={busy}>Daftarkan / Aktifkan</button>
          </form>
          {data?.admins.map(a => <div key={a.email} className="flex flex-wrap justify-between gap-2 text-sm border-b border-slate-700 py-2"><span>{a.email} — {a.active ? 'Aktif' : 'Nonaktif'} · {a.allBusIncome ? 'Seluruh BUS' : 'Email pemilik'}</span><button className="underline" disabled={busy} onClick={()=>void save('secondary',{email:a.email,active:a.active,allBusIncome:!a.allBusIncome})}>Ubah cakupan</button><button className="underline" disabled={busy} onClick={() => void save('secondary', { email: a.email, active: !a.active })}>{a.active ? 'Nonaktifkan' : 'Aktifkan'}</button></div>)}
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
