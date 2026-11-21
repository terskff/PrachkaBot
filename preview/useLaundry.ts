import {useCallback,useEffect,useRef,useState} from 'react';
import {telegram,loadSchedule,notifySuccess} from '../lib/app-loading';
import {createLoadDiagnostics,sendLoadReport} from '../lib/load-diagnostics';
import {isLaundryData} from '../lib/laundry-validation';
import type {LaundryData,ResidentQuery} from '../lib/laundry-types';
export function useLaundry(local:boolean){
 const [data,setData]=useState<LaundryData|null>(null),[error,setError]=useState(''),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const [role,setRole]=useState<'resident'|'admin'>('resident');
 const [entryCooldown,setEntryCooldown]=useState('');
 const entryUser=useRef('');
 const auth=useRef(''),pending=useRef(false),mounted=useRef(false),failed=useRef(false),controller=useRef<AbortController|null>(null),diagnostics=useRef<ReturnType<typeof createLoadDiagnostics>|null>(null),reported=useRef(false);
 const load=useCallback(async()=>{
  if(pending.current||!mounted.current)return;
  pending.current=true;
  const current=new AbortController();controller.current=current;
  const log=diagnostics.current??(diagnostics.current=createLoadDiagnostics());
  try{
   let value:LaundryData;
   if(local){
    const demo=new URLSearchParams(window.location.search).get('demo')==='cooldown';
    const session=await fetch('/api/local-session?role='+role+(demo?'&demo=cooldown':''),{signal:AbortSignal.any([current.signal,AbortSignal.timeout(10000)])});
    if(!session.ok)throw new Error('Локальный API не запущен. Запустите start-local.cmd.');
    auth.current=(await session.json() as {initData:string}).initData;
    const r=await fetch('/api/app',{headers:{'x-telegram-init-data':auth.current},signal:AbortSignal.any([current.signal,AbortSignal.timeout(15000)])});
    const v=await r.json() as LaundryData&{error?:string};if(!r.ok)throw new Error(v.error);if(!isLaundryData(v))throw new Error('Некорректный ответ API.');value=v;
   }else{
    value=await loadSchedule<LaundryData>({signal:current.signal,diagnostics:log,validate:isLaundryData});
    auth.current=telegram()?.initData||'';
   }
   if(mounted.current&&!current.signal.aborted){
    if(value.user&&entryUser.current!==value.user.id){
     entryUser.current=value.user.id;
     setEntryCooldown(value.bookingAvailableAt?`${value.user.id}:${value.bookingAvailableAt}`:'');
    }
    setData(value);setError('');failed.current=false;log.record('load_ok');
    if(!local&&!reported.current){reported.current=true;void sendLoadReport(log.snapshot());}
   }
  }catch(e){if(mounted.current&&!current.signal.aborted){failed.current=true;setError(e instanceof Error?e.message:'Не удалось загрузить расписание.');log.record('load_failed');if(!local)void sendLoadReport(log.snapshot());}}
  finally{if(controller.current===current){controller.current=null;pending.current=false;}}
 },[local,role]);
 useEffect(()=>{
  mounted.current=true;window.dispatchEvent(new Event('laundry:mounted'));
  const initial=setTimeout(()=>void load(),0),timer=setInterval(()=>{if(!failed.current)void load();},20000);
  const refresh=()=>void load();window.addEventListener('focus',refresh);window.addEventListener('online',refresh);
  return()=>{mounted.current=false;controller.current?.abort();clearTimeout(initial);clearInterval(timer);window.removeEventListener('focus',refresh);window.removeEventListener('online',refresh);};
 },[load]);
 const openingDay=data?.today,alreadyOpen=data?.tomorrowOpen;
 useEffect(()=>{
  if(!openingDay||alreadyOpen)return;
  const delay=new Date(openingDay+'T08:00:00+03:00').getTime()-Date.now();
  if(delay<0)return;
  let timer:ReturnType<typeof setTimeout>;
  const refreshAtOpening=()=>{if(pending.current)timer=setTimeout(refreshAtOpening,100);else void load();};
  timer=setTimeout(refreshAtOpening,delay+10);
  return()=>clearTimeout(timer);
 },[openingDay,alreadyOpen,load]);
 async function mutate(body:unknown,message='Сохранено.'){
  if(pending.current||busy)return false;pending.current=true;setBusy(true);setError('');setNotice('');
  let ok=false,saveError='';
  try{
   const r=await fetch('/api/app',{method:'POST',headers:{'Content-Type':'application/json','x-telegram-init-data':auth.current},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
   const result=await r.json() as {error?:string};if(!r.ok)throw new Error(result.error||'Не удалось сохранить.');
   setNotice(message);ok=true;if(!local)notifySuccess(diagnostics.current??createLoadDiagnostics());
  }catch(e){saveError=e instanceof Error?e.message:'Не удалось сохранить. Обновите расписание.';setError(saveError);}
  finally{pending.current=false;setBusy(false);}
  await load();if(!ok)setError(saveError);return ok;
 }
 const readDay=useCallback(async(date:string,signal:AbortSignal)=>{
  if(!local)return loadSchedule<LaundryData>({path:'/api/app?date='+encodeURIComponent(date),signal,diagnostics:createLoadDiagnostics(),validate:isLaundryData});
  const r=await fetch('/api/app?date='+encodeURIComponent(date),{headers:{'x-telegram-init-data':auth.current},signal});
  const result=await r.json() as LaundryData&{error?:string};if(!r.ok)throw Error(result.error);if(!isLaundryData(result))throw Error('Некорректный ответ API.');return result;
 },[local]);
 const readUsers=useCallback(async(query:ResidentQuery,signal:AbortSignal)=>{
  const path='/api/app?'+new URLSearchParams({users:'1',q:query.q,filter:query.filter,page:String(query.page)});
  if(!local)return loadSchedule<LaundryData>({path,signal,diagnostics:createLoadDiagnostics(),validate:isLaundryData});
  const r=await fetch(path,{headers:{'x-telegram-init-data':auth.current},signal});
  const result=await r.json() as LaundryData&{error?:string};if(!r.ok)throw Error(result.error);if(!isLaundryData(result))throw Error('Некорректный ответ API.');return result;
 },[local]);
 return {data,entryCooldown,error,notice,busy,load,mutate,readDay,readUsers,role,setRole,clearFeedback:()=>{setNotice('');setError('');}};
}
