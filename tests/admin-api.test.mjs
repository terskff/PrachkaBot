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
