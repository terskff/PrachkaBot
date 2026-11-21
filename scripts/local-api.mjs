import {createServer} from 'node:http';
import {createLocalRuntime,migrate,signedSession} from './local-runtime.mjs';
import {dates,defaults,moscowMinutes,schedule} from '../lib/schedule.ts';
const demo=process.argv.includes('--cooldown-demo');
const demoId=990012;
const mf=await createLocalRuntime({persist:!demo});
const db=await mf.getD1Database('DB');await migrate(db);
await db.batch([db.prepare('INSERT OR IGNORE INTO administrators(user_id,founder) VALUES(?,1)').bind('990001'),db.prepare('INSERT OR IGNORE INTO residents(user_id,name,username,updated_at) VALUES(?,?,?,?)').bind('990001','Локальный администратор','local_admin',new Date().toISOString())]);
if(demo){
 const now=new Date();
 const {today,tomorrow}=dates(now);
 const date=moscowMinutes(now)<480?today:tomorrow;
 const slot=schedule(date,defaults).slots[0];
 const bookedAt=new Date(now.getTime()-(4*86400+7*3600+26*60+18)*1000);
 await db.batch([
  db.prepare('INSERT INTO settings VALUES(1,?,1)').bind(JSON.stringify(defaults)),
  db.prepare("INSERT INTO bookings(id,group_id,machine_id,date,start,end,user_id,name,surname,dorm,room,created_at) VALUES('cooldown-demo','cooldown-demo',1,?,?,?,?,'Тестовый жилец','Иванов','14','502',?)").bind(date,slot.start,slot.end,String(demoId),bookedAt.toISOString()),
  db.prepare("UPDATE bookings SET date=? WHERE id='cooldown-demo'").bind(dates(bookedAt).today),
 ]);
}
const server=createServer(async(req,res)=>{
 try{
  const origin=req.headers.origin;
  if(origin&&!['http://127.0.0.1:5175','http://localhost:5175','http://127.0.0.1:8788'].includes(origin)){res.writeHead(403);res.end('Forbidden origin');return;}
  if(req.headers['sec-fetch-site']==='cross-site'){res.writeHead(403);res.end('Forbidden');return;}
  if(!['127.0.0.1:8788','localhost:8788','127.0.0.1:5175','localhost:5175'].includes(req.headers.host)){res.writeHead(403);res.end('Forbidden host');return;}
  const url=new URL(req.url,'http://127.0.0.1:8788');
  if(url.pathname==='/api/local-session'&&req.method==='GET'){
   const showDemo=url.searchParams.get('demo')==='cooldown';
   if(showDemo&&!demo){res.writeHead(404);res.end();return;}
   const role=url.searchParams.get('role')==='admin'?'admin':'resident';
   const id=role==='admin'?990001:showDemo?demoId:990002;
   res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({role,initData:signedSession(id,role==='admin'?'local_admin':'local_resident')}));return;
  }
  let size=0;const chunks=[];
  for await(const chunk of req){size+=chunk.length;if(size>20000){res.writeHead(413);res.end();return;}chunks.push(chunk);}
  const result=await mf.dispatchFetch(url.href,{method:req.method,headers:req.headers,body:chunks.length?Buffer.concat(chunks):undefined});
  res.writeHead(result.status,Object.fromEntries(result.headers));res.end(Buffer.from(await result.arrayBuffer()));
 }catch{res.writeHead(503,{'Content-Type':'application/json'});res.end(JSON.stringify({error:'Локальный API временно недоступен.'}));}
});
server.listen(8788,'127.0.0.1',()=>console.log(`Local API: http://127.0.0.1:8788 (${demo?'temporary demo DB':'persistent isolated DB'}; Telegram disabled)`));
async function stop(){server.close();await mf.dispose();process.exit(0);}
process.on('SIGINT',stop);process.on('SIGTERM',stop);
