import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {dates,schedule,defaults,validConfig,bookingWeek,bookingOpen,moscowMinutes} from '../lib/schedule.ts';
import {verifyTelegram} from '../lib/telegram.ts';
test('Moscow midnight and year transition',()=>{assert.equal(dates(new Date('2026-09-30T20:59:59Z')).tomorrow,'2026-10-01');assert.equal(dates(new Date('2026-09-30T21:00:00Z')).tomorrow,'2026-10-02');assert.equal(dates(new Date('2026-12-31T21:00:00Z')).tomorrow,'2027-01-02');});
test('new booking day opens at 08:00 Moscow on weekdays, weekends and New Year',()=>{
  for(const today of ['2026-10-02','2026-10-03','2027-01-01']){
    const before=new Date(today+'T04:59:59Z'),at=new Date(today+'T05:00:00Z');
    const {tomorrow}=dates(at);
    assert.equal(bookingOpen(tomorrow,before),false);
    assert.equal(bookingOpen(tomorrow,at),true);
    assert.equal(bookingOpen(today,new Date(today+'T00:00:00Z')),true);
    assert.equal(bookingOpen('2030-01-01',at),false);
  }
  assert.equal(bookingOpen('2026-10-04',new Date('2026-10-02T21:00:00Z')),false);
  assert.equal(bookingOpen('2026-10-03',new Date('2026-10-02T21:00:00Z')),true);
});
test('booking weeks change on Monday Moscow time, including New Year',()=>{
  assert.deepEqual(bookingWeek('2026-10-04'),{start:'2026-09-28',end:'2026-10-05'});
  assert.deepEqual(bookingWeek('2026-10-05'),{start:'2026-10-05',end:'2026-10-12'});
  assert.deepEqual(bookingWeek('2027-01-01'),{start:'2026-12-28',end:'2027-01-04'});
  assert.equal(bookingWeek(dates(new Date('2026-10-04T20:59:59Z')).today).start,'2026-09-28');
  assert.equal(bookingWeek(dates(new Date('2026-10-04T21:00:00Z')).today).start,'2026-10-05');
});
test('atomic weekly limit includes earlier days and cancellation releases quota',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    for(const file of ['0000_boring_miracleman.sql','0001_fearless_epoch.sql'])db.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
    const day=moscowMinutes()<480?dates().today:dates().tomorrow,week=bookingWeek(day);
    db.prepare('INSERT INTO settings VALUES(1,?,1)').run(JSON.stringify(defaults));
    db.prepare('INSERT INTO bookings(id,date,start,end,user_id,name,room,created_at) VALUES(?,?,?,?,?,?,?,?)').run('earlier',week.start,480,530,'1','Test','502','old');
    db.exec(readFileSync(new URL('../drizzle/0002_delegated_admins.sql',import.meta.url),'utf8'));
    db.exec(readFileSync(new URL('../drizzle/0003_multi_machine.sql',import.meta.url),'utf8'));
    const insert=db.prepare("INSERT INTO bookings(id,group_id,machine_id,date,start,end,user_id,name,surname,dorm,room,created_at,config_revision) VALUES(?,?,?, ?,960,1010,?,'Test','Иванов','14','502','now',1)");
    assert.throws(()=>insert.run('same-week','same-week',2,day,'1'),/weekly_limit/);
    assert.equal(insert.run('other','other',2,day,'2').changes,1);
    db.prepare("UPDATE bookings SET status='cancelled' WHERE id='earlier'").run();
    assert.equal(insert.run('replacement','replacement',3,day,'1').changes,1);
    assert.equal(db.prepare("SELECT status FROM bookings WHERE id='earlier'").get().status,'cancelled');
  }finally{db.close();}
});
test('Thursday ends with 21:50–22:40 and never offers a 22:40 start',()=>{
  for(const date of ['2026-10-01','2026-10-15','2026-10-22']){
    const s=schedule(date,defaults);
    assert.equal(s.slots.length,8);
    assert.deepEqual(s.slots[0],{start:960,end:1010});
    assert.deepEqual(s.slots.at(-1),{start:1310,end:1360});
    assert.equal(s.close,1360);
    assert.ok(s.slots.every(slot=>slot.start<1360&&slot.end<=1360));
    assert.deepEqual(s.blocks,[{start:480,end:960,label:'Генеральная уборка'}]);
  }
});
test('weekday cleaning blocks 09:40–10:30 and preserves adjacent slots',()=>{
  for(const date of ['2026-09-28','2026-09-29','2026-09-30','2026-10-02']){
    const s=schedule(date,defaults);
    assert.equal(s.slots.length,17);
    assert.deepEqual(s.slots.slice(0,3),[{start:480,end:530},{start:530,end:580},{start:630,end:680}]);
    assert.equal(s.slots.at(-1).end,1380);
    assert.deepEqual(s.blocks,[{start:580,end:630,label:'Проводится уборка'}]);
  }
});
test('weekends keep the 09:40 slot; custom durations and general cleaning cannot overlap weekday cleaning',()=>{
  for(const date of ['2026-10-03','2026-10-04'])assert.ok(schedule(date,defaults).slots.some(s=>s.start===580&&s.end===630));
  for(const config of [{...defaults,duration:60},{...defaults,generalDay:5,generalStart:'10:00',generalEnd:'10:10'},{...defaults,generalDay:5,generalStart:'10:00',generalEnd:'11:00'}]){
    const s=schedule('2026-10-02',config);
    assert.ok(s.slots.length>0);
    assert.ok(s.slots.every(slot=>s.blocks.every(b=>slot.end<=b.start||slot.start>=b.end)));
  }
});
test('config rejects invalid durations, hours and days',()=>{assert.ok(validConfig(defaults));for(const change of [{duration:0},{open:'24:00'},{generalDay:9},{generalDay:-1},{generalEnd:'23:45'},{duration:10.5}])assert.equal(validConfig({...defaults,...change}),false);});
function signed(token,user=42,time=Date.now()){const p=new URLSearchParams({auth_date:String(Math.floor(time/1000)),user:JSON.stringify({id:user,first_name:'Test'})});const str=[...p].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n');const secret=createHmac('sha256','WebAppData').update(token).digest();p.set('hash',createHmac('sha256',secret).update(str).digest('hex'));return p.toString();}
test('Telegram signature, tampering, expiry and future auth',async()=>{const token='test-token';assert.equal((await verifyTelegram(signed(token),token)).id,'42');await assert.rejects(verifyTelegram(signed(token).replace('Test','Hacker'),token));await assert.rejects(verifyTelegram(signed(token), 'wrong'));await assert.rejects(verifyTelegram(signed(token,42,Date.now()-3700000),token));await assert.rejects(verifyTelegram(signed(token,42,Date.now()+120000),token));});
test('migration preserves legacy records; active, cancelled and frozen history survives reopen',()=>{
  const file=join(tmpdir(),`botspbpu-${randomUUID()}.sqlite`);
  let db;
  try{
    db=new DatabaseSync(file);
    db.exec(readFileSync(new URL('../drizzle/0000_boring_miracleman.sql',import.meta.url),'utf8'));
    db.prepare('INSERT INTO settings VALUES(1,?,1)').run(JSON.stringify(defaults));
    db.exec("INSERT INTO bookings(id,date,start,end,user_id,name,room,created_at) VALUES('old','2026-09-30',480,530,'old-user','Old','501','now')");
    db.exec(readFileSync(new URL('../drizzle/0001_fearless_epoch.sql',import.meta.url),'utf8'));
    db.exec(readFileSync(new URL('../drizzle/0002_delegated_admins.sql',import.meta.url),'utf8'));
    db.exec(readFileSync(new URL('../drizzle/0003_multi_machine.sql',import.meta.url),'utf8'));
    assert.deepEqual({...db.prepare("SELECT surname,dorm,room,machine_id,group_id FROM bookings WHERE id='old'").get()},{surname:'',dorm:'',room:'501',machine_id:1,group_id:'old'});
    const insert=db.prepare("INSERT INTO bookings(id,group_id,machine_id,date,start,end,user_id,name,surname,dorm,room,created_at,config_revision) VALUES(?,?,?, ?,?, ?,?,'Test','Иванов','Общежитие 14','502','now',?)");
    const day=moscowMinutes()<480?dates().today:dates().tomorrow;
    const book=(id,user,machine,start=960,revision=1)=>insert.run(id,id,machine,day,start,start+50,user,revision);
    assert.equal(book('a','1',1).changes,1);
    assert.throws(()=>book('b','2',1),/booking_conflict|UNIQUE/);
    assert.throws(()=>book('c','2',1,980),/booking_conflict/);
    assert.throws(()=>book('d','1',2,1060),/weekly_limit/);
    assert.throws(()=>book('e','2',2,1060,2),/schedule_changed/);
    assert.equal(book('f','2',2).changes,1);
    db.exec("UPDATE bookings SET status='frozen',event_id='outage' WHERE id='a'");
    db.exec("UPDATE bookings SET status='cancelled' WHERE id='f'");
    db.close();db=new DatabaseSync(file);
    assert.deepEqual({...db.prepare("SELECT surname,dorm,room,status FROM bookings WHERE id='a'").get()},{surname:'Иванов',dorm:'Общежитие 14',room:'502',status:'frozen'});
    assert.equal(db.prepare('SELECT count(*) total FROM bookings').get().total,3);
    assert.equal(db.prepare("SELECT status FROM bookings WHERE id='f'").get().status,'cancelled');
  }finally{db?.close();unlinkSync(file);}
});
