type Options={TELEGRAM_BOT_TOKEN?:string;NOTIFICATIONS_MODE?:string};
type Pending={id:string;user_id:string;text:string;attempts:number};
// Default is a preview. Sending requires an explicit runtime setting.
export async function dispatchNotifications(db:D1Database,options:Options,send:typeof fetch=fetch){
 if(options.NOTIFICATIONS_MODE!=='telegram'){
  const rows=(await db.prepare("SELECT id,user_id,text,status FROM notification_outbox WHERE status IN ('pending','failed','sending') ORDER BY created_at LIMIT 20").all()).results;
  return {mode:'dry-run',sent:0,preview:rows};
 }
 if(!options.TELEGRAM_BOT_TOKEN)throw new Error('Notification token is missing.');
 const claim=crypto.randomUUID(),now=Date.now();
 const locked=await db.prepare('UPDATE notification_dispatch SET lease_until=?,claim_id=? WHERE id=1 AND lease_until<=?').bind(now+60000,claim,now).run();
 if(!locked.meta.changes)return {mode:'telegram',sent:0,busy:true};
 let sent=0;
 try{
  const rows=(await db.prepare("SELECT id,user_id,text,attempts FROM notification_outbox WHERE ((status IN ('pending','failed') AND available_at<=?) OR (status='sending' AND lease_until<=?)) AND attempts<8 ORDER BY created_at LIMIT 20").bind(now,now).all<Pending>()).results;
  for(const row of rows){
   const renewed=await db.prepare('UPDATE notification_dispatch SET lease_until=? WHERE id=1 AND claim_id=?').bind(Date.now()+60000,claim).run();
   if(!renewed.meta.changes)break;
   const acquired=await db.prepare("UPDATE notification_outbox SET status='sending',claim_id=?,lease_until=?,attempts=attempts+1 WHERE id=? AND ((status IN ('pending','failed') AND available_at<=?) OR (status='sending' AND lease_until<=?))").bind(claim,Date.now()+30000,row.id,Date.now(),Date.now()).run();
   if(!acquired.meta.changes)continue;
   let code='network',retry=0;
   try{
    const result=await send(`https://api.telegram.org/bot${options.TELEGRAM_BOT_TOKEN}/sendMessage`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:row.user_id,text:row.text}),signal:AbortSignal.timeout(10000)});
    const data=await result.json() as {ok?:boolean;error_code?:number;parameters?:{retry_after?:number}};
    if(result.ok&&data.ok){await db.prepare("UPDATE notification_outbox SET status='sent',sent_at=?,last_error='',lease_until=0 WHERE id=? AND claim_id=?").bind(new Date().toISOString(),row.id,claim).run();sent++;}
    else{code=String(data.error_code||result.status);retry=Math.min(86400,Math.max(1,Number(data.parameters?.retry_after)||0))*1000;}
   }catch{/* No token or Telegram error text is stored in logs. */}
   if(code==='403'){
    await db.batch([db.prepare("UPDATE notification_outbox SET status='blocked',last_error='403',lease_until=0 WHERE id=? AND claim_id=?").bind(row.id,claim),db.prepare('UPDATE residents SET subscribed=0 WHERE user_id=?').bind(row.user_id)]);
   }else if(!(await db.prepare("SELECT 1 FROM notification_outbox WHERE id=? AND status='sent'").bind(row.id).first())){
    await db.prepare("UPDATE notification_outbox SET status='failed',last_error=?,available_at=?,lease_until=0 WHERE id=? AND claim_id=?").bind(code,Date.now()+Math.max(retry,Math.min(3600000,2000*2**row.attempts)),row.id,claim).run();
    if(code==='429')break;
   }
   await new Promise(resolve=>setTimeout(resolve,55));
  }
  return {mode:'telegram',sent};
 }finally{await db.prepare('UPDATE notification_dispatch SET lease_until=0 WHERE id=1 AND claim_id=?').bind(claim).run();}
}
