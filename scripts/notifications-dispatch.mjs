// Optional dispatcher for an explicitly configured backend. Local API is dry-run.
const secret=process.env.WEBHOOK_SECRET;
if(!secret)throw new Error('Set WEBHOOK_SECRET for the notification endpoint.');
const url=process.env.LAUNDRY_NOTIFICATIONS_URL||'http://127.0.0.1:8788/api/notifications';
let stopped=false;process.on('SIGINT',()=>{stopped=true;});process.on('SIGTERM',()=>{stopped=true;});
do{
 try{
  const response=await fetch(url,{method:'POST',headers:{'x-telegram-bot-api-secret-token':secret},signal:AbortSignal.timeout(45000)});
  if(!response.ok)throw new Error('Notification endpoint HTTP '+response.status);
  const result=await response.json();console.log('Notifications:',result.mode,'sent:',result.sent||0);
 }catch{console.error('Notification dispatch failed; retry will keep stored queue.');}
 if(process.argv.includes('--once'))break;
 await new Promise(resolve=>setTimeout(resolve,3000));
}while(!stopped);
