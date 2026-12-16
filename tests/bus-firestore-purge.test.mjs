import assert from 'node:assert/strict';
import { FirestoreRestStore } from './src/backend/store.ts';
import { sha256Hex } from './src/backend/webCrypto.ts';
import { handleApiRequest } from './src/backend/apiHandler.ts';
const host=process.env.FIRESTORE_EMULATOR_HOST;
if(!host||!/^127\.0\.0\.1:\d+$/.test(host))throw Error('Local emulator required; production access forbidden');
const project='demo-m3car-bus';
const base='http://'+host+'/v1/projects/'+project+'/databases/(default)/documents';
const nativeFetch=globalThis.fetch;
globalThis.fetch=(input,init)=>{
  const url=new URL(typeof input==='string'?input:input.url||String(input));
  if(url.hostname!=='firestore.googleapis.com'||!url.pathname.includes('/projects/'+project+'/'))throw Error('External access blocked in emulator test');
  return nativeFetch('http://'+host+url.pathname+url.search,init);
};
const store=new FirestoreRestStore({FIREBASE_PROJECT_ID:project,FIREBASE_CLIENT_EMAIL:'test@example.com',FIREBASE_PRIVATE_KEY:'emulator-only'});
store.getToken=async()=> 'owner';
const first='labuan-purge@example.com',second='kalideres-purge@example.com',primary='kodingaplikasi@gmail.com';
const doc=(path)=>nativeFetch(base+'/'+path,{headers:{Authorization:'Bearer owner'}});
try{
  // Clear only this isolated emulator project (never a real database).
  const clear=await nativeFetch('http://'+host+'/emulator/v1/projects/'+project+'/databases/(default)/documents',{method:'DELETE'});
  assert.ok(clear.ok);
  const initial=await store.readState();
  const bus=initial.buses[0],route=initial.routes.find(r=>r.busId===bus.id),boss=initial.bosses.find(b=>b.id===bus.ownerBossId);
  assert.ok(route);
  bus.ownerBossEmail=first;bus.walletBalance=90000;
  if(boss){boss.ownerEmail=first;boss.walletBalance=90000;}
  const secondBoss={...initial.bosses[0],id:'BOSS-OTHER-AREA',ownerEmail:second,walletBalance:80000};
  const secondBus={...bus,id:'BUS-OTHER-AREA',ownerBossId:secondBoss.id,ownerBossEmail:second,walletBalance:80000};
  initial.bosses.push(secondBoss);initial.buses.push(secondBus);
  await store.saveState(initial);
  await store.setSecondaryAdmin({email:first,regionSlot:1,regionName:'Labuan',active:true,updatedBy:primary,updatedAt:new Date().toISOString()});
  await store.setSecondaryAdmin({email:second,regionSlot:2,regionName:'Kalideres',active:true,updatedBy:primary,updatedAt:new Date().toISOString()});
  await store.addRegionTokens(first,5,'refill-labuan',primary);
  await store.addRegionTokens(second,45,'refill-kalideres',primary);
  const state=await store.readState();
  const mk=(id,email,unit,slot)=>({id,txId:'TRX-'+id,bookingCode:null,qrToken:null,passengerName:'Emulator fixture',whatsapp:'081234567890',routeId:route.id,route:route.name,origin:route.origin,destination:route.destination,stops:route.stops,busId:unit.id,ownerBossEmail:email,secondaryPaymentEmail:email,regionSlot:slot,date:'2027-01-20',departureTime:'06:30',seatNumbers:[1],pricePerSeat:100000,totalPrice:100000,commissionAmount:10000,netBusRevenue:90000,status:'booked',paymentStatus:'pending',source:'penumpang',createdAt:new Date().toISOString()});
  const one=mk('ORD-REGION-FIRST',first,bus,1),two=mk('ORD-REGION-SECOND',second,secondBus,2);
  state.bookings.push(one,two);
  await store.saveState(state);
  const paidState=await store.readState('archive');
  for(const b of paidState.bookings){b.paymentStatus='paid';b.bookingCode='CODE-'+b.id;b.qrToken=JSON.stringify({id:b.bookingCode});b.walletCredited=true;}
  paidState.walletTransactions.push({id:'LEDGER-REGION-FIRST',busId:bus.id,bossId:boss?.id||'',ownerEmail:first,type:'commission_deduction',direction:'debit',amount:10000,balanceBefore:100000,balanceAfter:90000,referenceId:one.id,description:'commission '+one.id,actor:primary,createdAt:new Date().toISOString()});
  await store.saveState(paidState);
  const backupState=await store.readState('archive');
  await store.saveBackupPayload('BACKUP-REGION-TEST',JSON.stringify({meta:{recordCounts:{bookings:2}},snapshot:backupState}),backupState);
  const stale=await store.readState();
  const result=await store.purgeRegion(first,1);
  assert.equal(result.bookings,1);
  assert.equal((await doc('bookings/'+one.id)).status,404);
  assert.equal((await doc('bookings/'+two.id)).status,200);
  assert.equal((await doc('wallet_transactions/LEDGER-REGION-FIRST')).status,404);
  assert.equal((await doc('bus_region_tokens/'+await sha256Hex(first))).status,404);
  assert.equal((await doc('bus_token_refills/'+await sha256Hex(first+':refill-labuan'))).status,404);
  assert.equal((await store.getRegionQuota(first)).remaining,0);
  assert.equal((await store.getRegionQuota(second)).remaining,44);
  const after=await store.readState();
  assert.equal(after.buses.find(b=>b.id===bus.id).walletBalance,0);
  assert.equal(after.buses.find(b=>b.id===secondBus.id).walletBalance,80000);
  const payload=JSON.parse(await store.readBackupPayload('BACKUP-REGION-TEST'));
  assert.equal(payload.snapshot.bookings.length,1);
  assert.equal(payload.snapshot.bookings[0].id,two.id);
  assert.ok(!JSON.stringify(payload).includes(one.id));
  await assert.rejects(store.saveState(stale));
  await store.addRegionTokens(first,5,'refill-labuan',primary);
  assert.equal((await store.getRegionQuota(first)).remaining,0);
  assert.equal((await store.listSecondaryAdmins()).length,2);
  console.log('PASS: real Firestore emulator REST deletes, scrubbed backup and regional isolation');

  // Verify actual REST writes, not just MemoryStore behavior.
  const fresh=await store.readState();
  const unit=fresh.buses.find(b=>b.id===secondBus.id);
  const newTrip={...two,id:'ORD-ONEWRITE',txId:'TRX-ONEWRITE',bookingCode:'M3C-ONEWRITE-001',doorPayment:true,secondaryPaymentEmail:undefined,regionSlot:undefined,paymentHoldExpiresAt:'2099-01-01T00:00:00.000Z',paymentStatus:'pending',seatNumbers:[3]};
  const transfer={...newTrip,id:'ORD-TRANSFER',txId:'TRX-TRANSFER',bookingCode:'M3C-ONEWRITE-002',seatNumbers:[4]};
  const rejected={...newTrip,id:'ORD-REJECT',txId:'TRX-REJECT',bookingCode:'M3C-ONEWRITE-003',seatNumbers:[5]};
  fresh.bookings.push(newTrip,transfer,rejected);
  await store.saveState(fresh);
  const previousFetch=globalThis.fetch;
  let writes=0;let lockRequests=0;let walletRequests=0;
  globalThis.fetch=(input,init)=>{
    const url=typeof input==='string'?input:input.url||String(input);
    if(url.includes('seat_locks'))lockRequests++;
    if(/wallet_transactions|boss_topups/.test(url))walletRequests++;
    if(url.endsWith(':commit')&&init?.body)writes+=JSON.parse(init.body).writes.length;
    return previousFetch(input,init);
  };
  const authOptions={verifyCaller:async()=>({uid:primary,email:primary,emailLower:primary,emailVerified:true,isAdmin:true})};
  const action=async(code,action,paymentMethod)=>{
    writes=0;lockRequests=0;walletRequests=0;
    const result=await handleApiRequest(new Request('https://bus.test/api/conductor/checkin',{method:'POST',headers:{Authorization:'Bearer test','Content-Type':'application/json'},body:JSON.stringify({code,action,paymentMethod})}),store,{},authOptions);
    assert.equal(result.status,200,await result.text());
    assert.equal(writes,1);assert.equal(lockRequests,0);assert.equal(walletRequests,0);
  };
  await action(newTrip.bookingCode,'pay','CASH');
  await action(transfer.bookingCode,'pay','TRANSFER');
  await action(newTrip.bookingCode,'checkin');
  await action(rejected.bookingCode,'reject');
  globalThis.fetch=previousFetch;
  console.log('PASS: CASH, TRANSFER, CHECK-IN and TOLAK each write exactly one booking document; no wallet or seat-lock access');
  // The history button uses the real database delete operation, not just UI filtering.
  const history=await store.readState();
  const archived={...two,id:'ORD-HISTORY-OLD',txId:'TRX-HISTORY-OLD',bookingCode:'M3C-HISTORY-OLD',date:'2000-01-01',secondaryPaymentEmail:undefined,regionSlot:undefined,paymentStatus:'paid',ownerBossEmail:second};
  const foreign={...archived,id:'ORD-HISTORY-FOREIGN',txId:'TRX-HISTORY-FOREIGN',bookingCode:'M3C-HISTORY-FOREIGN',ownerBossEmail:first};
  const live={...archived,id:'ORD-HISTORY-LIVE',txId:'TRX-HISTORY-LIVE',bookingCode:'M3C-HISTORY-LIVE',date:'2099-01-01'};
  history.bookings.push(archived,foreign,live);
  await store.saveState(history);
  const staleHistory=await store.readState();
  const ownerAuth={verifyCaller:async()=>({uid:second,email:second,emailLower:second,emailVerified:true,isAdmin:false})};
  const remove=await handleApiRequest(new Request('https://bus.test/api/bos/history',{method:'DELETE',headers:{Authorization:'Bearer test'}}),store,{},ownerAuth);
  assert.equal(remove.status,200,await remove.clone().text());
  assert.equal((await doc('bookings/'+archived.id)).status,404);
  assert.equal((await doc('bookings/'+foreign.id)).status,200);
  assert.equal((await doc('bookings/'+live.id)).status,200);
  assert.ok((await store.getPurgedIdentifiers()).has(await sha256Hex(archived.bookingCode)));
  await assert.rejects(store.saveState(staleHistory));
  const centralRemove=await handleApiRequest(new Request('https://bus.test/api/admin/history',{method:'DELETE',headers:{Authorization:'Bearer test'}}),store,{},authOptions);
  assert.equal(centralRemove.status,200,await centralRemove.clone().text());
  assert.equal((await doc('bookings/'+foreign.id)).status,404);
  assert.equal((await doc('bookings/'+live.id)).status,200);
  console.log('PASS: history records permanently deleted through authorized REST API; active tickets stay');

} finally {globalThis.fetch=nativeFetch;}
