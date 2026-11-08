import {env} from 'cloudflare:workers';
export function database(){if(!env.DB)throw new Error('Хранилище временно недоступно.');return env.DB;}
export function runtime(){return env as unknown as {TELEGRAM_BOT_TOKEN?:string;APP_URL?:string;WEBHOOK_SECRET?:string;NOTIFICATIONS_MODE?:string};}
