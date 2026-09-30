import {createHmac} from 'node:crypto';
import assert from 'node:assert/strict';
import {Miniflare} from 'miniflare';
import {readFileSync,readdirSync} from 'node:fs';
const mf=new Miniflare({modules:[{type:'ESModule',path:'dist/server/index.js'},...readdirSync('dist/server',{recursive:true}).filter(p=>p.endsWith('.js')&&p!=='index.js').map(path=>({type:'ESModule',path:'dist/server/'+path}))],modulesRoot:'dist/server',compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'integration'},bindings:{TELEGRAM_BOT_TOKEN:'local-test-token'}});
const db=await mf.getD1Database('DB');
for(const stmt of readFileSync('drizzle/0000_boring_miracleman.sql','utf8').split('--> statement-breakpoint')){if(stmt.trim())await db.prepare(stmt.trim()).run();}
const url='http://127.0.0.1:5173/api/app';
function auth(id){const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id,first_name:'QA'})});const data=[...p].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>`${k}=${v}`).join('\n');const key=createHmac('sha256','WebAppData').update('local-test-token').digest();p.set('hash',createHmac('sha256',key).update(data).digest('hex'));return p.toString();}
async function call(id,body){const r=await mf.dispatchFetch(url,{method:body?'POST':'GET',headers:{'x-telegram-init-data':id?auth(id):'','Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,data:await r.json()};}
const admin=(await call(991001)).data;assert.equal(admin.admin,true);assert.equal((await call(991002)).data.admin,false);assert.equal((await call(0,{action:'book'})).status,401);assert.equal((await call(991001,{action:'book',date:admin.today,start:960,room:'502'})).status,409);
const results=await Promise.all([991001,991002].map(id=>call(id,{action:'book',date:admin.tomorrow,start:admin.slots[0].start,room:'502'})));assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);const winner=results.findIndex(r=>r.status===200);const winnerId=[991001,991002][winner];const loserId=[991001,991002][1-winner];const booking=results[winner].data.id;
assert.equal((await call(winnerId,{action:'book',date:admin.tomorrow,start:admin.slots[1].start,room:'502'})).status,409);assert.equal((await call(991002,{action:'settings',config:admin.config,revision:admin.revision})).status,403);assert.equal((await call(991001,{action:'settings',config:admin.config,revision:admin.revision})).status,409);const publicData=(await call(0)).data;assert.equal(publicData.bookings,undefined);assert.deepEqual(publicData.mine,[]);assert.equal((await call(991003,{action:'cancel',id:booking})).status,409);assert.equal((await call(winnerId,{action:'cancel',id:booking})).status,200);assert.equal((await call(991001,{action:'settings',config:admin.config,revision:admin.revision})).status,200);console.log('API integration passed: auth, admin, parallel booking, user limit, date restriction, privacy, cancellation, settings.');

await mf.dispose();



