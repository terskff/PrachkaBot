import {useEffect,useRef,useState} from 'react';
import {ArrowUpRight,Clock3,Heart,Sparkles,WashingMachine,X} from 'lucide-react';

const contactUrl='https://t.me/tersk_off';
const unlockFormat=new Intl.DateTimeFormat('ru-RU',{
 day:'numeric',month:'long',hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow',
});

export function useBookingCountdown(availableAt:string|null,serverNow:number){
 const deadline=availableAt?Date.parse(availableAt):0;
 const [tick,setTick]=useState({serverNow:0,elapsed:0});
 useEffect(()=>{
  if(!deadline)return;
  const started=performance.now();
  const update=()=>setTick({serverNow,elapsed:performance.now()-started});
  const interval=window.setInterval(update,250);
  document.addEventListener('visibilitychange',update);
  return()=>{window.clearInterval(interval);document.removeEventListener('visibilitychange',update);};
 },[deadline,serverNow]);
 const elapsed=tick.serverNow===serverNow?tick.elapsed:0;
 return Math.max(0,Math.ceil((deadline-serverNow-elapsed)/1000));
}

function units(seconds:number){
 return [[Math.floor(seconds/86400),'дн.'],[Math.floor(seconds/3600)%24,'ч.'],
  [Math.floor(seconds/60)%60,'мин.'],[seconds%60,'сек.']] as const;
}

export function PaidBookingOffer(){
 return <a className="paid-booking-offer" href={contactUrl} target="_blank" rel="noreferrer">
  <span>Платная запись на любое свободное время, на любой удобный вам день.<strong>Стоимость: 100 рублей</strong></span>
  <ArrowUpRight size={20} aria-hidden="true"/>
 </a>;
}

export function BookingCooldownBanner({seconds,onOpen}:{seconds:number;onOpen:()=>void}){
 return <button type="button" className="cooldown-banner" aria-haspopup="dialog" onClick={onOpen}>
  <span className="cooldown-banner-icon"><Clock3 size={19} aria-hidden="true"/></span>
  <span><strong>До бесплатной записи</strong>
   <span>{units(seconds).map(([value,label])=>`${value} ${label}`).join(' ')}</span>
  </span>
  <ArrowUpRight size={18} aria-hidden="true"/>
 </button>;
}

export function BookingCooldownDialog({seconds,availableAt,onClose}:{seconds:number;availableAt:string;onClose:()=>void}){
 const dialog=useRef<HTMLDialogElement>(null);
 useEffect(()=>{
  const element=dialog.current;
  element?.showModal();
  return()=>element?.close();
 },[]);
 return <dialog ref={dialog} className="cooldown-dialog" aria-labelledby="cooldown-title"
  onCancel={event=>{event.preventDefault();onClose();}}
  onClick={event=>{if(event.target===event.currentTarget)onClose();}}>
  <div className="cooldown-card">
   <button type="button" className="cooldown-close" aria-label="Закрыть" autoFocus onClick={onClose}><X size={21}/></button>
   <span className="cooldown-illustration" aria-hidden="true"><WashingMachine size={32}/><Sparkles size={17}/></span>
   <h2 id="cooldown-title">До бесплатной записи</h2>
   <p className="cooldown-unlock">Откроется {unlockFormat.format(new Date(availableAt))} по Москве</p>
   <div className="cooldown-timer" role="timer" aria-label="Время до бесплатной записи">
    {units(seconds).map(([value,label])=><div key={label}><strong>{String(value).padStart(2,'0')}</strong><span>{label}</span></div>)}
   </div>
   <div className="cooldown-paid">
    <p><Heart size={17} aria-hidden="true"/>Платной записью вы поддержите меня как автора</p>
    <a href={contactUrl} target="_blank" rel="noreferrer">Записаться за 100 ₽<ArrowUpRight size={17} aria-hidden="true"/></a>
    <span>Запись на любой свободный день и любое свободное время. Запись оформляется через личное сообщение.</span>
   </div>
  </div>
 </dialog>;
}
