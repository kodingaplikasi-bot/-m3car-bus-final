import { useEffect, useState } from 'react';
import type { BusUnit } from '../types/bus.ts';
import { formatRupiah } from '../constants/busConfig.ts';

export type VehicleDraft={poName:string;vehicleCode:string;plateNumber:string;busType:string;busColor:string;routeOrigin:string;routeDestination:string;fare:number;frontPhoto:string;rearPhoto:string};
export function vehicleDraft(bus?:Partial<BusUnit>):VehicleDraft{return {poName:bus?.poName||bus?.name||'',vehicleCode:bus?.vehicleCode||'',plateNumber:bus?.plateNumber||'',busType:bus?.busType||'',busColor:bus?.busColor||'',routeOrigin:bus?.routeOrigin||'',routeDestination:bus?.routeDestination||'',fare:bus?.fare||0,frontPhoto:bus?.frontPhoto||'',rearPhoto:bus?.rearPhoto||''};}
async function compressPhoto(file:File):Promise<string>{
  if(!file.type.startsWith('image/')||file.size>15000000)throw Error('Pilih gambar maksimal 15 MB.');
  const bitmap=await createImageBitmap(file);
  try{
    const c=document.createElement('canvas'),scale=Math.min(1,850/Math.max(bitmap.width,bitmap.height));
    c.width=Math.max(1,Math.round(bitmap.width*scale));c.height=Math.max(1,Math.round(bitmap.height*scale));
    const ctx=c.getContext('2d');if(!ctx)throw Error('Gambar gagal diproses.');
    ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bitmap,0,0,c.width,c.height);
    for(let q=.8;q>=.15;q-=.1){const out=c.toDataURL('image/jpeg',q);if(out.length<=120000)return out;}
    throw Error('Gambar masih terlalu besar; pilih foto lebih kecil.');
  }finally{bitmap.close();}
}
export function VehicleFields({value,onChange,lockedRoute=false}:{value:VehicleDraft;onChange:(v:VehicleDraft)=>void;lockedRoute?:boolean}){
  const [error,setError]=useState('');
  const cls='w-full rounded-lg border border-slate-600 bg-slate-900 p-2 text-white text-sm';
  return <div className="space-y-2">
    {([['poName','Nama PO','Asli Prima'],['vehicleCode','Kode kendaraan / nomor bodi','AP.128'],['plateNumber','Nomor plat','A 7506 KD'],['busType','Jenis bus','JETBUS 5'],['busColor','Warna bus','Tosca'],['routeOrigin','Asal rute','Labuan'],['routeDestination','Tujuan rute','Kalideres']] as const).map(([k,label,placeholder])=><label key={k} className="block text-xs text-slate-300">{label}<input required className={cls} value={value[k]} placeholder={placeholder} disabled={lockedRoute&&(k==='routeOrigin'||k==='routeDestination')} onChange={e=>onChange({...value,[k]:e.target.value})}/></label>)}
    <label className="block text-xs text-slate-300">Harga tiket (Rp)<input required min={1} type="number" disabled={lockedRoute} className={cls} value={value.fare||''} onChange={e=>onChange({...value,fare:Number(e.target.value)})}/></label>
    <div className="grid grid-cols-2 gap-2">{(['frontPhoto','rearPhoto'] as const).map(k=><label key={k} className="block text-xs text-slate-300">{k==='frontPhoto'?'Foto depan':'Foto belakang'}{value[k]&&<img className="h-24 w-full object-cover rounded" src={value[k]} alt={k==='frontPhoto'?'Bus depan':'Bus belakang'}/>}<input type="file" accept="image/*" required={!value[k]} className="block w-full text-xs" onChange={async e=>{const file=e.target.files?.[0];if(!file)return;try{setError('');onChange({...value,[k]:await compressPhoto(file)});}catch(err){setError(err instanceof Error?err.message:'Foto gagal dimuat.');}}}/></label>)}</div>
    {error&&<p role="alert" className="text-red-400 text-xs">{error}</p>}
  </div>;
}
export default function BosFleet({token}:{token:string}){
  const [buses,setBuses]=useState<BusUnit[]>([]),[edit,setEdit]=useState<string|null>(null),[draft,setDraft]=useState(vehicleDraft()),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const load=async()=>{const r=await fetch('/api/bos/fleet',{headers:{Authorization:'Bearer '+token},cache:'no-store'});if(!r.ok)throw Error('Gagal memuat armada sendiri.');setBuses((await r.json()).buses);};
  useEffect(()=>{void load().catch(e=>setMessage(e.message));},[token]);
  return <section className="rounded-xl border border-slate-700 p-3 space-y-3"><h2 className="font-bold">Armada PO Saya</h2><p className="text-xs text-slate-300">Tambah bus sendiri atau edit identitasnya. Bus baru menunggu aktivasi dan penugasan kenek oleh Admin Utama.</p>
    {buses.map(b=><div key={b.id} className="border-b border-slate-700 pb-2"><p>{b.poName||b.name} | {b.vehicleCode||b.codeNumber} | {b.plateNumber||'-'}</p><p className="text-xs">{b.routeOrigin||'-'} - {b.routeDestination||'-'} · {formatRupiah(b.fare||0)} · {b.active?'AKTIF':'NONAKTIF'}</p><button type="button" className="underline" onClick={()=>{setEdit(b.id);setDraft(vehicleDraft(b));}}>Edit bus</button></div>)}
    <button className="underline" type="button" onClick={()=>{setEdit(null);setDraft(vehicleDraft());}}>Tambah bus baru</button>
    <form className="space-y-2" onSubmit={async e=>{e.preventDefault();setBusy(true);try{const r=await fetch('/api/bos/fleet'+(edit?'/'+encodeURIComponent(edit):''),{method:edit?'PUT':'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(draft)});const j=await r.json();if(!r.ok)throw Error(j.error||'Gagal simpan.');setMessage('Data bus tersimpan.');setEdit(null);setDraft(vehicleDraft());await load();}catch(e){setMessage(e instanceof Error?e.message:'Gagal simpan.');}finally{setBusy(false);}}}>
      <VehicleFields value={draft} onChange={setDraft} lockedRoute={!!edit}/><button disabled={busy} className="bg-orange-500 text-slate-950 font-bold rounded-lg p-2">Simpan bus</button>
    </form>{message&&<p role="status" className="text-xs">{message}</p>}
  </section>;
}
