import type {Config} from './schedule';
export type Machine = {id:number;kind:'washer'|'dryer';status:'working'|'broken';revision:number};
export type Resident = {id:string;name:string;username:string};
export type Booking = {id:string;group_id:string;machine_id:number;date:string;start:number;end:number;user_id:string;name:string;username:string;surname:string;dorm:string;room:string;status:'active'|'frozen'|'cancelled';event_id:string|null;booked_by:string;quota_exempt:number;created_at:string};
export type Complaint = {id:string;user_id:string;name:string;username:string;surname:string;dorm:string;room:string;kind:'general'|'broken'|'working';machine_id:number|null;text:string;status:'open'|'resolved';created_at:string};
export type Outbox = {id:string;event_key:string;user_id:string;text:string;status:string;attempts:number;last_error:string};
export type ManagedResident={user_id:string;name:string;username:string;surname:string;dorm:string;room:string;banned:number;ban_reason:string;ban_updated_at:string;ban_actor:string;ban_revision:number;administrator:number};
export type ResidentPage={items:ManagedResident[];total:number;page:number;pageSize:number};
export type ResidentQuery={q:string;filter:'all'|'banned';page:number};
export type LaundryData = {
 today:string;tomorrow:string;nowMinutes:number;tomorrowOpen:boolean;bookingAvailableAt:string|null;serverNow:number;config:Config;revision:number;
 days:{date:string;slots:{start:number;end:number}[];blocks:{start:number;end:number;label:string}[]}[];
 machines:Machine[];user:Resident|null;admin:boolean;founder:boolean;banned?:boolean;residentPage?:ResidentPage;adminProfile:{displayName:string}|null;
 profile:{surname:string;dorm:string;room:string}|null;mine:Booking[];adminContacts:string[];
 occupied:{machine_id:number;date:string;start:number;end:number;surname:string}[];
 adminDay?:{date:string;slots:{start:number;end:number}[];blocks:{start:number;end:number;label:string}[];bookings:Booking[]};bookings?:Booking[];complaints?:Complaint[];events?:{id:string;machine_id:number;status:string;reason:string;created_at:string;frozen_count:number}[];
 administrators?:{user_id:string;active:number;founder:number;display_name:string}[];notifications?:Outbox[];
};
