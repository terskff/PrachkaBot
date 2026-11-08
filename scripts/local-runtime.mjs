import {build} from 'esbuild';
import {Miniflare} from 'miniflare';
import {readFile,readdir,mkdir} from 'node:fs/promises';
import {createHmac} from 'node:crypto';
export const LOCAL_TOKEN='local-only-fictional-token';
export function signedSession(id,username='local_resident',token=LOCAL_TOKEN){
 const p=new URLSearchParams({auth_date:String(Math.floor(Date.now()/1000)),user:JSON.stringify({id,first_name:id===990001?'Локальный администратор':'Тестовый жилец',username})});
 const check=[...p].sort(([a],[b])=>a<b?-1:1).map(([k,v])=>`${k}=${v}`).join('\n');
 const key=createHmac('sha256','WebAppData').update(token).digest();
 p.set('hash',createHmac('sha256',key).update(check).digest('hex'));return p.toString();
}
export async function createLocalRuntime({persist=false,outboundService}={}){
 await mkdir('outputs',{recursive:true});
 await build({entryPoints:['scripts/local-worker.ts'],outfile:'outputs/local-worker.mjs',bundle:true,format:'esm',platform:'neutral',target:'es2022',external:['cloudflare:workers'],logLevel:'warning'});
 return new Miniflare({modules:true,scriptPath:'outputs/local-worker.mjs',compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],d1Databases:{DB:'local-laundry-v3'},...(persist?{d1Persist:'.wrangler/local-laundry'}:{}),bindings:{TELEGRAM_BOT_TOKEN:LOCAL_TOKEN,NOTIFICATIONS_MODE:'dry-run',WEBHOOK_SECRET:'local-only-notifications'},outboundService:outboundService||(()=>new Response('External network disabled in local mode',{status:503}))});
}
export async function migrate(db){
 await db.prepare('CREATE TABLE IF NOT EXISTS local_migrations(name TEXT PRIMARY KEY,applied_at TEXT NOT NULL)').run();
 for(const name of (await readdir('drizzle')).filter(f=>/^\d{4}.*\.sql$/.test(f)).sort()){
  if(await db.prepare('SELECT 1 FROM local_migrations WHERE name=?').bind(name).first())continue;
  const sql=await readFile('drizzle/'+name,'utf8');
  const statements=sql.split('--> statement-breakpoint').filter(s=>s.trim()).map(s=>db.prepare(s.trim()));
  await db.batch([...statements,db.prepare('INSERT INTO local_migrations VALUES(?,?)').bind(name,new Date().toISOString())]);
  console.log('Local migration:',name);
 }
}
