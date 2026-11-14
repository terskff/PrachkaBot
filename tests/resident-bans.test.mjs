import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,owner,delegate,resident,details} from './laundry-fixture.mjs';
const users=(f,who=owner,params='')=>f.call(who,undefined,'?users=1'+params);
const ban=(f,who,target,banned=true,revision=0)=>f.call(who,{action:'residentBan',userId:target,banned,revision,reason:'Нарушение правил'});

test('only active administrators can search, ban and unban; admins and self are protected',async()=>{
 const f=fixture();try{
  await f.call(resident);
  for(const who of ['',resident]){
   assert.equal((await users(f,who)).status,403);
   assert.equal((await ban(f,who,resident)).status,who?403:401);
   assert.equal((await f.call(who)).data.residentPage,undefined);
  }
  for(const id of [owner,delegate])assert.equal((await ban(f,owner,id)).status,403);
  assert.equal((await ban(f,delegate,resident)).status,200);
  assert.equal((await f.call(resident)).data.banned,true);
  assert.equal((await ban(f,owner,resident,false,1)).status,200);
  assert.equal((await f.call(resident)).data.banned,false);
  assert.equal(f.db.prepare('SELECT count(*) n FROM resident_ban_events').get().n,2);
  assert.equal((await ban(f,owner,'999999')).status,404);
  assert.equal((await ban(f,owner,'manual:123')).status,400);
 }finally{f.db.close();}
});

test('ban cancels existing wash/dryer, blocks new bookings and complaints until unban',async()=>{
 const f=fixture('2026-11-14T05:00:00Z');try{
  const data=(await f.call(resident)).data;
  const booked=await f.call(resident,{action:'book',date:data.tomorrow,machineId:1,start:480,dryer:{machineId:4,start:530},...details});assert.equal(booked.status,200);
  const before=f.db.prepare('SELECT * FROM bookings ORDER BY id').all();
  assert.equal((await ban(f,owner,resident)).status,200);
  const after=f.db.prepare('SELECT * FROM bookings ORDER BY id').all();
  assert.equal(after.length,before.length);assert.ok(after.every(b=>b.status==='cancelled'));
  for(let i=0;i<before.length;i++)for(const key of Object.keys(before[i]).filter(k=>!['status','updated_at'].includes(k)))assert.equal(after[i][key],before[i][key]);
  const denied=await f.call(resident,{action:'book',date:data.tomorrow,machineId:3,start:630,userId:owner,...details});assert.equal(denied.status,403);
  assert.equal((await f.call(resident,{action:'complain',kind:'general',text:'Сообщение о проблеме',...details})).status,403);
  assert.equal((await f.call(resident)).data.mine.length,2);
  assert.equal((await f.call(resident,{action:'cancel',id:booked.data.id})).status,409);
  assert.equal(f.db.prepare("SELECT count(*) n FROM bookings WHERE status='cancelled'").get().n,2);
  assert.equal((await f.call(resident)).data.banned,true,'login must never clear ban');
  assert.equal((await ban(f,delegate,resident,false,1)).status,200);
  assert.equal((await f.call(resident,{action:'book',date:data.tomorrow,machineId:3,start:580,...details})).status,200);
  const notes=f.db.prepare('SELECT event_key,user_id,text FROM notification_outbox').all();
  assert.equal(notes.length,1);assert.equal(notes[0].user_id,resident);assert.match(notes[0].event_key,/^resident-ban:/);
  assert.equal(notes[0].text,'Ваш профиль заблокирован.\n\nЕсли вы считаете, что это произошло по ошибке, напишите техническому администратору или пожалуйтесь председу вашего общежития.');
 }finally{f.db.close();}
});

test('ban changes are versioned and repeated requests are idempotent',async()=>{
 const f=fixture();try{
  await f.call(resident);assert.equal((await ban(f,owner,resident)).status,200);
  assert.equal((await ban(f,owner,resident)).data.unchanged,true);
  assert.equal(f.db.prepare('SELECT count(*) n FROM resident_ban_events').get().n,1);
  assert.equal(f.db.prepare('SELECT count(*) n FROM notification_outbox').get().n,1);
  assert.equal((await ban(f,delegate,resident,false,0)).status,409);
  assert.equal((await ban(f,delegate,resident,false,1)).status,200);
  assert.equal(f.db.prepare('SELECT count(*) n FROM notification_outbox').get().n,1,'unban sends no notice');
  assert.equal((await ban(f,owner,resident,true,0)).status,409);
  assert.equal((await ban(f,owner,resident,true,2)).status,200);
  assert.equal(f.db.prepare('SELECT count(*) n FROM notification_outbox').get().n,2,'new ban sends one fresh notice');
 }finally{f.db.close();}
});

test('user search handles Cyrillic case, username, ID, profile and pagination; private notes stay admin-only',async()=>{
 const f=fixture();try{
  await f.call(resident);
  f.db.prepare('UPDATE residents SET surname=?,username=?,dorm=?,room=? WHERE user_id=?').run('Петров','Petrov_User','14а','308',resident);
  for(const query of ['ПЕТРОВ','@petrov_user',resident,'14А 308']){
   const result=await users(f,delegate,'&q='+encodeURIComponent(query));assert.equal(result.status,200);assert.equal(result.data.residentPage.total,1);assert.equal(result.data.residentPage.items[0].user_id,resident);
  }
  assert.equal((await ban(f,owner,resident)).status,200);
  assert.equal((await users(f,owner,'&filter=banned')).data.residentPage.total,1);
  assert.equal((await f.call(resident)).data.ban_reason,undefined);
  const insert=f.db.prepare("INSERT INTO residents(user_id,name,updated_at) VALUES(?,'Тест','2026-11-14')");for(let i=0;i<30;i++)insert.run(String(880000+i));
  const page=(await users(f,owner,'&q=880&page=2')).data.residentPage;assert.equal(page.total,30);assert.equal(page.page,2);assert.equal(page.items.length,5);
  assert.equal((await users(f,owner,'&page=-1')).status,400);
 }finally{f.db.close();}
});

test('SQL guards block booked slots, complaints, restoration and admin promotion for banned residents',async()=>{
 const f=fixture('2026-11-14T05:00:00Z');try{
  const data=(await f.call(resident)).data;
  assert.equal((await ban(f,owner,resident)).status,200);
  assert.throws(()=>f.db.prepare("INSERT INTO bookings(id,group_id,machine_id,date,start,end,user_id,name,room,created_at,config_revision) VALUES('raw','raw',1,?,480,530,?,'Тест','308','now',1)").run(data.tomorrow,resident),/resident_banned/);
  assert.throws(()=>f.db.prepare("INSERT INTO complaints(id,user_id,name,username,surname,dorm,room,kind,text,created_at) VALUES('raw',?,'Тест','','Петров','14','308','general','Проблема','now')").run(resident),/resident_banned/);
  assert.equal((await f.call(owner,{action:'administrator',userId:resident,active:true})).status,403);
  f.db.prepare("INSERT INTO bookings(id,group_id,machine_id,date,start,end,user_id,name,room,created_at,status) VALUES('frozen','frozen',1,?,480,530,?,'Тест','308','now','frozen')").run(data.tomorrow,resident);
  assert.throws(()=>f.db.exec("UPDATE bookings SET status='active' WHERE id='frozen'"),/resident_banned/);
  assert.throws(()=>f.db.prepare("INSERT INTO resident_bans(user_id,active,reason,actor_id,updated_at) VALUES(?,1,'','990001','now')").run(owner),/protected_admin/);
 }finally{f.db.close();}
});

test('a concurrent ban wins over a booking without leaving a partial group',async()=>{
 const f=fixture('2026-11-14T05:00:00Z');try{
  const data=(await f.call(resident)).data;
  const batch=f.database.batch;
  f.database.batch=async statements=>{
   f.db.prepare("INSERT INTO resident_bans(user_id,active,reason,actor_id,updated_at) VALUES(?,1,'','990001','now')").run(resident);
   return batch(statements);
  };
  assert.equal((await f.call(resident,{action:'book',date:data.tomorrow,machineId:1,start:480,dryer:{machineId:4,start:530},...details})).status,403);
  assert.equal(f.db.prepare('SELECT count(*) n FROM bookings').get().n,0);
 }finally{f.db.close();}
});

test('losing admin rights or concurrent target promotion prevents a ban atomically',async()=>{
 for(const mode of ['lost_access','promoted']){
  const f=fixture();try{
   await f.call(resident);const batch=f.database.batch;
   f.database.batch=async statements=>{
    if(mode==='lost_access')f.db.prepare('UPDATE administrators SET active=0 WHERE user_id=?').run(delegate);
    else f.db.prepare('INSERT INTO administrators(user_id) VALUES(?)').run(resident);
    return batch(statements);
   };
   assert.equal((await ban(f,delegate,resident)).status,403);
   assert.equal(f.db.prepare('SELECT count(*) n FROM resident_bans').get().n,0);
   assert.equal(f.db.prepare('SELECT count(*) n FROM resident_ban_events').get().n,0);
  }finally{f.db.close();}
 }
});

test('short notices substitute dryer number and dates across month/year boundaries',async()=>{
 const f=fixture('2026-12-31T12:00:00Z');try{
  const result=await f.call(owner,{action:'machineStatus',machineId:4,status:'broken',revision:1});assert.equal(result.status,200);
  const note=f.db.prepare('SELECT text FROM notification_outbox WHERE event_key=? LIMIT 1').get('break:'+result.data.eventId).text;
  assert.equal(note,'🔴 Сушка №4 сломалась.\n\nЕсли вы были записаны на №4 на 31 декабря или 1 января, недельное ограничение сброшено - запишитесь заново.');
 }finally{f.db.close();}
});

test('empty and multiline ban comments work; invalid fields report the specific problem',async()=>{
 for(const reason of ['', 'Первая строка\nВторая строка', 'Первая строка\r\nВторая строка']){
  const f=fixture();try{
   await f.call(resident);
   assert.equal((await f.call(owner,{action:'residentBan',userId:resident,banned:true,revision:0,reason})).status,200);
   assert.equal(f.db.prepare('SELECT reason FROM resident_bans WHERE user_id=?').get(resident).reason,reason.replace(/\r\n?/g,'\n'));
  }finally{f.db.close();}
 }
 const f=fixture();try{
  await f.call(resident);const body={action:'residentBan',userId:resident,banned:true,revision:0};
  assert.match((await f.call(owner,{...body,userId:'bad'})).data.error,/Telegram ID/);
  assert.match((await f.call(owner,{...body,reason:'a'.repeat(501)})).data.error,/500/);
  assert.match((await f.call(owner,{...body,reason:'a\u0001b'})).data.error,/управляющие/);
  assert.equal(f.db.prepare('SELECT count(*) n FROM resident_bans').get().n,0);
 }finally{f.db.close();}
});

test('imported profiles without Telegram ID cannot masquerade as bannable accounts',async()=>{
 const f=fixture();try{
  await f.call(resident);
  f.db.prepare("INSERT INTO residents(user_id,name,surname,updated_at) VALUES('import:old-id','Архив','Петров','now')").run();
  f.db.prepare('UPDATE residents SET surname=? WHERE user_id=?').run('Петров',resident);
  const list=(await users(f,owner,'&q='+encodeURIComponent('ПЕТРОВ'))).data.residentPage;
  assert.equal(list.total,1);assert.equal(list.items[0].user_id,resident);
  const denied=await f.call(owner,{action:'residentBan',userId:'import:old-id',banned:true,revision:0});
  assert.equal(denied.status,400);assert.match(denied.data.error,/нет Telegram ID/);
  assert.equal(f.db.prepare('SELECT count(*) n FROM resident_bans').get().n,0);
  assert.equal(f.db.prepare("SELECT count(*) n FROM residents WHERE user_id='import:old-id'").get().n,1);
 }finally{f.db.close();}
});

test('ban frees all current/future wash and dryer records including frozen rows; history and other residents remain intact',async()=>{
 const f=fixture('2026-11-14T05:00:00Z');try{
  const data=(await f.call(resident)).data;
  assert.equal((await f.call(resident,{action:'book',date:data.tomorrow,machineId:1,start:480,dryer:{machineId:4,start:530},...details})).status,200);
  assert.equal((await f.call('990004',{action:'book',date:data.tomorrow,machineId:3,start:480,dryer:{machineId:6,start:530},...details})).status,200);
  const insert=f.db.prepare("INSERT INTO bookings(id,group_id,machine_id,date,start,end,user_id,name,room,created_at,status) VALUES(?,?,?,?,?,?,?,?,?,?,'frozen')");
  insert.run('frozen-w','frozen-pair',3,'2026-11-16',480,530,resident,'Тест','308','now');
  insert.run('frozen-d','frozen-pair',6,'2026-11-16',530,580,resident,'Тест','308','now');
  insert.run('history','history',1,'2026-11-13',480,530,resident,'Тест','308','now');
  const others=f.db.prepare('SELECT * FROM bookings WHERE user_id<>? OR date<? ORDER BY id').all(resident,data.today);
  assert.equal((await ban(f,owner,resident)).status,200);
  assert.equal(f.db.prepare("SELECT count(*) n FROM bookings WHERE user_id=? AND date>=? AND status='cancelled'").get(resident,data.today).n,4);
  assert.deepEqual(f.db.prepare('SELECT * FROM bookings WHERE user_id<>? OR date<? ORDER BY id').all(resident,data.today),others);
  assert.equal((await f.call('')).data.occupied.length,2);
  assert.equal((await ban(f,owner,resident,false,1)).status,200);
  assert.equal(f.db.prepare("SELECT count(*) n FROM bookings WHERE user_id=? AND date>=? AND status='cancelled'").get(resident,data.today).n,4);
 }finally{f.db.close();}
});

test('ban and booking cancellation roll back if saving its personal notice fails',async()=>{
 const f=fixture('2026-11-14T05:00:00Z');try{
  const data=(await f.call(resident)).data;
  assert.equal((await f.call(resident,{action:'book',date:data.tomorrow,machineId:1,start:480,...details})).status,200);
  const before=f.db.prepare('SELECT * FROM bookings').all();
  f.db.exec("CREATE TRIGGER simulate_outbox_failure BEFORE INSERT ON notification_outbox BEGIN SELECT RAISE(ABORT,'test_notice_store_failure');END;");
  assert.equal((await ban(f,owner,resident)).status,503);
  assert.equal(f.db.prepare('SELECT count(*) n FROM resident_bans').get().n,0);
  assert.equal(f.db.prepare('SELECT count(*) n FROM resident_ban_events').get().n,0);
  assert.deepEqual(f.db.prepare('SELECT * FROM bookings').all(),before);
 }finally{f.db.close();}
});
