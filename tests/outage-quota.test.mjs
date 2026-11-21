import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,owner,resident,details} from './laundry-fixture.mjs';

const book=(f,id,date,machineId,start,dryer)=>f.call(id,{action:'book',date,machineId,start,dryer,...details});
const toggle=(f,machineId,status,revision)=>f.call(owner,{action:'machineStatus',machineId,status,revision,reason:'Проверка отключения'});

test('Sunday outage resets the rolling wait exactly once, including an earlier wash',async()=>{
 const f=fixture('2026-11-03T05:00:00Z');try{
  const earlier=await book(f,resident,'2026-11-03',1,1130);assert.equal(earlier.status,200);
  // A pre-migration reservation can coexist with an earlier booking from a different calendar week.
  f.clock('2026-11-08T14:00:00Z');
  const affected=await book(f,'legacy-user','2026-11-09',1,480);assert.equal(affected.status,200);
  f.db.prepare('UPDATE bookings SET user_id=? WHERE id=?').run(resident,affected.data.id);
  assert.equal((await book(f,resident,'2026-11-08',3,1230)).status,409);
  const event=await toggle(f,1,'broken',1);assert.equal(event.status,200);
  assert.equal(f.db.prepare('SELECT quota_exempt FROM bookings WHERE id=?').get(earlier.data.id).quota_exempt,1);
  const day=(await f.call(resident)).data.days[0];const start=day.slots.at(-1).start;
  assert.equal((await book(f,resident,'2026-11-08',3,start)).status,200);
  assert.equal((await toggle(f,1,'broken',2)).data.unchanged,true);
  assert.equal((await book(f,resident,'2026-11-08',2,day.slots.at(-2).start)).status,409);
  assert.equal((await book(f,resident,'2026-11-09',3,480)).status,409);
  assert.equal((await book(f,resident,'2026-11-09',2,580)).status,400); // cleaning, never offered
  assert.equal((await book(f,resident,'2026-11-09',2,630)).status,409);
 }finally{f.db.close();}
});

test('morning bookings and dependent dryers freeze; unrelated residents retain their quota',async()=>{
 const f=fixture('2026-11-07T05:00:00Z');try{
  assert.equal((await book(f,resident,'2026-11-08',1,480,{machineId:4,start:530})).status,200);
  assert.equal((await book(f,'other','2026-11-08',3,580)).status,200);
  f.clock('2026-11-08T14:00:00Z');
  assert.equal((await toggle(f,1,'broken',1)).status,200);
  assert.equal(f.db.prepare("SELECT count(*) n FROM bookings WHERE user_id=? AND status='frozen'").get(resident).n,2);
  const data=(await f.call(resident)).data,start=data.days[0].slots.at(-1).start;
  assert.equal((await book(f,resident,data.today,3,start)).status,200);
  assert.equal((await book(f,'other',data.today,2,start)).status,409);
  const broadcast=f.db.prepare("SELECT user_id,text FROM notification_outbox WHERE event_key LIKE 'break:%'").all();
  assert.equal(broadcast.length,new Set(broadcast.map(r=>r.user_id)).size);
  assert.match(broadcast.find(r=>r.user_id===resident).text,/недельное ограничение сброшено/);
  assert.equal((await toggle(f,1,'working',2)).status,200);
  assert.ok(f.db.prepare("SELECT count(*) n FROM notification_outbox WHERE event_key LIKE 'repair:%'").get().n>=2);
 }finally{f.db.close();}
});

test('a broken dryer releases the affected quota without cancelling its washer',async()=>{
 const f=fixture('2026-11-07T05:00:00Z');try{
  const wash=await book(f,resident,'2026-11-08',1,480,{machineId:4,start:530});assert.equal(wash.status,200);
  f.clock('2026-11-08T14:00:00Z');assert.equal((await toggle(f,4,'broken',1)).status,200);
  assert.deepEqual({...f.db.prepare('SELECT status,quota_exempt FROM bookings WHERE id=?').get(wash.data.id)},{status:'active',quota_exempt:1});
  const data=(await f.call(resident)).data;assert.equal((await book(f,resident,data.today,3,data.days[0].slots.at(-1).start)).status,200);
 }finally{f.db.close();}
});

test('global pause cannot be enabled and stale paused settings heal automatically',async()=>{
 const f=fixture();try{
  let data=(await f.call(owner)).data;
  assert.equal((await f.call(owner,{action:'settings',paused:true,revision:data.revision})).status,400);
  f.db.prepare("UPDATE settings SET json=json_set(json,'$.paused',json('true')) WHERE id=1").run();
  data=(await f.call(owner)).data;assert.equal(data.config.paused,false);
  assert.equal((await f.call(owner,{action:'adminBook',date:'2026-10-14',machineId:3,start:480,revision:data.revision,...details})).status,200);
  assert.equal((await book(f,resident,data.tomorrow,1,data.days[1].slots[0].start)).status,200);
 }finally{f.db.close();}
});

test('manual reservations remain private until 08:00, including surname and exact boundary',async()=>{
 const f=fixture('2026-11-08T04:59:59Z');try{
  const data=(await f.call(owner)).data;
  const result=await f.call(owner,{action:'adminBook',date:data.tomorrow,machineId:3,start:480,revision:data.revision,...details});assert.equal(result.status,200);
  for(const id of ['',resident])assert.deepEqual((await f.call(id)).data.occupied,[]);
  assert.equal((await f.call(owner)).data.occupied.length,1);
  assert.equal((await f.call(owner,undefined,'?date='+data.tomorrow)).data.adminDay.bookings.length,1);
  f.clock('2026-11-08T05:00:00Z');
  for(const id of ['',resident])assert.equal((await f.call(id)).data.occupied[0].surname,details.surname);
  assert.equal((await book(f,resident,data.tomorrow,3,480)).status,409);
 }finally{f.db.close();}
});

test('historical outage migration preserves replacement quota and every original field',async()=>{
 const f=fixture('2026-11-03T05:00:00Z',{through:5});try{
  const earlier=await book(f,resident,'2026-11-03',1,1130);assert.equal(earlier.status,200);
  f.clock('2026-11-08T14:00:00Z');const affected=await book(f,resident,'2026-11-09',1,480);assert.equal(affected.status,200);
  // Emulate an outage recorded by the old release.
  f.db.exec("INSERT INTO machine_events VALUES('legacy-outage',1,'working','broken',1,'990001','Старая поломка','2026-11-08T14:01:00Z');UPDATE machines SET status='broken',revision=2 WHERE id=1;UPDATE bookings SET status='frozen',event_id='legacy-outage' WHERE machine_id=1 AND date>='2026-11-08';");
  f.clock('2026-11-08T14:05:00Z');const replacement=await book(f,resident,'2026-11-09',3,480);assert.equal(replacement.status,200);
  const before=f.db.prepare('SELECT * FROM bookings ORDER BY id').all();
  const sql=readFileSync('drizzle/0004_outage_quota.sql','utf8').split('--> statement-breakpoint').find(s=>s.includes('UPDATE bookings SET quota_exempt=1')).replaceAll("'now'",'test_now()');
  f.db.exec(sql);f.db.exec(sql);
  const after=f.db.prepare('SELECT * FROM bookings ORDER BY id').all();
  assert.equal(f.db.prepare('SELECT quota_exempt FROM bookings WHERE id=?').get(earlier.data.id).quota_exempt,1);
  assert.equal(f.db.prepare('SELECT quota_exempt FROM bookings WHERE id=?').get(affected.data.id).quota_exempt,1);
  assert.equal(f.db.prepare('SELECT quota_exempt FROM bookings WHERE id=?').get(replacement.data.id).quota_exempt,0);
  const originalFields=rows=>rows.map(row=>Object.fromEntries(Object.entries(row).filter(([key])=>key!=='quota_exempt')));
  assert.deepEqual(originalFields(after),originalFields(before));
 }finally{f.db.close();}
});
