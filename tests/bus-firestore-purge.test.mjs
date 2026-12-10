import assert from 'node:assert/strict';
import { FirestoreRestStore } from './src/backend/store.ts';
import { sha256Hex } from './src/backend/webCrypto.ts';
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
  const paidState=await store.readState();
  for(const b of paidState.bookings){b.paymentStatus='paid';b.bookingCode='CODE-'+b.id;b.qrToken=JSON.stringify({id:b.bookingCode});b.walletCredited=true;}
  paidState.walletTransactions.push({id:'LEDGER-REGION-FIRST',busId:bus.id,bossId:boss?.id||'',ownerEmail:first,type:'commission_deduction',direction:'debit',amount:10000,balanceBefore:100000,balanceAfter:90000,referenceId:one.id,description:'commission '+one.id,actor:primary,createdAt:new Date().toISOString()});
  await store.saveState(paidState);
  const backupState=await store.readState();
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
} finally {globalThis.fetch=nativeFetch;}
