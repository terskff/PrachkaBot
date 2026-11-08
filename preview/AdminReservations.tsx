import {useEffect,useState} from 'react';
import type {LaundryData} from '../lib/laundry-types';
import {clock,dateLabel} from './data';
import {bookingOpen} from '../lib/schedule';
import {ProfileFields,type Profile} from './LaundryForms';
export type ReadDay=(date:string,signal:AbortSignal)=>Promise<LaundryData>;
export default function AdminReservations({data,busy,mutate,readDay}:{data:LaundryData;busy:boolean;mutate:(body:unknown,message?:string)=>Promise<boolean>;readDay:ReadDay}){
 const [date,setDate]=useState(data.today),[machineId,setMachineId]=useState(data.machines.find(m=>m.kind==='washer'&&m.status==='working')?.id||1),[start,setStart]=useState(''),[snapshot,setSnapshot]=useState<LaundryData|null>(null),[refresh,setRefresh]=useState(0),[error,setError]=useState(''),[loading,setLoading]=useState(false),[cancel,setCancel]=useState('');
 const [withDryer,setWithDryer]=useState(false),[dryerId,setDryerId]=useState(data.machines.find(m=>m.kind==='dryer'&&m.status==='working')?.id||4),[dryerStart,setDryerStart]=useState('');
 const [profile,setProfile]=useState<Profile>({surname:'',dorm:'',room:''});
 useEffect(()=>{
  const controller=new AbortController();
  const initial=setTimeout(()=>{setLoading(true);setError('');void readDay(date,controller.signal).then(value=>{if(!controller.signal.aborted)setSnapshot(value);}).catch(e=>{if(!controller.signal.aborted)setError(e.message);}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});},0);
  return()=>{clearTimeout(initial);controller.abort();};
 },[date,refresh,readDay,data.revision]);
 const day=snapshot?.adminDay?.date===date?snapshot.adminDay:null;
 const selected=start?day?.slots.find(s=>s.start===Number(start)):undefined;
 const available=(id:number,s:{start:number;end:number})=>!(date===data.today&&s.start<=data.nowMinutes)&&!day?.bookings.some(b=>b.machine_id===id&&b.start<s.end&&b.end>s.start);
 const machine=data.machines.find(m=>m.id===machineId),dryer=data.machines.find(m=>m.id===dryerId);
 const dryingSlots=selected?day?.slots.filter(s=>s.start>=selected.end)||[]:[];
 const drying=dryerStart?dryingSlots.find(s=>s.start===Number(dryerStart)):undefined;
 const opening=new Date(date+'T12:00:00Z');opening.setUTCDate(opening.getUTCDate()-1);
 const blockedReason=loading?'Загружаем выбранный день…':error?'Не удалось загрузить день. Нажмите «Обновить выбранный день».':!day?'Выберите корректную дату и дождитесь расписания.':machine?.status!=='working'?'Машинка отключена. Выберите работающую машинку.':!selected?'Выберите время записи.':!available(machineId,selected)?'Выбранное время стирки уже началось или занято. Выберите другое.':withDryer?(dryer?.status!=='working'?'Выберите работающую сушку.':!dryingSlots.some(s=>available(dryerId,s))?'После этой стирки на выбранной сушке нет свободного времени. Выберите другую сушку, более раннюю стирку или запись без сушки.':!drying?'Выберите время сушки после стирки.':!available(dryerId,drying)?'Выбранное время сушки уже занято. Выберите другое.':''):'';
 const groups=[...new Set(day?.bookings.map(b=>b.group_id)||[])];
 return <section className="admin-section"><h2>Записи и ручная запись</h2>
 {!bookingOpen(date)&&<p className="admin-visibility-note">Предварительные записи видны только администраторам. Жильцы увидят их {Number.isFinite(opening.getTime())?dateLabel(opening.toISOString().slice(0,10)):'в предыдущий день'} в 08:00 МСК, когда откроется запись на этот день.</p>}
 <form className="form-card" onSubmit={async e=>{
  e.preventDefault();
  const saved=await mutate({action:'adminBook',machineId,date,start:Number(start),revision:snapshot?.revision,...profile,dryer:withDryer?{machineId:dryerId,start:Number(dryerStart)}:null},'Жилец записан.');
  if(saved){setStart('');setDryerStart('');}
  setRefresh(n=>n+1);
 }}>
 <label>Дата записи<input type="date" required min={data.today} max="9999-12-31" value={date} onChange={e=>{setDate(e.target.value);setStart('');setDryerStart('');setCancel('');}}/></label>
 <label>Машинка для ручной записи<select value={machineId} onChange={e=>{setMachineId(Number(e.target.value));setStart('');setDryerStart('');}}>{data.machines.filter(m=>m.kind==='washer').map(m=><option value={m.id} key={m.id} disabled={m.status==='broken'}>Машинка №{m.id}{m.status==='broken'?' · СЛОМАНА':''}</option>)}</select></label>
 {loading&&<p role="status">Загружаем выбранный день…</p>}{error&&<p role="alert">{error}</p>}<button type="button" disabled={loading} onClick={()=>setRefresh(n=>n+1)}>Обновить выбранный день</button>
 <label>Время ручной записи<select required value={start} onChange={e=>{setStart(e.target.value);setDryerStart('');}}><option value="">Выберите время</option>{day?.slots.map(s=><option key={s.start} value={s.start} disabled={!available(machineId,s)}>{clock(s.start)}–{clock(s.end)}{available(machineId,s)?'':' · Недоступно'}</option>)}</select></label>
 <label className="manual-dryer-toggle"><input type="checkbox" checked={withDryer} onChange={e=>{setWithDryer(e.target.checked);setDryerStart('');}}/>Добавить сушку</label>
 {withDryer&&<div className="manual-dryer-fields">
 <label>Сушка для ручной записи<select value={dryerId} onChange={e=>{setDryerId(Number(e.target.value));setDryerStart('');}}>{data.machines.filter(m=>m.kind==='dryer').map(m=><option value={m.id} key={m.id} disabled={m.status==='broken'}>Сушка №{m.id}{m.status==='broken'?' · СЛОМАНА':''}</option>)}</select></label>
 <label>Время ручной сушки<select required value={dryerStart} onChange={e=>setDryerStart(e.target.value)}><option value="">{selected?'Выберите время сушки':'Сначала выберите время стирки'}</option>{dryingSlots.map(s=><option key={s.start} value={s.start} disabled={!available(dryerId,s)}>{clock(s.start)}–{clock(s.end)}{available(dryerId,s)?'':' · Занято'}</option>)}</select></label>
 <p>Стирка и сушка сохраняются вместе. Сушка начинается после окончания стирки.</p>
 </div>}
 <ProfileFields profile={profile} setProfile={setProfile}/>{blockedReason&&<p id="manual-booking-reason">{blockedReason}</p>}<button className="primary-button" aria-describedby={blockedReason?'manual-booking-reason':undefined} disabled={busy||!!blockedReason}>Записать жильца</button></form>
 {groups.map(group=>{
  const rows=day!.bookings.filter(b=>b.group_id===group).sort((a,b)=>a.start-b.start),first=rows[0];
  const canCancel=rows.every(b=>b.date>data.today||b.start>data.nowMinutes);
  return <div className="record-card" key={group}><p><strong>{first.surname||first.name}</strong><span>общежитие {first.dorm}, комната {first.room}</span></p>{rows.map(b=><p key={b.id}><strong>{[4,6,8].includes(b.machine_id)?'Сушка':'Машинка'} №{b.machine_id}</strong><span>{clock(b.start)}–{clock(b.end)}</span></p>)}{canCancel&&(cancel===group?<div className="inline-actions"><span>{rows.length>1?'Отменить стирку и сушку?':'Отменить запись?'}</span><button disabled={busy} onClick={async()=>{if(await mutate({action:'cancel',id:group},'Запись отменена.')){setCancel('');setRefresh(n=>n+1);}}}>Подтвердить отмену</button><button onClick={()=>setCancel('')}>Оставить запись</button></div>:<button disabled={busy} onClick={()=>setCancel(group)}>Отменить запись {first.surname||first.name}</button>)}</div>;
 })}
 </section>;
}
