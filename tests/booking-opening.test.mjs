import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,resident,details} from './laundry-fixture.mjs';
test('resident tomorrow opens at 08:00 Moscow in API and SQL; today remains available',async()=>{
 const f=fixture('2026-10-07T04:59:59Z');try{
  const before=(await f.call(resident)).data;assert.equal(before.tomorrowOpen,false);
  const book=(date,start)=>f.call(resident,{action:'book',date,start,machineId:1,...details});
  assert.equal((await book(before.tomorrow,960)).status,409);
  assert.throws(()=>f.db.prepare("INSERT INTO bookings(id,group_id,machine_id,date,start,end,user_id,name,surname,dorm,room,created_at,config_revision) VALUES('sql','sql',1,?,960,1010,'other','Test','Иванов','14','502','now',1)").run(before.tomorrow),/slot_started/);
  assert.equal((await book(before.today,480)).status,200);
  f.clock('2026-10-07T05:00:00Z');
  assert.equal((await f.call(resident)).data.tomorrowOpen,true);
  assert.equal((await f.call('other',{action:'book',date:before.tomorrow,start:960,machineId:2,...details})).status,200);
 }finally{f.db.close();}
});
