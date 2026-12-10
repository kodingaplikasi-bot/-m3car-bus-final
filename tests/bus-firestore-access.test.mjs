import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing';
import { doc, setDoc, updateDoc, deleteDoc, getDoc, serverTimestamp } from 'firebase/firestore';
const env = await initializeTestEnvironment({ projectId:'demo-m3car-bus', firestore:{rules:readFileSync(process.env.BUS_RULES_FILE,'utf8')} });
const secondary='secondary@example.com', primary='kodingaplikasi@gmail.com';
const hash=createHash('sha256').update(secondary).digest('hex');
try {
  await env.withSecurityRulesDisabled(async ctx => {
    const db=ctx.firestore();
    await setDoc(doc(db,'bus_secondary_admins',hash),{email:secondary,active:true});
    await setDoc(doc(db,'bus_secondary_payment',hash),{ownerEmail:secondary,accountNumber:'1234567890'});
    await setDoc(doc(db,'admins','secondary-uid'),{uid:'secondary-uid',email:secondary});
    await setDoc(doc(db,'buses','bus-test'),{id:'bus-test',ownerBossEmail:secondary,conductorEmail:'kenek@example.com'});
    await setDoc(doc(db,'drivers','driver-test'),{id:'driver-test',ownerEmail:secondary});
    await setDoc(doc(db,'bookings','booking-test'),{ownerBossEmail:secondary,conductorEmail:secondary,paymentStatus:'paid'});
    await setDoc(doc(db,'wallet_transactions','tx-test'),{ownerEmail:secondary,amount:10000});
  });
  const second=env.authenticatedContext('secondary-uid',{email:secondary,email_verified:true}).firestore();
  const main=env.authenticatedContext('primary-uid',{email:primary,email_verified:true}).firestore();
  await assertFails(updateDoc(doc(second,'buses','bus-test'),{conductorEmail:secondary}));
  await assertFails(deleteDoc(doc(second,'drivers','driver-test')));
  await assertFails(deleteDoc(doc(second,'bookings','booking-test')));
  await assertFails(deleteDoc(doc(second,'wallet_transactions','tx-test')));
  await assertFails(updateDoc(doc(second,'wallet_transactions','tx-test'),{amount:0}));
  await assertFails(updateDoc(doc(main,'bus_secondary_payment',hash),{accountNumber:'9999999999'}));
  await assertFails(updateDoc(doc(second,'bus_secondary_payment',hash),{accountNumber:'9999999999'}));
  await assertSucceeds(getDoc(doc(second,'wallet_transactions','tx-test')));
  await assertSucceeds(getDoc(doc(second,'bookings','booking-test')));
  await assertSucceeds(setDoc(doc(main,'buses','new-bus'),{id:'new-bus',name:'Bus Test',codeNumber:'BUS01',seatCount:20,seatLayout:'2-2',active:true,updatedAt:serverTimestamp()}));
  console.log('PASS: Firestore secondary access boundaries and primary-only bus registration');
} finally { await env.cleanup(); }
