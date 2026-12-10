import type { StoreData } from './store.ts';
import type { BookingRecord } from '../types/bus.ts';

export type DeleteRef = { collection:string; id:string };
export type PurgePlan = { deletes:DeleteRef[]; identifiers:Set<string>; bookings:number; ledger:number; topups:number; audit:number; buses:string[]; bosses:string[] };
const norm=(v:unknown)=>typeof v==='string'?v.trim().toLowerCase():'';
export function bookingIdentifiers(b:Partial<BookingRecord>):string[] {
  return [b.id,b.txId,b.bookingCode].filter((x):x is string=>typeof x==='string'&&x.length>0).map(x=>x.trim().toUpperCase());
}
export function planRegionPurge(data:StoreData,email:string,slot:number):PurgePlan {
  const owner=norm(email);
  const owns=(b:BookingRecord)=>norm(b.secondaryPaymentEmail||b.ownerBossEmail)===owner && (!b.regionSlot||b.regionSlot===slot);
  if(data.bookings.some(b=>norm(b.secondaryPaymentEmail||b.ownerBossEmail)===owner&&b.regionSlot&&b.regionSlot!==slot))throw Error('Identitas transaksi daerah bertentangan. Rekonsiliasi dahulu.');
  const target=data.bookings.filter(owns), others=data.bookings.filter(b=>!owns(b));
  const ids=new Set(target.flatMap(bookingIdentifiers));
  const ownBuses=data.buses.filter(b=>norm(b.ownerBossEmail)===owner);
  const ownBosses=data.bosses.filter(b=>norm(b.ownerEmail)===owner);
  const busIds=new Set(ownBuses.map(b=>b.id)),bossIds=new Set(ownBosses.map(b=>b.id));
  const topups=data.bossTopups.filter(t=>norm(t.ownerEmail)===owner);
  for(const t of topups)ids.add(t.id.toUpperCase());
  const targetLedger=data.walletTransactions.filter(w=>norm(w.ownerEmail)===owner || (w.referenceId&&ids.has(w.referenceId.toUpperCase())));
  const otherLedger=data.walletTransactions.filter(w=>!targetLedger.includes(w));
  // Never zero a shared or reassigned wallet. Ambiguous legacy ownership requires reconciliation.
  if(others.some(b=>b.walletCredited&&b.busId&&busIds.has(b.busId)) ||
     target.some(b=>b.walletCredited&&b.busId&&!busIds.has(b.busId)) ||
     otherLedger.some(w=>(w.busId&&busIds.has(w.busId))||bossIds.has(w.bossId)) ||
     targetLedger.some(w=>(w.busId&&!busIds.has(w.busId)&&data.buses.some(b=>b.id===w.busId))||(w.bossId&&!bossIds.has(w.bossId)&&data.bosses.some(b=>b.id===w.bossId))) ||
     data.bossTopups.some(t=>norm(t.ownerEmail)!==owner&&(bossIds.has(t.bossId)||(t.busId&&busIds.has(t.busId))))) {
    throw Error('Saldo lama bercampur dengan daerah lain. Penghapusan dibatalkan tanpa perubahan.');
  }
  for(const w of targetLedger)ids.add(w.id.toUpperCase());
  const logs=data.auditLogs.filter(l=>[...ids].some(id=>id.length>=6&&l.summary.toUpperCase().includes(id)));
  // Audit entries with explicit booking/ledger references are removed only if all
  // identifiable transaction references belong to this region.
  const otherIds=others.flatMap(bookingIdentifiers).concat(otherLedger.map(w=>w.id.toUpperCase()),data.bossTopups.filter(t=>norm(t.ownerEmail)!==owner).map(t=>t.id.toUpperCase()));
  if(logs.some(l=>otherIds.some(id=>id.length>=6&&l.summary.toUpperCase().includes(id))))throw Error('Audit gabungan antar daerah perlu direkonsiliasi dahulu.');
  const deletes:DeleteRef[]=[
    ...target.map(b=>({collection:'bookings',id:b.id})),
    ...topups.map(t=>({collection:'boss_topups',id:t.id})),
    ...targetLedger.map(w=>({collection:'wallet_transactions',id:w.id})),
    ...logs.map(l=>({collection:'audit_logs',id:l.id})),
  ];
  data.bookings=others;
  data.bossTopups=data.bossTopups.filter(t=>!topups.includes(t));
  data.walletTransactions=otherLedger;
  data.auditLogs=data.auditLogs.filter(l=>!logs.includes(l));
  for(const b of ownBuses)b.walletBalance=0;
  for(const b of ownBosses)b.walletBalance=0;
  // A mixed/corrupt cross-region reference must not be silently kept or removed.
  const remaining=JSON.stringify({bookings:data.bookings,ledger:data.walletTransactions,topups:data.bossTopups,audit:data.auditLogs}).toUpperCase();
  if([...ids].some(id=>id.length>=6&&remaining.includes(id)))throw Error('Referensi transaksi masih terdapat dalam data lain; tidak ada penghapusan dilakukan.');
  return {deletes,identifiers:ids,bookings:target.length,ledger:targetLedger.length,topups:topups.length,audit:logs.length,buses:[...busIds],bosses:[...bossIds]};
}
export function scrubRegionBackup(raw:string,email:string,slot:number) {
  const parsed=JSON.parse(raw) as {meta?:{recordCounts?:{bookings:number}};snapshot?:StoreData};
  const d=parsed.snapshot;
  if(!d || !['bookings','bossTopups','walletTransactions','auditLogs','buses','bosses'].every(k=>Array.isArray((d as unknown as Record<string,unknown>)[k])))throw Error('Format cadangan tidak dikenal; penghapusan dibatalkan.');
  const plan=planRegionPurge(d,email,slot);
  if(parsed.meta?.recordCounts)parsed.meta.recordCounts.bookings=d.bookings.length;
  return {payload:JSON.stringify(parsed),plan,bookingCount:d.bookings.length};
}
