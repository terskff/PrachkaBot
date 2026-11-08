import {database,runtime} from '@/lib/server';
import {dispatchNotifications} from '@/lib/notifications';
export async function POST(req:Request){
 const e=runtime();
 if(!e.WEBHOOK_SECRET||req.headers.get('x-telegram-bot-api-secret-token')!==e.WEBHOOK_SECRET)return new Response('Forbidden',{status:403});
 return Response.json(await dispatchNotifications(database(),e));
}
