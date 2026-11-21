import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,owner,resident,details} from './laundry-fixture.mjs';

const book=(f,id,date,start,machineId=1)=>f.call(id,{action:'book',date,start,machineId,...details});

test('a Sunday booking for Monday releases precisely seven days after it was created',async()=>{
 const f=fixture('2026-11-22T05:17:31.428Z');
 try{
  const first=await book(f,resident,'2026-11-23',480);
  assert.equal(first.status,200);
  assert.equal((await f.call(resident)).data.bookingAvailableAt,'2026-11-29T05:17:31.428Z');
  assert.equal((await f.call('someone-else')).data.bookingAvailableAt,null);
  assert.equal((await f.call('')).data.bookingAvailableAt,null);
  f.clock('2026-11-29T05:17:31.427Z');
  assert.equal((await book(f,resident,'2026-11-30',480)).data.code,'booking_cooldown');
  assert.equal((await f.call(resident)).data.bookingAvailableAt,'2026-11-29T05:17:31.428Z');
  f.clock('2026-11-29T05:17:31.428Z');
  assert.equal((await f.call(resident)).data.bookingAvailableAt,null);
  assert.equal((await book(f,resident,'2026-11-30',480)).status,200);
  assert.equal((await f.call(resident)).data.bookingAvailableAt,'2026-12-06T05:17:31.428Z');
 }finally{f.db.close();}
});

test('manual booking and cancellation preserve the free reservation workflow',async()=>{
 const f=fixture('2026-11-22T05:00:00Z');
 try{
  const data=(await f.call(resident)).data;
  const first=await book(f,resident,data.tomorrow,480);
  assert.equal(first.status,200);
  const manual=await f.call(owner,{action:'adminBook',date:data.tomorrow,start:530,machineId:2,revision:data.revision,...details});
  assert.equal(manual.status,200);
  assert.equal((await f.call(owner)).data.bookingAvailableAt,null);
  assert.equal((await f.call(resident)).data.bookingAvailableAt,'2026-11-29T05:00:00.000Z');
  assert.equal((await f.call(resident,{action:'cancel',id:first.data.id})).status,200);
  assert.equal((await f.call(resident)).data.bookingAvailableAt,null);
  assert.equal((await book(f,resident,data.tomorrow,630)).status,200);
 }finally{f.db.close();}
});

test('migration keeps all history and uses existing creation times',async()=>{
 const f=fixture('2026-11-22T05:01:00Z',{through:5});
 try{
  f.db.prepare('INSERT INTO settings VALUES(1,?,1)').run('{}');
  const insert=f.db.prepare("INSERT INTO bookings(id,group_id,machine_id,date,start,end,user_id,name,room,created_at,status) VALUES(?,?,1,'2026-11-23',?,? ,?,'Test','502',?,?)");
  insert.run('last','last',480,530,resident,'2026-11-22T05:01:00.000Z','active');
  insert.run('cancelled','cancelled',530,580,resident,'2026-11-22T06:01:00.000Z','cancelled');
  insert.run('frozen','frozen',630,680,resident,'2026-11-22T06:01:00.000Z','frozen');
  insert.run('invalid','invalid',680,730,'invalid-ts','now','active');
  const bookings=()=>f.db.prepare('SELECT * FROM bookings ORDER BY id').all();
  const before=bookings();
  f.db.exec(readFileSync('drizzle/0006_booking_cooldown.sql','utf8').replaceAll("'now'",'test_now()'));
  assert.deepEqual(bookings(),before);
  assert.equal((await f.call(resident)).data.bookingAvailableAt,'2026-11-29T05:01:00.000Z');
  assert.equal((await f.call('invalid-ts')).data.bookingAvailableAt,null);
 }finally{f.db.close();}
});
