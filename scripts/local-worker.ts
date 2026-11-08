import {laundryGET,laundryPOST} from '../lib/laundry-api';
import {dispatchNotifications} from '../lib/notifications';
import {POST as diagnostics} from '../app/api/diagnostics/route';
type Env={DB:D1Database;TELEGRAM_BOT_TOKEN:string;NOTIFICATIONS_MODE:string;WEBHOOK_SECRET:string};
const worker={async fetch(req:Request,env:Env){
 const path=new URL(req.url).pathname;
 if(path==='/api/app')return req.method==='GET'?laundryGET(req,env.DB,env):req.method==='POST'?laundryPOST(req,env.DB,env):new Response('Method not allowed',{status:405});
 if(path==='/api/diagnostics'&&req.method==='POST')return diagnostics(req);
 if(path==='/api/notifications'&&req.method==='POST'){
  if(req.headers.get('x-telegram-bot-api-secret-token')!==env.WEBHOOK_SECRET)return new Response('Forbidden',{status:403});
  return Response.json(await dispatchNotifications(env.DB,env));
 }
 return new Response('Not found',{status:404});
}};

export default worker;
