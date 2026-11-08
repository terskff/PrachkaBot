import {database,runtime} from '@/lib/server';
import {claimNotification} from '@/lib/notification-delivery';
export async function POST(req:Request){
 const env=runtime();if(!env.WEBHOOK_SECRET||req.headers.get('x-telegram-bot-api-secret-token')!==env.WEBHOOK_SECRET)return new Response('Forbidden',{status:403});
 if(env.NOTIFICATIONS_MODE!=='telegram')return Response.json({ok:true,mode:'dry-run',job:null});
 return Response.json({ok:true,job:await claimNotification(database())},{headers:{'Cache-Control':'no-store'}});
}
