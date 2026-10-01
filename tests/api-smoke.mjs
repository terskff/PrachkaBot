import {createHmac} from 'node:crypto';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {readFileSync,readdirSync} from 'node:fs';
import {bookingWeek} from '../lib/schedule.ts';
const mf=new Miniflare({modules:[{type:'ESModule',path:'dist/server/index.js'},...readdirSync('dist/server',{recursive:true}).filter(p=>p.endsWith('.js')&&p!=='index.js').map(path=>({type:'ESModule',path:'dist/server/'+path}))],modulesRoot:'dist/server',compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'integration'},bindings:{TELEGRAM_BOT_TOKEN:'local-test-token'}});
const db=await mf.getD1Database('DB');
for(const stmt of readFileSync('drizzle/0000_boring_miracleman.sql','utf8').split('--> statement-breakpoint')){if(stmt.trim())await db.prepare(stmt.trim()).run();}
const url='http://127.0.0.1:5173/api/app';
function auth(id){const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id,first_name:'QA'})});const data=[...p].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n');const key=createHmac('sha256','WebAppData').update('local-test-token').digest();p.set('hash',createHmac('sha256',key).update(data).digest('hex'));return p.toString();}
async function call(id,body){const r=await mf.dispatchFetch(url,{method:body?'POST':'GET',headers:{'x-telegram-init-data':id?auth(id):'','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};}
const admin=(await call(991001)).data;
assert.equal(admin.admin,true);
assert.deepEqual((await db.prepare('PRAGMA table_info(bookings)').all()).results.map(row=>row.name).filter(name=>name==='surname'||name==='dorm'),['surname','dorm']);
assert.deepEqual(admin.days.map(d=>d.date),[admin.today,admin.tomorrow]);
assert.equal((await call(991002)).data.admin,false);
assert.equal((await call(0,{action:'book'})).status,401);
const details={surname:'Иванов',dorm:'Общежитие 14',room:'502'};
for(const day of admin.days){
  const weekday=new Date(day.date+'T12:00:00Z').getUTCDay();
  if(weekday>=1&&weekday<=5){
    assert.ok(day.slots.every(slot=>slot.end<=580||slot.start>=630));
    const rejected=await call(991009,{action:'book',date:day.date,start:580,...details});
    assert.equal(rejected.status,400);
    assert.equal(rejected.data.error,'Это время недоступно.');
  }
}
const tomorrowSlots=admin.days[1].slots;
const results=await Promise.all([991001,991002].map(id=>call(id,{action:'book',date:admin.tomorrow,start:tomorrowSlots[0].start,...details})));
assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
const winner=results.findIndex(r=>r.status===200);
const winnerId=[991001,991002][winner];
const booking=results[winner].data.id;
assert.equal((await call(winnerId,{action:'book',date:admin.tomorrow,start:tomorrowSlots[1].start,...details})).status,409);
const saved=(await call(winnerId)).data;
assert.equal(saved.mine[0].surname,details.surname);
assert.equal(saved.mine[0].dorm,details.dorm);
assert.equal(saved.mine[0].room,details.room);
const publicData=(await call(0)).data;
const diagnosticURL='http://127.0.0.1:5173/api/diagnostics';
const diagnosticReport={version:1,id:crypto.randomUUID(),events:[{event:'ui_started',elapsedMs:0},{event:'request_timeout',elapsedMs:15000,attempt:1}]};
const diagnosticRequest=(body,headers={})=>mf.dispatchFetch(diagnosticURL,{method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
const countsBeforeDiagnostics=await db.prepare('SELECT (SELECT COUNT(*) FROM bookings) AS bookings,(SELECT COUNT(*) FROM admin) AS admin,(SELECT COUNT(*) FROM settings) AS settings').first();
assert.equal((await diagnosticRequest(diagnosticReport)).status,204);
assert.equal((await diagnosticRequest(diagnosticReport,{'Origin':'https://127.0.0.1:5173','X-Forwarded-Proto':'https'})).status,204);
assert.equal((await diagnosticRequest({...diagnosticReport,id:'not-a-safe-id'})).status,400);
assert.equal((await diagnosticRequest({...diagnosticReport,events:[{event:'unknown',elapsedMs:0}]})).status,400);
assert.equal((await diagnosticRequest({...diagnosticReport,padding:'x'.repeat(9000)})).status,413);
assert.equal((await diagnosticRequest(diagnosticReport,{'Origin':'https://another-site.example'})).status,403);
assert.equal((await diagnosticRequest(diagnosticReport,{'Origin':'https://another-site.example','X-Forwarded-Proto':'https'})).status,403);
assert.equal((await diagnosticRequest(diagnosticReport,{'Sec-Fetch-Site':'cross-site'})).status,403);
assert.deepEqual(await db.prepare('SELECT (SELECT COUNT(*) FROM bookings) AS bookings,(SELECT COUNT(*) FROM admin) AS admin,(SELECT COUNT(*) FROM settings) AS settings').first(),countsBeforeDiagnostics);
assert.equal(publicData.bookings,undefined);
assert.deepEqual(publicData.mine,[]);
assert.deepEqual(publicData.occupied[0],{date:admin.tomorrow,start:tomorrowSlots[0].start,end:tomorrowSlots[0].end});
assert.deepEqual((await call(991003)).data.occupied[0],{date:admin.tomorrow,start:tomorrowSlots[0].start,end:tomorrowSlots[0].end,...details});
assert.equal((await call(991003,{action:'cancel',id:booking})).status,409);
const todaySlots=admin.days[0].slots;
const pastSlot=todaySlots.find(s=>s.start<=admin.nowMinutes);
if(pastSlot)assert.equal((await call(991004,{action:'book',date:admin.today,start:pastSlot.start,...details})).status,409);
const futureSlot=todaySlots.find(s=>s.start>admin.nowMinutes);
if(futureSlot){
  const todayBooking=await call(991004,{action:'book',date:admin.today,start:futureSlot.start,...details});
  assert.equal(todayBooking.status,200);
  assert.equal((await call(991004)).data.mine[0].date,admin.today);
  assert.equal((await call(991004,{action:'cancel',id:todayBooking.data.id})).status,200);
}
assert.equal((await call(991002,{action:'settings',config:admin.config,revision:admin.revision})).status,403);
assert.equal((await call(991001,{action:'settings',config:admin.config,revision:admin.revision})).status,409);
assert.equal((await call(winnerId,{action:'cancel',id:booking})).status,200);
assert.equal((await call(991001,{action:'settings',config:admin.config,revision:admin.revision})).status,200);
const week=bookingWeek(admin.tomorrow);
await db.prepare('INSERT INTO bookings(id,date,start,end,user_id,name,surname,dorm,room,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)').bind('weekly-seed',week.start,480,530,'991020','QA','Иванов','14а','502','test').run();
const weeklyRejected=await call(991020,{action:'book',date:admin.tomorrow,start:tomorrowSlots[2].start,...details});
assert.equal(weeklyRejected.status,409);
assert.match(weeklyRejected.data.error,/одна стирка в неделю/);
await db.prepare('DELETE FROM bookings WHERE id=?').bind('weekly-seed').run();
const weeklyRace=await Promise.all([2,3].map(i=>call(991020,{action:'book',date:admin.tomorrow,start:tomorrowSlots[i].start,...details})));
assert.deepEqual(weeklyRace.map(r=>r.status).sort(),[200,409]);
assert.equal((await call(991020,{action:'cancel',id:weeklyRace.find(r=>r.status===200).data.id})).status,200);
const replacement=await call(991020,{action:'book',date:admin.tomorrow,start:tomorrowSlots[3].start,...details});
assert.equal(replacement.status,200);
assert.equal((await call(991020,{action:'cancel',id:replacement.data.id})).status,200);
console.log('API integration passed: auth, concurrent booking, weekly limit, cancellation/rebooking, saved details, settings.');

await mf.dispose();



