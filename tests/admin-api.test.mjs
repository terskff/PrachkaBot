import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,owner,delegate,resident,details} from './laundry-fixture.mjs';
test('existing owner and delegates survive migration; only founder manages access',async()=>{
 const f=fixture();try{
  assert.equal((await f.call(owner)).data.founder,true);assert.equal((await f.call(delegate)).data.admin,true);
  assert.equal((await f.call(resident)).data.admin,false);
  assert.equal((await f.call(delegate,{action:'administrator',userId:resident,active:true})).status,403);
  assert.equal((await f.call(owner,{action:'administrator',userId:resident,active:true})).status,200);
  assert.equal((await f.call(resident)).data.admin,true);
  assert.equal((await f.call(owner,{action:'administrator',userId:resident,active:false})).status,200);
  assert.equal((await f.call(resident)).data.admin,false);
  assert.equal((await f.call(owner,{action:'administrator',userId:owner,active:false})).status,400);
 }finally{f.db.close();}
});
test('manual booking supports future dates, per-machine conflicts and surname visibility',async()=>{
 const f=fixture();try{
  let current=(await f.call(owner)).data;
  const book=(who,machineId,start=480)=>f.call(who,{action:'adminBook',date:'2026-10-14',machineId,start,revision:current.revision,...details});
  assert.equal((await book(resident,1)).status,403);
  assert.equal((await f.call(resident,undefined,'?date=2026-10-14')).status,403);
  const first=await book(delegate,1);assert.equal(first.status,200);
  assert.equal((await book(owner,1)).status,409);assert.equal((await book(owner,2)).status,200);
  const day=(await f.call(owner,undefined,'?date=2026-10-14')).data.adminDay;
  assert.equal(day.bookings.length,2);assert.equal(day.bookings[0].surname,'Иванов');
  assert.equal(f.db.prepare('SELECT booked_by FROM bookings WHERE id=?').get(first.data.id).booked_by,delegate);
  assert.equal((await f.call(delegate,{action:'cancel',id:first.data.id})).status,200);
  assert.equal(f.db.prepare('SELECT status FROM bookings WHERE id=?').get(first.data.id).status,'cancelled');
  for(const date of ['2026-02-30','2026-01-01','not-a-date'])assert.equal((await f.call(owner,undefined,'?date='+date)).status,400);
  current=(await f.call(owner)).data;
  assert.equal((await f.call(owner,{action:'settings',paused:true,revision:current.revision})).status,400);
  assert.equal((await book(delegate,3)).status,200);
 }finally{f.db.close();}
});
test('Thursday hours remain fixed; pausing preserves records and future breakdown freezes manual bookings',async()=>{
 const f=fixture();try{
  const data=(await f.call()).data,day=(await f.call(owner,undefined,'?date=2026-10-15')).data.adminDay;
  assert.deepEqual(day.slots.at(-1),{start:1310,end:1360});
  assert.equal((await f.call(owner,{action:'settings',paused:true,revision:data.revision,open:'07:00'})).status,400);
  assert.equal((await f.call(owner,{action:'adminBook',date:day.date,start:1360,machineId:1,revision:data.revision,...details})).status,400);
  const reservation=await f.call(delegate,{action:'adminBook',date:day.date,start:1310,machineId:1,revision:data.revision,...details});assert.equal(reservation.status,200);
  const broken=await f.call(owner,{action:'machineStatus',machineId:1,status:'broken',revision:1,reason:'Проверка поломки'});assert.equal(broken.status,200);
  assert.equal(f.db.prepare('SELECT status FROM bookings WHERE id=?').get(reservation.data.id).status,'frozen');
  assert.equal((await f.call(owner,{action:'machineStatus',machineId:1,status:'working',revision:2,reason:'Проверка ремонта'})).status,200);
  assert.equal((await f.call(owner,{action:'restore',groupId:reservation.data.id,eventId:broken.data.eventId})).status,200);
 }finally{f.db.close();}
});

test('manual wash and dryer share a group and cancel together',async()=>{
 const f=fixture();try{
  const data=(await f.call(owner)).data;
  const result=await f.call(delegate,{action:'adminBook',date:'2026-10-14',machineId:3,start:480,dryer:{machineId:4,start:530},revision:data.revision,...details});assert.equal(result.status,200);
  const rows=f.db.prepare('SELECT * FROM bookings WHERE group_id=? ORDER BY start').all(result.data.id);
  assert.equal(rows.length,2);assert.deepEqual(rows.map(b=>b.machine_id),[3,4]);
  assert.ok(rows.every(b=>b.user_id==='manual:'+result.data.id&&b.booked_by===delegate&&b.surname===details.surname));
  assert.equal(rows[1].start,rows[0].end);
  assert.equal((await f.call(owner,{action:'cancel',id:result.data.id})).status,200);
  assert.equal(f.db.prepare("SELECT count(*) n FROM bookings WHERE group_id=? AND status='cancelled'").get(result.data.id).n,2);
 }finally{f.db.close();}
});

test('invalid, occupied or broken manual dryer never leaves a partial wash',async()=>{
 const f=fixture();try{
  const data=(await f.call(owner)).data;
  const body={action:'adminBook',date:'2026-10-14',machineId:3,start:480,revision:data.revision,...details};
  for(const dryer of [42,[],{}, {machineId:3,start:530},{machineId:4,start:480},{machineId:4,start:531}]){
   assert.equal((await f.call(owner,{...body,dryer})).status,400);
   assert.equal(f.db.prepare('SELECT count(*) n FROM bookings').get().n,0);
  }
  assert.equal((await f.call(owner,{...body,machineId:2,dryer:{machineId:4,start:530}})).status,200);
  assert.equal((await f.call(delegate,{...body,dryer:{machineId:4,start:530}})).status,409);
  assert.equal(f.db.prepare('SELECT count(*) n FROM bookings WHERE machine_id=3').get().n,0);
  assert.equal((await f.call(owner,{action:'machineStatus',machineId:6,status:'broken',revision:1})).status,200);
  assert.equal((await f.call(owner,{...body,dryer:{machineId:6,start:530}})).status,409);
  assert.equal(f.db.prepare('SELECT count(*) n FROM bookings WHERE machine_id=3').get().n,0);
 }finally{f.db.close();}
});

test('both manual entries are hidden before opening and appear at exactly 08:00',async()=>{
 const f=fixture('2026-11-08T04:59:59Z');try{
  const data=(await f.call(owner)).data;
  assert.equal((await f.call(owner,{action:'adminBook',date:data.tomorrow,machineId:3,start:480,dryer:{machineId:4,start:530},revision:data.revision,...details})).status,200);
  assert.equal((await f.call(owner)).data.occupied.length,2);
  assert.equal((await f.call(resident)).data.occupied.length,0);
  f.clock('2026-11-08T05:00:00Z');assert.equal((await f.call(resident)).data.occupied.length,2);
 }finally{f.db.close();}
});

test('status notices are identical for all recipients, with no reason or extra admin message',async()=>{
 const f=fixture('2026-11-08T14:00:00Z');try{
  for(const id of [owner,delegate,resident,'another'])await f.call(id);
  const notice=async(status,revision)=>{
   const changed=await f.call(owner,{action:'machineStatus',machineId:1,status,revision,reason:'Сломалась'});assert.equal(changed.status,200);
   const event=changed.data.eventId;
   const rows=f.db.prepare('SELECT user_id,text FROM notification_outbox WHERE event_key=?').all((status==='broken'?'break:':'repair:')+event);
   assert.deepEqual(rows.map(r=>r.user_id).sort(),[owner,delegate,resident,'another'].sort());
   assert.equal(new Set(rows.map(r=>r.text)).size,1);
   assert.doesNotMatch(rows[0].text,/Причина|Сломалась|Ваши записи затронуты|Администратор:/);
   assert.equal(f.db.prepare('SELECT count(*) n FROM notification_outbox WHERE event_key=?').get('status:'+event).n,0);
   return rows[0].text;
  };
  assert.equal(await notice('broken',1),'🔴 Машинка №1 сломалась.\n\nЕсли вы были записаны на №1 на 8 или 9 ноября, недельное ограничение сброшено - запишитесь заново.');
  assert.equal(await notice('working',2),'🟢 Машинка №1 снова работает - запись открыта.');
 }finally{f.db.close();}
});
