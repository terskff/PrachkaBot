import {database,runtime} from '@/lib/server';
import {completeNotification} from '@/lib/notification-delivery';
export async function POST(req:Request){
 const env=runtime();if(!env.WEBHOOK_SECRET||req.headers.get('x-telegram-bot-api-secret-token')!==env.WEBHOOK_SECRET)return new Response('Forbidden',{status:403});
 const text=await req.text();if(text.length>4096)return new Response('Too large',{status:413});
 try{return Response.json({ok:true,completed:await completeNotification(database(),JSON.parse(text))});}catch{return Response.json({ok:false},{status:400});}
}
