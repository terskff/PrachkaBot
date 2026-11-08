'use client';
import {useEffect,useState} from 'react';
import {Check,Sparkles,X} from 'lucide-react';
import {clock,validDate} from '@/lib/schedule';
import {isData,type Data,type Booking} from '@/lib/app-data';
import {loadSchedule} from '@/lib/app-loading';
import {createLoadDiagnostics} from '@/lib/load-diagnostics';

type Props={data:Data;busy:boolean;mutate:(body:unknown)=>Promise<boolean>;notice:(text:string)=>void};
const label=(date:string)=>new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',weekday:'long',timeZone:'Europe/Moscow'}).format(new Date(date+'T12:00:00Z'));

export function AdminBooking({data,busy,mutate,notice,onCancel}:Props & {onCancel:(booking:Booking)=>void}){
 const [date,setDate]=useState(data.today),[snapshot,setSnapshot]=useState<Data|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[refresh,setRefresh]=useState(0);
 const [selected,setSelected]=useState<number|null>(null),[surname,setSurname]=useState(''),[dorm,setDorm]=useState(''),[room,setRoom]=useState('');
 useEffect(()=>{
  const controller=new AbortController();let pending=false,failed=false;
  const load=async()=>{
   if(pending||controller.signal.aborted)return;
   pending=true;setLoading(true);setError('');
   try{
    if(!validDate(date)||date<data.today){setSnapshot(null);setError('Выберите сегодняшнюю или будущую дату.');failed=true;return;}
    const result=await loadSchedule<Data>({path:'/api/app?date='+encodeURIComponent(date),signal:controller.signal,diagnostics:createLoadDiagnostics(),validate:(v):v is Data=>isData(v)&&v.adminDay?.date===date});
    if(!controller.signal.aborted){setSnapshot(result);failed=false;}
   }catch(e){if(!controller.signal.aborted){setError(e instanceof Error?e.message:'Не удалось загрузить выбранный день.');failed=true;}}
   finally{pending=false;if(!controller.signal.aborted)setLoading(false);}
  };
  void load();
  const interval=setInterval(()=>{if(!failed)void load();},20000);
  const resume=()=>void load();window.addEventListener('focus',resume);window.addEventListener('online',resume);
  return()=>{controller.abort();clearInterval(interval);window.removeEventListener('focus',resume);window.removeEventListener('online',resume);};
 },[date,refresh,data]);
 const current=snapshot?.adminDay?.date===date?snapshot:null,day=current?.adminDay;
 const slot=day?.slots.find(s=>s.start===selected);
 const taken=slot&&day?.bookings.some(b=>b.start<slot.end&&b.end>slot.start);
 const past=slot&&date===current?.today&&slot.start<=current.nowMinutes;
 return <section className="admin-reservation">
  <p className="intro">Выберите дату и свободное время, затем укажите данные жильца.</p>
  <label>Дата записи<input type="date" required min={data.today} max="9999-12-31" value={date} disabled={busy} onChange={e=>{setDate(e.target.value);setSelected(null);notice('');}}/></label>
  {loading&&<p className="muted" role="status">Обновляем выбранный день…</p>}
  {error&&<div className="alert error" role="alert"><span>{error}</span><button disabled={loading||busy} onClick={()=>setRefresh(n=>n+1)}>Обновить день</button></div>}
  {day&&<>
   <div className="section-title"><h3>{label(day.date)}</h3></div>
   {current.config.paused&&<p className="alert">Запись приостановлена в настройках прачечной.</p>}
   {day.blocks.map((b,i)=><div className="cleaning" key={i}><Sparkles size={20}/><div><strong>{b.label}</strong><span>{clock(b.start)}–{clock(b.end)} · машинка недоступна</span></div></div>)}
   <div className="slots">{day.slots.map(s=>{
    const booking=day.bookings.find(b=>b.start<s.end&&b.end>s.start),past=day.date===current.today&&s.start<=current.nowMinutes,active=selected===s.start;
    return <button key={s.start} className={`slot ${active?'selected':''} ${booking?'taken':''} ${past&&!booking?'past':''}`} disabled={busy||loading||!!error||!!booking||past||current.config.paused} aria-pressed={active} aria-label={`${clock(s.start)}–${clock(s.end)}, ${booking?'занято':past?'время прошло':'свободно'}`} onClick={()=>{setSelected(s.start);notice('');}}><strong>{clock(s.start)}</strong><span>{booking?'Занято':past?'Время прошло':`до ${clock(s.end)}`}</span>{active&&<Check size={16}/>}</button>;
   })}</div>
   {!day.slots.length&&<p className="muted">В этот день слотов нет.</p>}
   {slot&&!taken&&!past&&<form className="booking-form" onSubmit={async e=>{
    e.preventDefault();
    if(await mutate({action:'adminBook',date:day.date,start:slot.start,surname,dorm,room,revision:current.revision})){
     setSelected(null);setSurname('');setDorm('');setRoom('');notice(`Пользователь записан: ${label(day.date)}, ${clock(slot.start)}.`);
    }
    setRefresh(n=>n+1);
   }}>
    <h3>{clock(slot.start)}–{clock(slot.end)}</h3><p>{label(day.date)}</p>
    <label>Фамилия<input required placeholder="Например, Иванов" value={surname} maxLength={60} onChange={e=>setSurname(e.target.value)} autoComplete="off"/></label>
    <label>Общежитие<input required placeholder="Например, общежитие № 14" value={dorm} maxLength={80} onChange={e=>setDorm(e.target.value)} autoComplete="off"/></label>
    <label>Номер комнаты<input required placeholder="Например, 502" value={room} maxLength={12} onChange={e=>setRoom(e.target.value)} autoComplete="off"/></label>
    <button className="primary" disabled={busy||loading||!!error||current.config.paused||!surname.trim()||!dorm.trim()||!room.trim()}>{busy?'Записываем…':'Записать пользователя'}</button>
   </form>}
   <div className="section-title"><h3>Записи на выбранную дату</h3><span>{day.bookings.length}</span></div>
   <div className="admin-bookings">{day.bookings.map(b=><div key={b.id}><div><strong>{clock(b.start)} · {b.surname||b.name}</strong><p>Общежитие {b.dorm||'не указано'} · комната {b.room}</p></div><button className="danger" disabled={busy||(day.date===current.today&&b.start<=current.nowMinutes)} aria-label={`Отменить запись ${b.surname||b.name}`} onClick={()=>onCancel(b)}><X size={18}/></button></div>)}{!day.bookings.length&&<p className="muted">Записей пока нет.</p>}</div>
  </>}
 </section>;
}

export function AdminRoles({data,busy,mutate,notice}:Props){
 const [id,setId]=useState(''),[removing,setRemoving]=useState<string|null>(null);
 return <section className="admin-roles">
  <p className="intro">Главный администратор: {data.user?.id}. Назначенный администратор получит раздел «Управление» после открытия или обновления приложения.</p>
  <form className="booking-form" onSubmit={async e=>{e.preventDefault();if(await mutate({action:'grantAdmin',adminId:id})){setId('');notice('Права администратора выданы.');}}}>
   <label>Telegram ID пользователя<input required inputMode="numeric" pattern="[1-9][0-9]{0,15}" maxLength={16} placeholder="Например, 123456789" value={id} onChange={e=>setId(e.target.value.trim())} autoComplete="off"/></label>
   <button className="primary" disabled={busy||!id}>{busy?'Сохраняем…':'Назначить администратором'}</button>
  </form>
  <div className="section-title"><h3>Назначенные администраторы</h3><span>{data.admins?.length||0}</span></div>
  <div className="admin-bookings">{data.admins?.map(a=><div key={a.id}><strong>{a.id}</strong><button className="danger" disabled={busy} aria-label={`Снять права ${a.id}`} onClick={()=>setRemoving(a.id)}>Снять права</button></div>)}{!data.admins?.length&&<p className="muted">Других администраторов пока нет.</p>}</div>
  {removing&&<div className="role-confirm"><p>Снять права администратора у {removing}?</p><button className="danger" disabled={busy} onClick={async()=>{if(await mutate({action:'revokeAdmin',adminId:removing})){setRemoving(null);notice('Права администратора сняты.');}}}>Да, снять права</button><button className="text-button" disabled={busy} onClick={()=>setRemoving(null)}>Оставить права</button></div>}
 </section>;
}
