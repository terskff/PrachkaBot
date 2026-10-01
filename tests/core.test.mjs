import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,unlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {dates,schedule,defaults,validConfig,bookingWeek} from '../lib/schedule.ts';
import {verifyTelegram} from '../lib/telegram.ts';
test('Moscow midnight and year transition',()=>{assert.equal(dates(new Date('2026-09-30T20:59:59Z')).tomorrow,'2026-10-01');assert.equal(dates(new Date('2026-09-30T21:00:00Z')).tomorrow,'2026-10-02');assert.equal(dates(new Date('2026-12-31T21:00:00Z')).tomorrow,'2027-01-02');});
test('booking weeks change on Monday Moscow time, including New Year',()=>{
  assert.deepEqual(bookingWeek('2026-10-04'),{start:'2026-09-28',end:'2026-10-05'});
  assert.deepEqual(bookingWeek('2026-10-05'),{start:'2026-10-05',end:'2026-10-12'});
  assert.deepEqual(bookingWeek('2027-01-01'),{start:'2026-12-28',end:'2027-01-04'});
  assert.equal(bookingWeek(dates(new Date('2026-10-04T20:59:59Z')).today).start,'2026-09-28');
  assert.equal(bookingWeek(dates(new Date('2026-10-04T21:00:00Z')).today).start,'2026-10-05');
});
test('atomic weekly limit counts earlier days, allows next week and releases cancelled bookings',()=>{
  const db=new DatabaseSync(':memory:');
  try{
    for(const file of ['0000_boring_miracleman.sql','0001_fearless_epoch.sql'])db.exec(readFileSync(new URL('../drizzle/'+file,import.meta.url),'utf8'));
    db.exec("INSERT INTO settings VALUES(1,'{}',1)");
    const src=readFileSync(new URL('../app/api/app/route.ts',import.meta.url),'utf8');
    const insert=db.prepare(src.match(/prepare\('(INSERT INTO bookings .*?)'\)\.bind/s)[1].replaceAll("\\'","'"));
    const book=(id,user,date,start=960)=>{const week=bookingWeek(date);return insert.run(id,date,start,start+50,user,'Test','Иванов','14а','502','now',1,user,week.start,week.end,date,start+50,start,date,'2000-01-01',start).changes;};
    assert.equal(book('monday','1','2026-09-28'),1);
    assert.equal(book('friday','1','2026-10-02'),0);
    assert.equal(book('sunday','1','2026-10-04'),0);
    assert.equal(book('other','2','2026-10-02'),1);
    assert.equal(book('next-week','1','2026-10-05'),1);
    db.prepare('DELETE FROM bookings WHERE id=?').run('monday');
    assert.equal(book('replacement','1','2026-10-03'),1);
  }finally{db.close();}
});
test('Thursday matches supplied schedule',()=>{const s=schedule('2026-10-01',defaults);assert.equal(s.slots.length,9);assert.deepEqual(s.slots[0],{start:960,end:1010});assert.equal(s.slots.at(-1).end,1410);assert.deepEqual(s.blocks,[{start:480,end:960,label:'Генеральная уборка'}]);});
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
test('migration keeps old rows and bookings persist across reopen',()=>{
  const file=join(tmpdir(),`botspbpu-${randomUUID()}.sqlite`);
  let db;
  try{
    db=new DatabaseSync(file);
    db.exec(readFileSync(new URL('../drizzle/0000_boring_miracleman.sql',import.meta.url),'utf8'));
    db.exec("INSERT INTO settings VALUES(1,'{}',1)");
    db.exec("INSERT INTO bookings(id,date,start,end,user_id,name,room,created_at) VALUES('old','2026-09-30',480,530,'old-user','Old','501','now')");
    db.exec(readFileSync(new URL('../drizzle/0001_fearless_epoch.sql',import.meta.url),'utf8'));
    assert.deepEqual({...db.prepare("SELECT surname,dorm,room FROM bookings WHERE id='old'").get()},{surname:'',dorm:'',room:'501'});
    const src=readFileSync(new URL('../app/api/app/route.ts',import.meta.url),'utf8');
    const sql=src.match(/prepare\('(INSERT INTO bookings .*?)'\)\.bind/s)?.[1].replaceAll("\\'","'");
    assert.ok(sql,'booking SQL is found in the API');
    const insert=db.prepare(sql);
    const args=(id,user,start,end,rev=1)=>[id,'2026-10-01',start,end,user,'Test','Иванов','Общежитие 14','502','now',rev,user,'2026-09-28','2026-10-05','2026-10-01',end,start,'2026-10-01','2026-09-30',start];
    assert.equal(insert.run(...args('a','1',960,1010)).changes,1);
    assert.equal(insert.run(...args('b','2',960,1010)).changes,0);
    assert.equal(insert.run(...args('c','2',980,1030)).changes,0);
    assert.equal(insert.run(...args('d','1',1010,1060)).changes,0);
    assert.equal(insert.run(...args('e','2',1010,1060,2)).changes,0);
    assert.equal(insert.run(...args('f','2',1010,1060)).changes,1);
    db.close();
    db=new DatabaseSync(file);
    assert.deepEqual({...db.prepare("SELECT surname,dorm,room FROM bookings WHERE id='a'").get()},{surname:'Иванов',dorm:'Общежитие 14',room:'502'});
    assert.equal(db.prepare('SELECT count(*) AS total FROM bookings').get().total,3);
  }finally{db?.close();unlinkSync(file);}
});
