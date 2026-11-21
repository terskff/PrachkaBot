import {readFileSync,readdirSync} from 'node:fs';
import {stripTypeScriptTypes} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {runInNewContext} from 'node:vm';
export const owner='990001',delegate='990002',resident='990003';
export const details={surname:'Иванов',dorm:'14',room:'502'};
export function fixture(initial='2026-10-07T05:00:00Z',{through=Infinity}={}){
 let iso=initial;const db=new DatabaseSync(':memory:');db.function('test_now',()=>iso);
 for(const name of readdirSync('drizzle').filter(n=>n.endsWith('.sql')&&Number(n.slice(0,4))<=through).sort()){
  if(name.startsWith('0003')){db.prepare('INSERT INTO admin VALUES(1,?)').run(owner);db.prepare('INSERT INTO delegated_admins VALUES(?,?,?)').run(delegate,owner,iso);}
  db.exec(readFileSync('drizzle/'+name,'utf8').replaceAll("'now'",'test_now()'));
 }
 const database={prepare(sql){const stmt=db.prepare(sql.replaceAll("'now'",'test_now()'));const bound=args=>({first:async()=>stmt.get(...args)??null,all:async()=>({results:stmt.all(...args)}),run:async()=>({meta:{changes:stmt.run(...args).changes}})});return {...bound([]),bind:(...args)=>bound(args)};},async batch(statements){db.exec('BEGIN');try{const result=[];for(const s of statements)result.push(await s.run());db.exec('COMMIT');return result;}catch(e){db.exec('ROLLBACK');throw e;}}};
 const clock=class extends Date{constructor(...args){super(...(args.length?args:[iso]));}static now(){return new Date(iso).getTime();}};
 const source=['lib/schedule.ts','lib/laundry-api.ts'].map(name=>stripTypeScriptTypes(readFileSync(name,'utf8').replace(/^import [^;]+;\r?\n/gm,'').replace(/\bexport /g,''),{mode:'transform'})).join('\n');
 const routes=runInNewContext(source+'\n({laundryGET,laundryPOST})',{verifyTelegram:async raw=>{if(!raw)throw Error('unauthorized');return {id:raw,name:'Test',username:'verified_username'};},Date:clock,Intl,Response,URL,crypto,console});
 const call=async(id=owner,body,query='')=>{const req=new Request('https://test/api/app'+query,{method:body?'POST':'GET',headers:{'Content-Type':'application/json','x-telegram-init-data':id},body:body?JSON.stringify(body):undefined});const result=await (body?routes.laundryPOST:routes.laundryGET)(req,database,{});return {status:result.status,data:await result.json()};};
 return {db,call,clock:next=>iso=next,database};
}
