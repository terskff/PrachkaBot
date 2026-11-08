export type Config = {duration:number;open:string;close:string;weekendOpen:string;weekendClose:string;generalDay:number;generalStart:string;generalEnd:string;generalClose:string;paused:boolean};
// Working hours, cleaning and slot length are maintained in code only.
export const defaults:Config={duration:50,open:'08:00',close:'23:00',weekendOpen:'08:00',weekendClose:'23:00',generalDay:4,generalStart:'08:00',generalEnd:'16:00',generalClose:'22:40',paused:false};
export function dates(now=new Date()){const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);const next=new Date(today+'T12:00:00Z');next.setUTCDate(next.getUTCDate()+1);return {today,tomorrow:next.toISOString().slice(0,10)};}
export function moscowMinutes(now=new Date()){const parts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);return Number(parts.find(p=>p.type==='hour')?.value)*60+Number(parts.find(p=>p.type==='minute')?.value);}
export const BOOKING_OPEN_MINUTES=8*60;
export function validDate(value:unknown):value is string{return typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&value>='0001-01-01'&&Number.isFinite(Date.parse(value+'T12:00:00Z'))&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;}
// Today's remaining slots stay available; a new tomorrow opens at 08:00 Moscow.
export function bookingOpen(date:string,now=new Date()){const d=dates(now);return date===d.today||(date===d.tomorrow&&moscowMinutes(now)>=BOOKING_OPEN_MINUTES);}
// Booking dates are already Moscow dates. Weeks run Monday through Sunday.
export function bookingWeek(date:string){const monday=new Date(date+'T12:00:00Z');monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);const start=monday.toISOString().slice(0,10);monday.setUTCDate(monday.getUTCDate()+7);return {start,end:monday.toISOString().slice(0,10)};}
export function minutes(t:string){return Number(t.slice(0,2))*60+Number(t.slice(3));}
export function clock(n:number){return `${Math.floor(n/60).toString().padStart(2,'0')}:${(n%60).toString().padStart(2,'0')}`;}
export function schedule(date:string,c:Config){
  if(!validConfig(c))throw new Error('Invalid schedule configuration');
  const day=new Date(date+'T12:00:00Z').getUTCDay();
  const weekend=day===0||day===6;
  const open=minutes(weekend?c.weekendOpen:c.open),close=minutes(day===c.generalDay?c.generalClose:weekend?c.weekendClose:c.close);
  const blocks:{start:number;end:number;label:string}[]=day===c.generalDay?[{start:minutes(c.generalStart),end:minutes(c.generalEnd),label:'Генеральная уборка'}]:[];
  // General cleaning already covers this interval on Thursdays by default.
  if(!weekend&&!blocks.some(b=>b.start<=580&&b.end>=630))blocks.push({start:580,end:630,label:'Проводится уборка'});
  blocks.sort((a,b)=>a.start-b.start);
  const slots:{start:number;end:number}[]=[];
  let t=open;
  while(t+c.duration<=close){const b=blocks.find(b=>t<b.end&&t+c.duration>b.start);if(b){t=b.end;continue;}slots.push({start:t,end:t+c.duration});t+=c.duration;}
  return {slots,blocks:blocks.filter(b=>b.end>open&&b.start<close),open,close};
}
export function validConfig(value:unknown):value is Config{if(!value||typeof value!=='object')return false;const c=value as Config;const keys=['open','close','weekendOpen','weekendClose','generalStart','generalEnd','generalClose'] as const;return Number.isInteger(c.duration)&&c.duration>=10&&c.duration<=180&&keys.every(k=>typeof c[k]==='string'&&/^([01]\d|2[0-3]):[0-5]\d$/.test(c[k]))&&c.open<c.close&&c.weekendOpen<c.weekendClose&&c.generalStart<c.generalEnd&&c.generalEnd<c.generalClose&&c.open<c.generalClose&&Number.isInteger(c.generalDay)&&c.generalDay>=0&&c.generalDay<=6&&typeof c.paused==='boolean';}
