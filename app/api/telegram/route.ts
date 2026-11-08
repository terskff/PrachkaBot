import {database, runtime} from '@/lib/server';
import {registerResident} from '@/lib/laundry-api';

function allowed(req: Request) {
  const env = runtime();
  return !!env.WEBHOOK_SECRET && req.headers.get('x-telegram-bot-api-secret-token') === env.WEBHOOK_SECRET;
}

// Safe version handshake: a new sender never POSTs to the old sending handler.
export async function GET(req: Request) {
  if (!allowed(req)) return new Response('Forbidden', {status: 403});
  return Response.json({ok: true, protocol: 'queue-v1'}, {headers: {'Cache-Control': 'no-store'}});
}

// Registration only. The durable Python sender owns every outgoing Bot API call.
export async function POST(req: Request) {
  if (!allowed(req)) return new Response('Forbidden', {status: 403});
  if (req.headers.get('x-laundry-telegram-protocol') !== 'queue-v1')
    return Response.json({ok: false}, {status: 409});
  try {
    const body = await req.text();
    if (body.length > 16000) return Response.json({ok: false}, {status: 413});
    const update = JSON.parse(body);
    const message = update?.message;
    if (message?.chat?.type !== 'private' || !Number.isSafeInteger(message?.chat?.id) || message.chat.id <= 0 ||
        !Number.isSafeInteger(message?.from?.id) || message.from.id <= 0 || message.from.is_bot !== false ||
        typeof message.text !== 'string' || !/^\/start(?:\s|$|@)/.test(message.text))
      return Response.json({ok: false}, {status: 400});
    const db=database(),id=String(message.from.id);
    const name=[message.from.first_name,message.from.last_name].filter(v=>typeof v==='string').join(' ').slice(0,100);
    const username=typeof message.from.username==='string'&&/^[A-Za-z0-9_]{1,32}$/.test(message.from.username)?message.from.username:'';
    await db.batch([registerResident(db,{id,name,username}),db.prepare('UPDATE residents SET subscribed=1 WHERE user_id=?').bind(id)]);
    return Response.json({ok: true, registered: true});
  } catch (error) {
    if (error instanceof SyntaxError) return Response.json({ok: false}, {status: 400});
    console.error('telegram_registration_failed');
    return Response.json({ok: false}, {status: 503});
  }
}
