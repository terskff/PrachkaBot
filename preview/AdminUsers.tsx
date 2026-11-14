import {useEffect,useState} from 'react';
import type {LaundryData,ManagedResident,ResidentPage,ResidentQuery} from '../lib/laundry-types';
export type ReadUsers=(query:ResidentQuery,signal:AbortSignal)=>Promise<LaundryData>;
export default function AdminUsers({busy,mutate,readUsers,errorMessage=''}:{errorMessage?:string;busy:boolean;mutate:(body:unknown,message?:string)=>Promise<boolean>;readUsers:ReadUsers}){
 const [q,setQuery]=useState(''),[filter,setFilter]=useState<'all'|'banned'>('all'),[page,setPage]=useState(1),[refresh,setRefresh]=useState(0);
 const [result,setResult]=useState<ResidentPage|null>(null),[loading,setLoading]=useState(true),[error,setError]=useState('');
 const [change,setChange]=useState<ManagedResident|null>(null),[reason,setReason]=useState(''),[saveFailed,setSaveFailed]=useState(false);
 useEffect(()=>{
  const controller=new AbortController();
  const timer=setTimeout(()=>{
   setLoading(true);setError('');
   void readUsers({q,filter,page},controller.signal).then(data=>{
    if(!data.residentPage)throw Error('Не удалось получить список пользователей.');
    if(!controller.signal.aborted)setResult(data.residentPage);
   }).catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:'Не удалось загрузить пользователей.');}).finally(()=>{if(!controller.signal.aborted)setLoading(false);});
  },250);
  return()=>{clearTimeout(timer);controller.abort();};
 },[q,filter,page,refresh,readUsers]);
 return <section className="admin-section admin-users"><h2>Блокировка пользователей</h2>
 <p>Поиск по имени, фамилии, username, Telegram ID, общежитию или комнате. В списке только Telegram-аккаунты; старые записи без Telegram ID здесь не отображаются. При бане записи на сегодня и будущие даты отменяются, включая сушку. Новые записи и обращения запрещены до разбана.</p>
 <div className="form-card"><label>Поиск пользователя<input maxLength={120} placeholder="Фамилия, @username или Telegram ID" value={q} onChange={e=>{setQuery(e.target.value);setPage(1);}}/></label>
 <label>Показывать пользователей<select value={filter} onChange={e=>{setFilter(e.target.value as 'all'|'banned');setPage(1);}}><option value="all">Всех пользователей</option><option value="banned">Заблокированных</option></select></label>
 <button type="button" onClick={()=>{setFilter('banned');setPage(1);}}>Показать заблокированных</button><button type="button" disabled={loading} onClick={()=>setRefresh(n=>n+1)}>Обновить пользователей</button></div>
 {loading&&<p role="status">Загружаем пользователей…</p>}{error&&<p role="alert">{error}</p>}
 {!loading&&!error&&result&&<><p>Найдено: {result.total}</p>{!result.items.length&&<p>Пользователи не найдены.</p>}
 {result.items.map(resident=><article className="record-card admin-user-card" key={resident.user_id}>
 <p><strong>{resident.surname?resident.surname+' · ':''}{resident.name||'Имя не указано'}</strong><span className={`record-status ${resident.banned?'frozen':'active'}`}>{resident.administrator?'Администратор':resident.banned?'Заблокирован':'Без блокировки'}</span></p>
 <p>{resident.username&&<a href={'https://t.me/'+resident.username} target="_blank" rel="noreferrer">@{resident.username}</a>}<span>Telegram ID: {resident.user_id}</span></p>
 {(resident.dorm||resident.room)&&<p>Общежитие {resident.dorm||'—'}, комната {resident.room||'—'}</p>}
 {!!resident.banned&&resident.ban_reason&&<p>Комментарий: {resident.ban_reason}</p>}
 <button type="button" disabled={busy||!!resident.administrator} onClick={()=>{setChange(resident);setReason('');setSaveFailed(false);}}>{resident.banned?'Разбанить':'Заблокировать'} {resident.user_id}</button>
 </article>)}
 <div className="inline-actions"><button disabled={loading||result.page<=1} onClick={()=>setPage(result.page-1)}>Предыдущая страница</button><span>Страница {result.page} из {Math.max(1,Math.ceil(result.total/result.pageSize))}</span><button disabled={loading||result.page*result.pageSize>=result.total} onClick={()=>setPage(result.page+1)}>Следующая страница</button></div></>}
 {change&&<div className="dialog-backdrop"><section className="dialog-card" role="dialog" aria-modal="true" aria-labelledby="resident-ban-title">
 <h2 id="resident-ban-title">{change.banned?'Разбанить пользователя?':'Заблокировать пользователя?'}</h2><p><strong>{change.surname||change.name}</strong><br/>{change.username?'@'+change.username+' · ':''}Telegram ID: {change.user_id}</p>
 <p>{change.banned?'Пользователь снова сможет создавать записи и отправлять обращения. Отменённые записи автоматически не восстановятся.':'Все записи на сегодня и будущие даты будут отменены, включая сушку. Новые записи и обращения будут запрещены до разбана. О блокировке придёт личное сообщение в Telegram.'}</p>
 <label>Комментарий (только для администраторов)<textarea rows={3} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
 <div>{saveFailed&&<p role="alert">{errorMessage||'Изменение не сохранено. Попробуйте ещё раз.'}</p>}</div><div className="inline-actions"><button className="primary-button" disabled={busy} onClick={async()=>{const saved=await mutate({action:'residentBan',userId:String(change.user_id),banned:!change.banned,revision:change.ban_revision,reason},change.banned?'Бан снят.':'Пользователь заблокирован. Его будущие записи отменены.');setSaveFailed(!saved);if(saved){setChange(null);setReason('');}setRefresh(n=>n+1);}}>{change.banned?'Подтвердить разбан':'Подтвердить бан'}</button><button disabled={busy} onClick={()=>setChange(null)}>Отмена</button></div>
 </section></div>}
 </section>;
}
