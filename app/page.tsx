'use client';
import {useEffect,useState,useCallback,useRef} from 'react';
import Link from 'next/link';
import {WashingMachine,CalendarDays,Ticket,SlidersHorizontal,ShieldCheck,Sparkles,Check,X,RefreshCw,Info,ArrowUpRight} from 'lucide-react';
import {clock,defaults,minutes,type Config} from '@/lib/schedule';
import {loadSchedule,waitForTelegram,configureTelegram,notifySuccess,SCHEDULE_ERROR} from '@/lib/app-loading';
import {createLoadDiagnostics,sendLoadReport,type LoadDiagnostics} from '@/lib/load-diagnostics';

type Booking={id:string;date:string;start:number;end:number;name?:string;surname:string;dorm:string;room:string};
type Occupied=Pick<Booking,'date'|'start'|'end'> & Partial<Pick<Booking,'surname'|'dorm'|'room'>>;
type Day={date:string;slots:{start:number;end:number}[];blocks:{start:number;end:number;label:string}[]};
type Data={today:string;tomorrow:string;nowMinutes:number;config:Config;revision:number;days:Day[];user:{id:string;name:string}|null;admin:boolean;mine:Booking[];occupied:Occupied[];bookings?:Booking[]};
function isData(value:unknown):value is Data {
  if(!value||typeof value!=='object')return false;
  const d=value as Data;
  return typeof d.today==='string'&&typeof d.tomorrow==='string'&&typeof d.nowMinutes==='number'&&
    !!d.config&&typeof d.config.duration==='number'&&typeof d.revision==='number'&&
    Array.isArray(d.days)&&d.days.every(day=>typeof day.date==='string'&&Array.isArray(day.slots)&&Array.isArray(day.blocks))&&
    Array.isArray(d.mine)&&Array.isArray(d.occupied);
}
const dateLabel=(date:string)=>new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',timeZone:'Europe/Moscow'}).format(new Date(date+'T12:00:00Z'));
const dayLabel=(date:string)=>new Intl.DateTimeFormat('ru-RU',{weekday:'long',timeZone:'Europe/Moscow'}).format(new Date(date+'T12:00:00Z'));

export default function Page(){
  const [data,setData]=useState<Data|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[tab,setTab]=useState('schedule');
  const [selected,setSelected]=useState<{date:string;start:number}|null>(null),[surname,setSurname]=useState(''),[dorm,setDorm]=useState(''),[room,setRoom]=useState('');
  const [busy,setBusy]=useState(false),[draft,setDraft]=useState<Config>(defaults),[confirmCancel,setConfirmCancel]=useState<Booking|null>(null),[occupiedDetails,setOccupiedDetails]=useState<Occupied|null>(null);
  const [loading,setLoading]=useState(true),[diagnosticsText,setDiagnosticsText]=useState('');
  const diagnostics=useRef<LoadDiagnostics|null>(null),mounted=useRef(false),reported=useRef(false);
  const pending=useRef<Promise<Data|null>|null>(null),controller=useRef<AbortController|null>(null),failed=useRef(false),mutating=useRef(false);
  const getDiagnostics=useCallback(()=>diagnostics.current??(diagnostics.current=createLoadDiagnostics()),[]);
  const load=useCallback(():Promise<Data|null>=>{
    if(pending.current)return pending.current;
    if(!mounted.current)return Promise.resolve(null);
    setLoading(true);setError('');
    const current=new AbortController();controller.current=current;
    const log=getDiagnostics();
    const task=(async()=>{
      try{
        const d=await loadSchedule<Data>({signal:current.signal,diagnostics:log,validate:isData});
        if(!mounted.current||current.signal.aborted)return null;
        setData(d);setError('');failed.current=false;log.record('load_ok');
        if(!reported.current){reported.current=true;void sendLoadReport(log.snapshot());}
        return d;
      }catch(e){
        if(!mounted.current||current.signal.aborted){log.record('load_cancelled');return null;}
        log.record('load_failed');failed.current=true;setError(e instanceof Error?e.message:SCHEDULE_ERROR);
        // Pause periodic refresh on failure. Retry remains available by button,
        // focus or restored connectivity, so an outage cannot create a loop.
        void sendLoadReport(log.snapshot());
        return null;
      }finally{
        if(controller.current===current){controller.current=null;pending.current=null;}
        if(mounted.current){setLoading(false);setDiagnosticsText(JSON.stringify(log.snapshot(),null,2));}
      }
    })();
    pending.current=task;
    return task;
  },[getDiagnostics]);
  useEffect(()=>{
    mounted.current=true;getDiagnostics().record('ui_started');
    const initial=setTimeout(()=>void load(),0);
    const refresh=()=>{if(!mutating.current)void load();};
    const interval=setInterval(()=>{if(!failed.current&&!mutating.current)void load();},20000);
    window.addEventListener('focus',refresh);window.addEventListener('online',refresh);
    return()=>{mounted.current=false;clearTimeout(initial);clearInterval(interval);controller.current?.abort();window.removeEventListener('focus',refresh);window.removeEventListener('online',refresh);};
  },[load,getDiagnostics]);
  async function reloadAfterMutation(){controller.current?.abort();await pending.current;return load();}
  async function mutate(body:unknown){
    if(mutating.current)return false;
    mutating.current=true;setBusy(true);setError('');
    try{
      const app=await waitForTelegram();configureTelegram(app,getDiagnostics());
      const r=await fetch('/api/app',{method:'POST',headers:{'Content-Type':'application/json','x-telegram-init-data':app.initData},body:JSON.stringify(body)});
      const d=await r.json() as {error?:string};if(!r.ok)throw new Error(d.error);
      notifySuccess(getDiagnostics());await reloadAfterMutation();return true;
    }catch(e){const message=e instanceof Error?e.message:'Не удалось сохранить. Обновите расписание и проверьте свою запись.';await reloadAfterMutation();if(mounted.current)setError(message);return false;}
    finally{mutating.current=false;if(mounted.current)setBusy(false);}
  }
  const selectedDay=data?.days.find(day=>day.date===selected?.date);
  const selectedSlot=selectedDay?.slots.find(slot=>slot.start===selected?.start);
  const selectedTaken=selectedSlot&&data?.occupied.some(b=>b.date===selected?.date&&b.start<selectedSlot.end&&b.end>selectedSlot.start);
  function go(next:string){setTab(next);setSelected(null);setNotice('');if(next==='admin'&&data)setDraft(data.config);}
  return <div className="app"><header className="top"><Link className="brand" href="/" aria-label="Прачечная СПбПУ 14"><span className="brandmark">14<span>●</span></span><span>ОБЩЕЖИТИЕ СПбПУ<span className="brand-sub">Прачечная</span></span></Link><span className="city">Санкт-Петербург<span>МСК · UTC+3</span></span></header><main>
    <div className="page-heading"><h1>{tab==='schedule'?'Запись на стирку':tab==='mine'?'Моя запись':'Управление'}</h1><span className="heading-icon">{tab==='admin'?<SlidersHorizontal/>:<WashingMachine/>}</span></div>
    {error&&<div className="load-error"><div className="alert error" role="alert"><span>{error}</span><button aria-label="Повторить загрузку" disabled={loading||busy} onClick={()=>void load()}><RefreshCw size={18}/>Повторить загрузку</button></div>{diagnosticsText&&<details className="load-diagnostics"><summary>Сведения об ошибке</summary><p>Эти сведения можно передать администратору. Они не содержат личных данных.</p><pre>{diagnosticsText}</pre></details>}</div>}{notice&&<div className="alert success" role="status"><Check size={20}/>{notice}</div>}
    {!data&&!error&&<div className="loading" role="status"><WashingMachine size={36}/><p>Загружаем расписание…</p></div>}
    {data&&<>{!data.user&&<div className="alert"><Info size={20}/><span>Расписание доступно здесь. Для записи откройте приложение кнопкой в боте.</span><a href="https://t.me/SPbPU_prachkabot">В Telegram<ArrowUpRight size={16}/></a></div>}
      {tab==='schedule'&&<>
        <section className="important-rule"><ShieldCheck size={25}/><p><strong>Приходите вовремя и забирайте вещи к концу слота.</strong><span>Отменить запись можно до начала стирки.</span></p></section>
        <section className="machine"><div className="machine-icon"><WashingMachine size={29}/></div><div><h3>Машинка 1</h3><p>{data.config.duration} минут на стирку</p></div>{data.config.paused&&<span className="availability">Запись закрыта</span>}</section>
        <p className="general-note">{['Каждое воскресенье','Каждый понедельник','Каждый вторник','Каждую среду','Каждый четверг','Каждую пятницу','Каждую субботу'][data.config.generalDay]} генеральная уборка: машинка недоступна до {clock(minutes(data.config.generalEnd))}.</p>
        {data.mine.length>0&&<div className="booked-banner"><Check size={21}/><span>У вас есть запись</span><button onClick={()=>go('mine')}>Моя запись</button></div>}
        {data.days.map(day=><section className="day-schedule" key={day.date}><div className="section-title"><h2>Выберите время, {dateLabel(day.date)}</h2><span>{day.date===data.today?'Сегодня':'Завтра'} · {dayLabel(day.date)}</span></div>
          {day.blocks.map((b,i)=><div className="cleaning" key={i}><Sparkles size={20}/><div><strong>{b.label}</strong><span>{clock(b.start)}–{clock(b.end)} · машинка недоступна</span></div></div>)}
          <div className="slots">{day.slots.map(s=>{const taken=data.occupied.find(b=>b.date===day.date&&b.start<s.end&&b.end>s.start);const mine=data.mine.some(b=>b.date===day.date&&b.start===s.start);const past=day.date===data.today&&s.start<=data.nowMinutes;const active=selected?.date===day.date&&selected.start===s.start;return <button key={s.start} className={`slot ${active?'selected':''} ${taken?'taken':''} ${mine?'mine':''} ${past&&!taken?'past':''}`} aria-pressed={active} aria-label={`${dateLabel(day.date)}, ${clock(s.start)}–${clock(s.end)}, ${taken?'занято':past?'время прошло':'свободно'}`} onClick={()=>{if(taken){setOccupiedDetails(taken);setSelected(null);}else if(!past&&!data.config.paused){setSelected({date:day.date,start:s.start});setNotice('');}}}><strong>{clock(s.start)}</strong><span>{taken?'Занято':past?'Время прошло':`до ${clock(s.end)}`}</span>{active&&<Check size={16}/>}</button>;})}</div>
          {!day.slots.length&&<div className="empty"><p>В этот день слотов нет.</p></div>}
          {selected?.date===day.date&&selectedSlot&&!selectedTaken&&<section className="booking-form"><div><h3>{clock(selectedSlot.start)}–{clock(selectedSlot.end)}</h3><p>{dateLabel(day.date)} · {data.config.duration} минут</p></div><label>Фамилия<input placeholder="Например, Иванов" value={surname} maxLength={60} onChange={e=>setSurname(e.target.value)} autoComplete="family-name"/></label><label>Общежитие<input placeholder="Например, общежитие № 14" value={dorm} maxLength={80} onChange={e=>setDorm(e.target.value)} autoComplete="off"/></label><label>Номер комнаты<input placeholder="Например, 502" value={room} maxLength={12} onChange={e=>setRoom(e.target.value)} inputMode="text" autoComplete="off"/></label><button className="primary" disabled={busy||!surname.trim()||!dorm.trim()||!room.trim()||!data.user||data.mine.some(b=>b.date===day.date)} onClick={async()=>{if(await mutate({action:'book',date:day.date,start:selected.start,surname,dorm,room})){setSelected(null);setNotice('Вы записаны! Приходите к началу своей стирки.');setTab('mine');}}}>{busy?'Записываем…':!data.user?'Откройте через Telegram':data.mine.some(b=>b.date===day.date)?'У вас уже есть запись на этот день':'Записаться на стирку'}</button></section>}
        </section>)}
        <div className="rules"><Info size={20}/><p>Одна запись в неделю на человека. Не получается прийти — отмените запись, чтобы время досталось другим.</p></div>
      </>}
      {tab==='mine'&&<>{data.mine.length===0?<div className="empty large"><Ticket size={44}/><h2>У вас пока нет записи</h2><p>Выберите удобное время сегодня или завтра.</p><button className="primary" onClick={()=>go('schedule')}>Посмотреть расписание</button></div>:data.mine.map(b=><article className="ticket" key={b.id}><div className="ticket-head"><span className="chip">{b.date===data.today?'СЕГОДНЯ':'ЗАВТРА'}</span><span>Машинка 1</span></div><h2>{clock(b.start)}<span>—{clock(b.end)}</span></h2><p>У вас запись {dateLabel(b.date)}, {dayLabel(b.date)}, в {clock(b.start)}.</p><div className="ticket-bottom"><span>{b.surname||'Фамилия не указана'} · общежитие {b.dorm||'не указано'}, комната <strong>{b.room}</strong></span><button className="danger" onClick={()=>setConfirmCancel(b)}>Отменить запись</button></div></article>)}<div className="rules"><Info size={20}/><p>Приходите вовремя и забирайте вещи к концу слота. Отменить запись можно до начала стирки.</p></div></>}
      {tab==='admin'&&data.admin&&<><p className="intro">Настройки прачечной. Изменения применяются к новым записям.</p><form className="admin-form" onSubmit={async e=>{e.preventDefault();if(await mutate({action:'settings',config:draft,revision:data.revision}))setNotice('Настройки сохранены.');}}><section><h3>Стирка и часы работы</h3><label>Длительность слота, минут<input type="number" min="10" max="180" value={draft.duration} onChange={e=>setDraft({...draft,duration:Number(e.target.value)})}/></label><div className="input-row">{(['open','close','weekendOpen','weekendClose'] as const).map((k,i)=><label key={k}>{['Будни: открытие','Будни: закрытие','Выходные: открытие','Выходные: закрытие'][i]}<input type="time" required value={draft[k]} onChange={e=>setDraft({...draft,[k]:e.target.value})}/></label>)}</div></section><section><h3>Генеральная уборка</h3><label>День недели<select value={draft.generalDay} onChange={e=>setDraft({...draft,generalDay:Number(e.target.value)})}>{['Воскресенье','Понедельник','Вторник','Среда','Четверг','Пятница','Суббота'].map((d,i)=><option key={d} value={i}>{d}</option>)}</select></label><div className="input-row">{(['generalStart','generalEnd','generalClose'] as const).map((k,i)=><label key={k}>{['Начало уборки','Конец уборки','Закрытие в этот день'][i]}<input type="time" required value={draft[k]} onChange={e=>setDraft({...draft,[k]:e.target.value})}/></label>)}</div></section><label className="checkbox"><input type="checkbox" checked={draft.paused} onChange={e=>setDraft({...draft,paused:e.target.checked})}/>Приостановить запись</label><p className="muted">Если сегодня или завтра уже есть записи, сначала отмените их ниже. Это защищает жильцов от неожиданного изменения времени.</p><button className="primary" disabled={busy}>{busy?'Сохраняем…':'Сохранить настройки'}</button></form><div className="section-title"><h3>Записи сегодня и завтра</h3><span>{data.bookings?.length||0}</span></div><div className="admin-bookings">{data.bookings?.map(b=><div key={b.id}><div><strong>{clock(b.start)} · {b.surname||b.name}</strong><p>{dateLabel(b.date)} · общежитие {b.dorm||'не указано'} · комната {b.room}</p></div><button className="danger" aria-label={`Отменить запись ${b.surname||b.name}`} onClick={()=>setConfirmCancel(b)}><X size={18}/></button></div>)}{!data.bookings?.length&&<p className="muted">Записей пока нет.</p>}</div></>}
    </>}
    <footer>Общежитие СПбПУ 14</footer></main><nav className="bottom-nav" aria-label="Основная навигация">{[['schedule','Записаться',CalendarDays],['mine','Моя запись',Ticket],...(data?.admin?[['admin','Управление',SlidersHorizontal]]:[])].map(([id,label,Icon])=>{const I=Icon as typeof CalendarDays;return <button key={id as string} className={tab===id?'active':''} onClick={()=>go(id as string)}><I size={22}/><span>{label as string}</span></button>;})}</nav>
    {occupiedDetails&&<div className="modal-backdrop" onClick={()=>setOccupiedDetails(null)}><section className="modal" role="dialog" aria-modal="true" aria-labelledby="occupied-title" onClick={e=>e.stopPropagation()}><button className="modal-close" aria-label="Закрыть" onClick={()=>setOccupiedDetails(null)}><X/></button><Ticket size={32}/><h2 id="occupied-title">Время забронировано</h2><p>{dateLabel(occupiedDetails.date)}, {clock(occupiedDetails.start)}–{clock(occupiedDetails.end)}</p>{occupiedDetails.surname?<dl className="booking-details"><div><dt>Фамилия</dt><dd>{occupiedDetails.surname}</dd></div><div><dt>Общежитие</dt><dd>{occupiedDetails.dorm}</dd></div><div><dt>Комната</dt><dd>{occupiedDetails.room}</dd></div></dl>:<p>Откройте приложение через Telegram, чтобы увидеть данные записи.</p>}<button className="primary" onClick={()=>setOccupiedDetails(null)}>Понятно</button></section></div>}
    {confirmCancel&&<div className="modal-backdrop"><section className="modal" role="dialog" aria-modal="true" aria-labelledby="cancel-title"><button className="modal-close" aria-label="Закрыть" onClick={()=>setConfirmCancel(null)}><X/></button><Ticket size={32}/><h2 id="cancel-title">Отменить запись?</h2><p>{dateLabel(confirmCancel.date)} в {clock(confirmCancel.start)}. Время станет доступно другим жильцам.</p><button className="primary" disabled={busy} onClick={async()=>{if(await mutate({action:'cancel',id:confirmCancel.id})){setConfirmCancel(null);setNotice('Запись отменена.');}}}>{busy?'Отменяем…':'Да, отменить запись'}</button><button className="text-button" onClick={()=>setConfirmCancel(null)}>Оставить запись</button></section></div>}
  </div>;
}
