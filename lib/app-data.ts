import {validConfig, validDate, type Config} from './schedule.ts';

export type Booking = {id:string;date:string;start:number;end:number;name?:string;surname:string;dorm:string;room:string};
export type Occupied = Pick<Booking,'date'|'start'|'end'> & Partial<Pick<Booking,'surname'|'dorm'|'room'>>;
type Day = {date:string;slots:{start:number;end:number}[];blocks:{start:number;end:number;label:string}[]};
export type Data = {today:string;tomorrow:string;nowMinutes:number;config:Config;revision:number;days:Day[];user:{id:string;name:string}|null;admin:boolean;owner?:boolean;admins?:{id:string;since:string}[];adminDay?:Day & {bookings:Booking[]};mine:Booking[];occupied:Occupied[];bookings?:Booking[]};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';
const date = validDate;
const interval = (v: unknown) => object(v) && Number.isInteger(v.start) && Number.isInteger(v.end) && (v.start as number) >= 0 && (v.end as number) <= 1440 && (v.start as number) < (v.end as number);
const occupied = (v: unknown) => object(v) && date(v.date) && interval(v) && ['surname','dorm','room'].every(k => v[k] === undefined || typeof v[k] === 'string');
const booking = (v: unknown) => object(v) && occupied(v) && typeof v.id === 'string' && ['surname','dorm','room'].every(k => typeof v[k] === 'string') && (v.name === undefined || typeof v.name === 'string');
const day = (v: unknown) => object(v) && date(v.date) && Array.isArray(v.slots) && v.slots.length <= 144 && v.slots.every(interval) && Array.isArray(v.blocks) && v.blocks.length <= 10 && v.blocks.every(b => interval(b) && object(b) && typeof b.label === 'string');

export function isData(value: unknown): value is Data {
  if (!object(value)) return false;
  const d = value;
  return date(d.today) && date(d.tomorrow) && Number.isInteger(d.nowMinutes) && (d.nowMinutes as number) >= 0 && (d.nowMinutes as number) < 1440 &&
    validConfig(d.config) && Number.isSafeInteger(d.revision) && (d.revision as number) > 0 && typeof d.admin === 'boolean' &&
    (d.user === null || (object(d.user) && typeof d.user.id === 'string' && typeof d.user.name === 'string')) &&
    Array.isArray(d.days) && d.days.length === 2 && d.days.every((day, i) => object(day) && day.date === (i === 0 ? d.today : d.tomorrow) &&
      Array.isArray(day.slots) && day.slots.length <= 144 && day.slots.every(interval) &&
      Array.isArray(day.blocks) && day.blocks.length <= 10 && day.blocks.every(b => interval(b) && object(b) && typeof b.label === 'string')) &&
    Array.isArray(d.mine) && d.mine.every(booking) && Array.isArray(d.occupied) && d.occupied.every(occupied) &&
    (d.bookings === undefined || (Array.isArray(d.bookings) && d.bookings.every(booking))) &&
    (d.owner === undefined || (typeof d.owner === 'boolean' && (!d.owner || d.admin))) &&
    (d.admins === undefined || (d.owner === true && Array.isArray(d.admins) && d.admins.every(a => object(a) && typeof a.id === 'string' && typeof a.since === 'string'))) &&
    (d.adminDay === undefined || (d.admin === true && day(d.adminDay) && object(d.adminDay) && Array.isArray(d.adminDay.bookings) && d.adminDay.bookings.every(b => booking(b) && object(b) && b.date === (d.adminDay as {date:string}).date)));
}
