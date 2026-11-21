import {validConfig,validDate} from './schedule';
import type {LaundryData} from './laundry-types';
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object';
const interval=(v:unknown)=>object(v)&&Number.isInteger(v.start)&&Number.isInteger(v.end)&&Number(v.start)>=0&&Number(v.end)<=1440&&Number(v.start)<Number(v.end);
const machineIds=[1,2,3,5,7,4,6,8];
export function isLaundryData(v:unknown):v is LaundryData{
 if(!object(v))return false;
 return validDate(v.today)&&validDate(v.tomorrow)&&Number.isInteger(v.nowMinutes)&&Number(v.nowMinutes)>=0&&Number(v.nowMinutes)<1440&&validConfig(v.config)&&Number.isSafeInteger(v.revision)&&typeof v.tomorrowOpen==='boolean'&&typeof v.admin==='boolean'&&typeof v.founder==='boolean'&&
 (v.user===null||(object(v.user)&&typeof v.user.id==='string'&&typeof v.user.name==='string'&&typeof v.user.username==='string'))&&
 Number.isSafeInteger(v.serverNow)&&Number(v.serverNow)>0&&
 (v.bookingAvailableAt===null||(typeof v.bookingAvailableAt==='string'&&Number.isFinite(Date.parse(v.bookingAvailableAt))))&&
 Array.isArray(v.machines)&&v.machines.length===8&&machineIds.every(id=>v.machines instanceof Array&&v.machines.some(m=>object(m)&&m.id===id&&m.kind===(id===4||id===6||id===8?'dryer':'washer')&&['working','broken'].includes(String(m.status))))&&
 Array.isArray(v.days)&&v.days.length===2&&v.days.every((d,i)=>object(d)&&d.date===(i===0?v.today:v.tomorrow)&&Array.isArray(d.slots)&&d.slots.length<=144&&d.slots.every(interval)&&Array.isArray(d.blocks)&&d.blocks.every(b=>interval(b)&&object(b)&&typeof b.label==='string'))&&
 Array.isArray(v.mine)&&v.mine.every(b=>interval(b)&&object(b)&&validDate(b.date)&&typeof b.id==='string'&&typeof b.group_id==='string'&&machineIds.includes(Number(b.machine_id))&&['active','cancelled','frozen'].includes(String(b.status)))&&
 Array.isArray(v.occupied)&&v.occupied.every(b=>interval(b)&&object(b)&&validDate(b.date)&&machineIds.includes(Number(b.machine_id))&&typeof b.surname==='string')&&
 Array.isArray(v.adminContacts)&&v.adminContacts.length<=20&&v.adminContacts.every(n=>typeof n==='string'&&/^[a-z0-9_]{1,32}$/.test(n));
}
