import {useEffect,useState} from 'react';
import type {LaundryData} from '../lib/laundry-types';
import {clock,dateLabel} from './data';
import {bookingOpen} from '../lib/schedule';
import {ProfileFields,type Profile} from './LaundryForms';
export type ReadDay=(date:string,signal:AbortSignal)=>Promise<LaundryData>;
export default function AdminReservations({data,busy,mutate,readDay}:{data:LaundryData;busy:boolean;mutate:(body:unknown,message?:string)=>Promise<boolean>;readDay:ReadDay}){
 const [date,setDate]=useState(data.today),[machineId,setMachineId]=useState(data.machines.find(m=>m.kind==='washer'&&m.status==='working')?.id||1),[start,setStart]=useState(''),[snapshot,setSnapshot]=useState<LaundryData|null>(null),[refresh,setRefresh]=useState(0),[error,setError]=useState(''),[loading,setLoading]=useState(false),[cancel,setCancel]=useState('');
 const [profile,setProfile]=useState<Profile>({surname:'',dorm:'',room:''});
 useEffect(()=>{
  const controller=new AbortController();
  const initial=setTimeout(()=>{setLoading(true);setError('');void readDay(date,controller.signal).then(value=>{if(!controller.signal.aborted)setSnapshot(value);}).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});},0);
  return()=>{clearTimeout(initial);controller.abort();};
 },[date,refresh,readDay,data.revision]);
 const day=snapshot?.adminDay?.date===date?snapshot.adminDay:null;
 const selected=start?day?.slots.find(s=>s.start===Number(start)):undefined;
 const available=(s:{start:number;end:number})=>!(date===data.today&&s.start<=data.nowMinutes)&&!day?.bookings.some(b=>b.machine_id===machineId&&b.start<s.end&&b.end>s.start);
 const machine=data.machines.find(m=>m.id===machineId);
 const opening=new Date(date+'T12:00:00Z');opening.setUTCDate(opening.getUTCDate()-1);
 const blockedReason=loading?'Загружаем выбранный день…':error?'Не удалось загрузить день. Нажмите «Обновить выбранный день».':!day?'Выберите корректную дату и дождитесь расписания.':machine?.status!=='working'?'Машинка отключена. Выберите работающую машинку.':!selected?'Выберите время записи.':!available(selected)?'Выбранное время уже началось или занято. Выберите другое.':'';
 return <section className="admin-section"><h2>Записи и ручная запись</h2>{!bookingOpen(date)&&<p className="admin-visibility-note">Предварительные записи видны только администраторам. Жильцы увидят их {Number.isFinite(opening.getTime())?dateLabel(opening.toISOString().slice(0,10)):'в предыдущий день'} в 08:00 МСК, когда откроется запись на этот день.</p>}<form className="form-card" onSubmit={async e=>{e.preventDefault();if(await mutate({action:'adminBook',machineId,date,start:Number(start),revision:snapshot?.revision,...profile},'Жилец записан.')){setStart('');setRefresh(n=>n+1);}}}>
 <label>Дата записи<input type="date" required min={data.today} max="9999-12-31" value={date} onChange={e=>{setDate(e.target.value);setStart('');setCancel('');}}/></label>
 <label>Машинка для ручной записи<select value={machineId} onChange={e=>{setMachineId(Number(e.target.value));setStart('');}}>{data.machines.filter(m=>m.kind==='washer').map(m=><option value={m.id} key={m.id}>Машинка №{m.id}{m.status==='broken'?' · СЛОМАНА':''}</option>)}</select></label>
 {loading&&<p role="status">Загружаем выбранный день…</p>}{error&&<p role="alert">{error}</p>}<button type="button" disabled={loading} onClick={()=>setRefresh(n=>n+1)}>Обновить выбранный день</button>
 <label>Время ручной записи<select required value={start} onChange={e=>setStart(e.target.value)}><option value="">Выберите время</option>{day?.slots.map(s=><option key={s.start} value={s.start} disabled={!available(s)}>{clock(s.start)}–{clock(s.end)}{available(s)?'':' · Недоступно'}</option>)}</select></label>
 <ProfileFields profile={profile} setProfile={setProfile}/>{blockedReason&&<p id="manual-booking-reason">{blockedReason}</p>}<button className="primary-button" aria-describedby={blockedReason?'manual-booking-reason':undefined} disabled={busy||!!blockedReason}>Записать жильца</button></form>
 {day?.bookings.map(b=><div className="record-card" key={b.id}><p><strong>{[4,6,8].includes(b.machine_id)?'Сушка':'Машинка'} №{b.machine_id} · {clock(b.start)}–{clock(b.end)}</strong><span>{b.surname||b.name} · общежитие {b.dorm}, комната {b.room}</span></p>{(b.date>data.today||b.start>data.nowMinutes)&&(cancel===b.group_id?<div className="inline-actions"><button disabled={busy} onClick={async()=>{if(await mutate({action:'cancel',id:b.group_id},'Запись отменена.')){setCancel('');setRefresh(n=>n+1);}}}>Подтвердить отмену</button><button onClick={()=>setCancel('')}>Оставить запись</button></div>:<button disabled={busy} onClick={()=>setCancel(b.group_id)}>Отменить запись {b.surname||b.name}</button>)}</div>)}
 </section>;
}
