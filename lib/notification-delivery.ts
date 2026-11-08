// Python/curl sends Telegram messages outside workerd; D1 owns leases and retries.
export async function claimNotification(db:D1Database){
 const now=Date.now(),claim=crypto.randomUUID();
 const row=await db.prepare("UPDATE notification_outbox SET status='sending',claim_id=?,lease_until=?,attempts=attempts+1 WHERE id=(SELECT id FROM notification_outbox WHERE attempts<8 AND available_at<=? AND (status IN ('pending','failed') OR (status='sending' AND lease_until<=?)) AND NOT EXISTS(SELECT 1 FROM notification_dispatch WHERE lease_until>?) ORDER BY created_at,id LIMIT 1) RETURNING id,user_id,text,claim_id").bind(claim,now+90000,now,now,now).first();
 return row;
}
export async function completeNotification(db:D1Database,body:Record<string,unknown>){
 if(typeof body.id!=='string'||typeof body.claim_id!=='string'||typeof body.ok!=='boolean')throw Error('invalid_delivery');
 const now=Date.now(),code=body.ok?'':String(body.code||'network');
 if(!/^(?:|network|[1-5][0-9]{2})$/.test(code))throw Error('invalid_delivery');
 const row=await db.prepare("SELECT user_id,attempts FROM notification_outbox WHERE id=? AND claim_id=? AND status='sending'").bind(body.id,body.claim_id).first<{user_id:string;attempts:number}>();
 if(!row)return false;
 const retry=code==='429'?Math.max(1000,Math.min(86400000,(Number(body.retry_after)||60)*1000)):Math.min(3600000,2000*2**row.attempts);
 const state=body.ok?'sent':code==='403'||code==='400'?'blocked':'failed';
 const statements=[db.prepare("UPDATE notification_outbox SET status=?,last_error=?,available_at=?,lease_until=0,sent_at=? WHERE id=? AND claim_id=? AND status='sending'").bind(state,code,now+retry,body.ok?new Date(now).toISOString():null,body.id,body.claim_id)];
 if(code==='403')statements.push(db.prepare('UPDATE residents SET subscribed=0 WHERE user_id=? AND EXISTS(SELECT 1 FROM notification_outbox WHERE id=? AND claim_id=?)').bind(row.user_id,body.id,body.claim_id));
 if(code==='429')statements.push(db.prepare('UPDATE notification_dispatch SET lease_until=MAX(lease_until,?) WHERE id=1').bind(now+retry));
 await db.batch(statements);return true;
}
