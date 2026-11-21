import type {Booking,Machine as ApiMachine,LaundryData} from '../lib/laundry-types';
export type Service='washer'|'dryer';
export type Machine=ApiMachine;
export type Slot={start:number;end:number;state:'free'|'occupied'|'past'|'broken'|'locked';occupant?:LaundryData['occupied'][number]};
export function isCurrentBooking(booking:Booking,today:string,nowMinutes:number){
 return booking.status==='active'&&(booking.date>today||(booking.date===today&&booking.end>nowMinutes));
}
export function machineSlots(data:LaundryData|null,item:Machine,day:string):Slot[]{
 const regular=data?.days.find(d=>d.date===day)?.slots||[];
 // Keep grandfathered reservations visible without offering extra free hours.
 const imported=(data?.occupied||[]).filter(b=>b.machine_id===item.id&&b.date===day&&!regular.some(s=>s.start<b.end&&s.end>b.start)).map(b=>({start:b.start,end:b.end}));
 return [...regular,...imported].sort((a,b)=>a.start-b.start).map(slot=>{
  const occupant=data?.occupied.find(b=>b.machine_id===item.id&&b.date===day&&b.start<slot.end&&b.end>slot.start);
  return {...slot,occupant,state:item.status==='broken'?'broken':day===data?.today&&slot.start<=data.nowMinutes?'past':occupant?'occupied':day===data?.tomorrow&&!data.tomorrowOpen?'locked':'free'};
 });
}
export const serviceDetails={
 washer:{label:'Стирка',machine:'Машинка',plural:'Стиральные машины',duration:50,count:'5 машинок'},
 dryer:{label:'Сушка',machine:'Сушка',plural:'Сушильные машины',duration:50,count:'3 сушки'},
} as const;
export const dateLabel=(date:string)=>new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',timeZone:'Europe/Moscow'}).format(new Date(date+'T12:00:00Z'));
export const weekdayLabel=(date:string)=>new Intl.DateTimeFormat('ru-RU',{weekday:'long',timeZone:'Europe/Moscow'}).format(new Date(date+'T12:00:00Z'));
export {clock} from '../lib/schedule';
