import {defaults,dates,moscowMinutes,schedule,bookingOpen,validDate,clock,type Config} from './schedule';
import {verifyTelegram} from './telegram';
import type {Booking,Machine,Resident,ManagedResident} from './laundry-types';
type Runtime={TELEGRAM_BOT_TOKEN?:string;NOTIFICATIONS_MODE?:string};
const response=(data:unknown,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
class InputError extends Error {constructor(message:string,readonly status=400){super(message);}}
function fail(message:string,status=400):never{throw new InputError(message,status);}
const text=(value:unknown,max=2000)=>typeof value==='string'?value.trim().slice(0,max+1):'';
function details(body:Record<string,unknown>){
 const surname=text(body.surname,60),dorm=text(body.dorm,80),room=text(body.room,20);
 if(!/^[А-Яа-яЁёA-Za-z][А-Яа-яЁёA-Za-z' -]{1,59}$/.test(surname))fail('Укажите фамилию (2–60 букв).');
 if(dorm.length<1||dorm.length>80||/[<>\x00-\x1f]/.test(dorm))fail('Укажите номер общежития (до 80 символов).');
 if(!/^\d{1,4}[а-яa-z]?(?:\s?[-/]\s?\d{1,2})?$/i.test(room))fail('Укажите номер комнаты, например 502.');
 return {surname,dorm,room};
}
async function settings(db:D1Database):Promise<{config:Config;revision:number}>{
 await db.prepare('INSERT OR IGNORE INTO settings(id,json,revision) VALUES(1,?,1)').bind(JSON.stringify(defaults)).run();
 const row=await db.prepare('SELECT json,revision FROM settings WHERE id=1').first<{json:string;revision:number}>();
 const config={...defaults,paused:false};
 if(JSON.stringify(config)!==row!.json){await db.prepare('UPDATE settings SET json=?,revision=revision+1 WHERE id=1 AND revision=?').bind(JSON.stringify(config),row!.revision).run();return settings(db);}
 return {config,revision:row!.revision};
}
const isAdmin=(db:D1Database,id:string)=>db.prepare('SELECT user_id,founder,display_name FROM administrators WHERE user_id=? AND active=1').bind(id).first<{user_id:string;founder:number;display_name:string}>();
export function registerResident(db:D1Database,user:Resident){return db.prepare('INSERT INTO residents(user_id,name,username,updated_at) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET name=excluded.name,username=excluded.username,updated_at=excluded.updated_at').bind(user.id,user.name,user.username,new Date().toISOString());}
function queue(db:D1Database,event:string,userId:string,message:string){return db.prepare('INSERT OR IGNORE INTO notification_outbox(id,event_key,user_id,text,created_at) VALUES(?,?,?,?,?)').bind(crypto.randomUUID(),event,userId,message,new Date().toISOString());}
function queueAdmins(db:D1Database,event:string,message:string){return db.prepare("INSERT OR IGNORE INTO notification_outbox(id,event_key,user_id,text,created_at) SELECT ?||':'||user_id,?,user_id,?,? FROM administrators WHERE active=1").bind(crypto.randomUUID(),event,message,new Date().toISOString());}
const machineLabel=(m:Machine)=>`${m.kind==='washer'?'Машинка':'Сушка'} №${m.id}`;
function machineNotice(machine:Machine,broken:boolean,today:string,tomorrow:string){
 if(!broken)return `🟢 ${machineLabel(machine)} снова работает - запись открыта.`;
 const label=(date:string)=>new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',timeZone:'Europe/Moscow'}).format(new Date(date+'T12:00:00Z'));
 const range=today.slice(0,7)===tomorrow.slice(0,7)?`${Number(today.slice(8))} или ${label(tomorrow)}`:`${label(today)} или ${label(tomorrow)}`;
 return `🔴 ${machineLabel(machine)} сломалась.\n\nЕсли вы были записаны на №${machine.id} на ${range}, недельное ограничение сброшено - запишитесь заново.`;
}
function queueMachineNotice(db:D1Database,event:string,message:string){
 return db.prepare("INSERT OR IGNORE INTO notification_outbox(id,event_key,user_id,text,created_at) SELECT ?||':'||user_id,?,user_id,?,? FROM (SELECT user_id FROM residents WHERE subscribed=1 UNION SELECT a.user_id FROM administrators a LEFT JOIN residents r ON r.user_id=a.user_id WHERE a.active=1 AND (r.user_id IS NULL OR r.subscribed=1))").bind(crypto.randomUUID(),event,message,new Date().toISOString());
}
const contact=(u:Resident)=>`${u.name}\n${u.username?'@'+u.username:'Username не установлен — профиль: tg://user?id='+u.id}\nTelegram ID: ${u.id}`;
const saveProfile=(db:D1Database,u:Resident,p:ReturnType<typeof details>)=>db.prepare('UPDATE residents SET surname=?,dorm=?,room=? WHERE user_id=?').bind(p.surname,p.dorm,p.room,u.id);
export async function laundryGET(req:Request,db:D1Database,runtime:Runtime){
 try{
  const c=await settings(db);let user:Resident|null=null;
  if(req.headers.get('x-telegram-init-data')){try{user=await verifyTelegram(req.headers.get('x-telegram-init-data')!,runtime.TELEGRAM_BOT_TOKEN||'');}catch(e){return response({error:(e as Error).message},401);}await registerResident(db,user).run();}
  const admin=user?await isAdmin(db,user.id):null;
  const now=new Date(),d=dates(now);
  const cooldown=user?await db.prepare('SELECT max(available_at) AS available_at FROM booking_cooldowns WHERE user_id=? AND available_at>?').bind(user.id,now.toISOString()).first<{available_at:string|null}>():null;
  const params=new URL(req.url).searchParams,requestedDate=params.get('date'),usersRequested=params.has('users');
  if((requestedDate!==null||usersRequested)&&!admin)return response({error:'Только для администратора.'},403);
  if(requestedDate!==null&&(!validDate(requestedDate)||requestedDate<d.today))return response({error:'Выберите сегодняшнюю или будущую дату.'},400);
  const adminDay=requestedDate?{date:requestedDate,...schedule(requestedDate,c.config),bookings:(await db.prepare("SELECT * FROM bookings WHERE date=? AND status='active' ORDER BY start,machine_id").bind(requestedDate).all<Booking>()).results}:undefined;
  const machines=(await db.prepare("SELECT * FROM machines ORDER BY CASE kind WHEN 'washer' THEN 0 ELSE 1 END,id").all<Machine>()).results;
  const rows=(await db.prepare("SELECT * FROM bookings WHERE date BETWEEN ? AND ? AND status='active' ORDER BY date,start,machine_id").bind(d.today,d.tomorrow).all<Booking>()).results;
  const mine=user?(await db.prepare('SELECT * FROM bookings WHERE user_id=? ORDER BY date DESC,start LIMIT 100').bind(user.id).all<Booking>()).results:[];
  const profile=user?await db.prepare('SELECT surname,dorm,room FROM residents WHERE user_id=?').bind(user.id).first():null;
  const adminContacts=(await db.prepare('SELECT username FROM administrator_contacts ORDER BY position').all<{username:string}>()).results.map(c=>c.username);
  const banned=user?!!await db.prepare('SELECT 1 FROM resident_bans WHERE user_id=? AND active=1').bind(user.id).first():false;
  let residentPage;
  if(usersRequested){
   const query=(params.get('q')||'').trim(),filter=params.get('filter')||'all',pageText=params.get('page')||'1';
   if(query.length>120||!['all','banned'].includes(filter)||!/^\d{1,6}$/.test(pageText)||Number(pageText)<1)return response({error:'Некорректные параметры поиска.'},400);
   const all=(await db.prepare("SELECT r.user_id,r.name,r.username,r.surname,r.dorm,r.room,COALESCE(b.active,0) banned,COALESCE(b.reason,'') ban_reason,COALESCE(b.updated_at,'') ban_updated_at,COALESCE(b.actor_id,'') ban_actor,COALESCE(b.revision,0) ban_revision,EXISTS(SELECT 1 FROM administrators a WHERE a.user_id=r.user_id AND a.active=1) administrator FROM residents r LEFT JOIN resident_bans b ON b.user_id=r.user_id ORDER BY r.updated_at DESC,r.user_id").all<ManagedResident>()).results;
   const tokens=query.toLocaleLowerCase('ru-RU').replace(/^@/,'').split(/\s+/).filter(Boolean);
   const matching=all.filter(r=>/^[1-9]\d{0,18}$/.test(String(r.user_id))&&(filter!=='banned'||r.banned===1)&&tokens.every(token=>`${r.user_id} ${r.name} ${r.username} ${r.surname} ${r.dorm} ${r.room}`.toLocaleLowerCase('ru-RU').includes(token)));
   const pageSize=25,page=Math.min(Number(pageText),Math.max(1,Math.ceil(matching.length/pageSize)));
   residentPage={items:matching.slice((page-1)*pageSize,page*pageSize),total:matching.length,page,pageSize};
  }
  return response({...d,...c,nowMinutes:moscowMinutes(now),tomorrowOpen:bookingOpen(d.tomorrow,now),bookingAvailableAt:cooldown?.available_at??null,serverNow:now.getTime(),adminDay,days:[{date:d.today,...schedule(d.today,c.config)},{date:d.tomorrow,...schedule(d.tomorrow,c.config)}],machines,user,profile,admin:!!admin,founder:!!admin?.founder,adminProfile:admin?{displayName:admin.display_name}:null,mine,
   adminContacts,banned,residentPage,occupied:rows.filter(b=>admin||!b.booked_by||bookingOpen(b.date)).map(b=>({machine_id:b.machine_id,date:b.date,start:b.start,end:b.end,surname:b.surname})),
   ...(admin?{bookings:(await db.prepare('SELECT * FROM bookings WHERE date>=? ORDER BY date,start,machine_id LIMIT 500').bind(d.today).all()).results,
    complaints:(await db.prepare('SELECT * FROM complaints ORDER BY created_at DESC LIMIT 100').all()).results,
    events:(await db.prepare("SELECT e.*,(SELECT count(*) FROM bookings b WHERE b.event_id=e.id AND b.status='frozen') frozen_count FROM machine_events e ORDER BY e.created_at DESC LIMIT 100").all()).results,
    administrators:(await db.prepare('SELECT * FROM administrators ORDER BY founder DESC,user_id').all()).results,
    notifications:(await db.prepare('SELECT id,event_key,user_id,text,status,attempts,last_error FROM notification_outbox ORDER BY created_at DESC LIMIT 100').all()).results}:{}),
  });
 }catch{console.error('laundry_load_failed');return response({error:'Не удалось загрузить расписание. Проверьте локальные миграции.'},503);}
}
export async function laundryPOST(req:Request,db:D1Database,runtime:Runtime){
 try{
  let user:Resident;try{user=await verifyTelegram(req.headers.get('x-telegram-init-data')||'',runtime.TELEGRAM_BOT_TOKEN||'');}catch(e){return response({error:(e as Error).message},401);}
  const raw=await req.text();if(raw.length>16000)fail('Слишком большой запрос.',413);
  let body:Record<string,unknown>={};try{body=JSON.parse(raw);if(!body||typeof body!=='object'||Array.isArray(body))throw new Error();}catch{fail('Некорректный запрос.');}
  await registerResident(db,user).run();const c=await settings(db),d=dates(),now=new Date().toISOString();
  const admin=await isAdmin(db,user.id);
  if(!admin&&body.action!=='cancel'&&await db.prepare('SELECT 1 FROM resident_bans WHERE user_id=? AND active=1').bind(user.id).first())fail('Запись и обращения для вас заблокированы администратором.',403);
  if(body.action==='book'){
   const p=details(body),date=text(body.date,10),machineId=Number(body.machineId??1);
   if(date!==d.today&&date!==d.tomorrow)fail('Можно записаться только на сегодня или завтра.',409);
   if(!bookingOpen(date))fail('Запись на день открывается в 08:00 по Москве.',409);
   if(body.revision!==undefined&&body.revision!==c.revision)fail('Расписание изменилось. Обновите страницу.',409);
   const machines=(await db.prepare('SELECT * FROM machines').all<Machine>()).results;
   const washer=machines.find(m=>m.id===machineId&&m.kind==='washer');if(!washer)fail('Выберите стиральную машину.');
   const slot=schedule(date,c.config).slots.find(s=>s.start===body.start);if(!slot)fail('Это время недоступно.');
   if(washer.status==='broken')fail('Машинка сломана. Выберите другую.',409);
   if(date===d.today&&slot.start<=moscowMinutes())fail('Этот слот уже начался.',409);
   const id=crypto.randomUUID();
   const insert=(machine:number,start:number,end:number,bookingId:string)=>db.prepare('INSERT INTO bookings(id,group_id,machine_id,date,start,end,user_id,name,username,surname,dorm,room,status,created_at,updated_at,config_revision) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,\'active\',?,?,?)').bind(bookingId,id,machine,date,start,end,user.id,user.name,user.username,p.surname,p.dorm,p.room,now,now,c.revision);
   const statements=[saveProfile(db,user,p),insert(machineId,slot.start,slot.end,id)];
   if(body.dryer!==undefined&&body.dryer!==null){
    const dryer=body.dryer as {machineId?:number;start?:number};
    if(typeof dryer!=='object'||!machines.some(m=>m.id===dryer.machineId&&m.kind==='dryer'))fail('Выберите сушку.');
    const drying=schedule(date,c.config).slots.find(s=>s.start===dryer.start);if(!drying||drying.start<slot.end)fail('Сушка должна начинаться после окончания стирки.');
    statements.push(insert(dryer.machineId!,drying.start,drying.end,crypto.randomUUID()));
   }
   await db.batch(statements);return response({ok:true,id});
  }
  if(body.action==='cancel'){
   const row=await db.prepare("SELECT * FROM bookings WHERE (id=? OR group_id=?) AND status='active' ORDER BY start LIMIT 1").bind(text(body.id,100),text(body.id,100)).first<Booking>();
   if(!row||(!admin&&row.user_id!==user.id))fail('Запись недоступна.',409);
   const result=await db.prepare("UPDATE bookings SET status='cancelled',updated_at=? WHERE group_id=? AND status='active' AND NOT EXISTS(SELECT 1 FROM bookings b WHERE b.group_id=? AND b.status='active' AND (b.date<? OR (b.date=? AND b.start<=?)))").bind(now,row.group_id,row.group_id,d.today,d.today,moscowMinutes()).run();
   if(!result.meta.changes)fail('Запись уже началась или отменена.',409);return response({ok:true});
  }
  if(body.action==='complain'){
   const p=details(body),kind=body.kind,message=text(body.text);
   if(!['general','broken','working'].includes(String(kind)))fail('Выберите тип обращения.');
   if(message.length>2000||/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(message)||(kind==='general'&&message.length<5))fail('Напишите обращение (5–2000 символов).');
   const machine=kind==='general'?null:await db.prepare('SELECT * FROM machines WHERE id=?').bind(Number(body.machineId)||0).first<Machine>();
   if(kind!=='general'&&!machine)fail('Выберите машинку или сушку.');
   const recent=await db.prepare('SELECT 1 FROM complaints WHERE user_id=? AND created_at>? LIMIT 1').bind(user.id,new Date(Date.now()-60000).toISOString()).first();if(recent)fail('Обращение уже отправлено. Подождите минуту перед следующим.',429);
   const id=crypto.randomUUID(),title=kind==='general'?'ОБРАЩЕНИЕ ЖИЛЬЦА':kind==='broken'?`ЖАЛОБА НА ${machine!.kind==='washer'?'МАШИНКУ':'СУШКУ'} №${machine!.id}`:`${machineLabel(machine!).toUpperCase()} СНОВА РАБОТАЕТ — сообщение жильца`;
   await db.batch([saveProfile(db,user,p),db.prepare('INSERT INTO complaints(id,user_id,name,username,surname,dorm,room,kind,machine_id,text,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(id,user.id,user.name,user.username,p.surname,p.dorm,p.room,String(kind),machine?.id??null,message,now),queueAdmins(db,'complaint:'+id,`${title}\n\n${contact(user)}\nФамилия: ${p.surname}\nОбщежитие: ${p.dorm}\nКомната: ${p.room}\n\n${message||'Без комментария'}\n\nСтатус техники меняет администратор.`)]);
   return response({ok:true,id});
  }
  if(!admin)fail('Только для администратора.',403);
  if(body.action==='residentBan'){
   const id=text(body.userId,20);
   if(id.startsWith('import:')||id.startsWith('manual:'))fail('У этого профиля нет Telegram ID. Обновите список и выберите Telegram-аккаунт пользователя.');
   if(!/^[1-9]\d{0,18}$/.test(id))fail('Некорректный Telegram ID. Обновите список пользователей.');
   if(typeof body.banned!=='boolean')fail('Неизвестное действие блокировки.');
   if(body.reason!==undefined&&body.reason!==null&&typeof body.reason!=='string')fail('Комментарий должен быть текстом.');
   const reason=String(body.reason??'').replace(/\r\n?/g,'\n').trim();
   if(reason.length>500)fail('Комментарий должен быть не длиннее 500 символов.');
   if(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(reason))fail('Уберите недопустимые управляющие символы из комментария.');
   if(id===user.id||body.banned&&await isAdmin(db,id))fail('Нельзя заблокировать себя или активного администратора.',403);
   if(!await db.prepare('SELECT 1 FROM residents WHERE user_id=?').bind(id).first())fail('Пользователь не найден.',404);
   const current=await db.prepare('SELECT active,revision FROM resident_bans WHERE user_id=?').bind(id).first<{active:number;revision:number}>();
   const cancelBookings=()=>db.prepare("UPDATE bookings SET status='cancelled',updated_at=? WHERE user_id=? AND date>=? AND status IN ('active','frozen') AND EXISTS(SELECT 1 FROM resident_bans WHERE user_id=? AND active=1) AND EXISTS(SELECT 1 FROM administrators WHERE user_id=? AND active=1)").bind(now,id,d.today,id,user.id);
   if(!!current?.active===body.banned){if(body.banned)await cancelBookings().run();return response({ok:true,unchanged:true});}
   if(body.revision!==(current?.revision||0))fail('Блокировка уже изменилась. Обновите список.',409);
   const eventId=crypto.randomUUID();
   await db.batch([
    db.prepare('INSERT INTO resident_ban_events(id,user_id,active,expected_revision,reason,actor_id,created_at) VALUES(?,?,?,?,?,?,?)').bind(eventId,id,body.banned?1:0,current?.revision||0,reason,user.id,now),
    db.prepare('INSERT INTO resident_bans(user_id,active,reason,actor_id,updated_at,revision) VALUES(?,?,?,?,?,1) ON CONFLICT(user_id) DO UPDATE SET active=excluded.active,reason=excluded.reason,actor_id=excluded.actor_id,updated_at=excluded.updated_at,revision=resident_bans.revision+1').bind(id,body.banned?1:0,reason,user.id,now),
    ...(body.banned?[cancelBookings()]:[]),
    ...(body.banned?[queue(db,'resident-ban:'+eventId,id,'Ваш профиль заблокирован.\n\nЕсли вы считаете, что это произошло по ошибке, напишите техническому администратору или пожалуйтесь председу вашего общежития.')]:[]),
   ]);
   return response({ok:true});
  }
  if(body.action==='adminBook'){
   const date=text(body.date,10),machineId=Number(body.machineId??1),p=details(body);
   if(!validDate(date)||date<d.today)fail('Выберите сегодняшнюю или будущую дату.');
   const machine=await db.prepare("SELECT * FROM machines WHERE id=? AND kind='washer'").bind(machineId).first<Machine>();
   if(!machine)fail('Выберите стиральную машину.');
   const slot=schedule(date,c.config).slots.find(s=>s.start===body.start);
   if(!slot)fail('Это время недоступно.');
   if(body.revision!==c.revision)fail('Расписание изменилось. Обновите выбранный день.',409);
   const id=crypto.randomUUID();
   const insert=(machineId:number,start:number,end:number,bookingId:string)=>db.prepare("INSERT INTO bookings(id,group_id,machine_id,date,start,end,user_id,name,username,surname,dorm,room,created_at,updated_at,config_revision,booked_by) VALUES(?,?,?,?,?,?,?,?,'',?,?,?,?,?,?,?)").bind(bookingId,id,machineId,date,start,end,'manual:'+id,p.surname,p.surname,p.dorm,p.room,now,now,c.revision,user.id);
   const statements=[insert(machineId,slot.start,slot.end,id)];
   if(body.dryer!==undefined&&body.dryer!==null){
    if(typeof body.dryer!=='object'||Array.isArray(body.dryer))fail('Выберите сушку.');
    const dryer=body.dryer as {machineId?:number;start?:number};
    const dryerMachine=await db.prepare("SELECT * FROM machines WHERE id=? AND kind='dryer'").bind(Number(dryer.machineId)||0).first<Machine>();
    if(!dryerMachine)fail('Выберите сушку.');
    if(dryerMachine.status!=='working')fail('Сушка отключена. Выберите работающую сушку.',409);
    const drying=schedule(date,c.config).slots.find(s=>s.start===dryer.start);
    if(!drying||drying.start<slot.end)fail('Сушка должна начинаться после окончания стирки.');
    statements.push(insert(dryerMachine.id,drying.start,drying.end,crypto.randomUUID()));
   }
   await db.batch(statements);
   return response({ok:true,id});
  }
  if(body.action==='adminContacts'){
   if(!Array.isArray(body.usernames)||body.usernames.length>20)fail('Укажите до 20 username администраторов.');
   const usernames=body.usernames.map(value=>text(value,33).replace(/^@/,'').toLowerCase());
   if(usernames.some(value=>! /^[a-z0-9_]{1,32}$/.test(value)))fail('Username содержит только латинские буквы, цифры и подчёркивание (до 32 символов).');
   const unique=[...new Set(usernames)];
   await db.batch([db.prepare('DELETE FROM administrator_contacts'),...unique.map((username,position)=>db.prepare('INSERT INTO administrator_contacts(username,position) VALUES(?,?)').bind(username,position))]);
   return response({ok:true});
  }
  if(body.action==='adminProfile'){
   const displayName=text(body.displayName,80);
   if(displayName.length<2||displayName.length>80||/[<>\x00-\x1f\x7f]/.test(displayName))fail('Укажите имя администратора (2–80 символов).');
   await db.prepare('UPDATE administrators SET display_name=? WHERE user_id=? AND active=1').bind(displayName,user.id).run();
   return response({ok:true});
  }
  if(body.action==='machineStatus'){
   const machine=await db.prepare('SELECT * FROM machines WHERE id=?').bind(Number(body.machineId)||0).first<Machine>();if(!machine)fail('Техника не найдена.');
   if(body.status!=='working'&&body.status!=='broken')fail('Неизвестный статус.');
   if(body.status===machine.status)return response({ok:true,unchanged:true});
   if(body.revision!==machine.revision)fail('Статус уже изменился. Обновите страницу.',409);
   const id=crypto.randomUUID(),broken=body.status==='broken';
   const reason=text(body.reason,500)||(broken?'Отключено администратором.':'Включено администратором.');if(reason.length>500)fail('Комментарий должен быть не длиннее 500 символов.');
   const statements=[db.prepare('INSERT INTO machine_events(id,machine_id,previous_status,status,expected_revision,actor_id,reason,created_at) VALUES(?,?,?,?,?,?,?,?)').bind(id,machine.id,machine.status,body.status,machine.revision,user.id,reason,now),db.prepare('UPDATE machines SET status=?,revision=revision+1 WHERE id=? AND revision=?').bind(body.status,machine.id,machine.revision)];
   if(broken){
    // Only reset charges already in effect for residents affected today or tomorrow.
    // A replacement booked after the outage starts its own seven-day wait.
    statements.push(db.prepare(`
     UPDATE bookings SET quota_exempt=1 WHERE id IN (
      SELECT id FROM booking_cooldowns WHERE available_at>? AND created_at<=?
       AND user_id IN(SELECT user_id FROM bookings WHERE machine_id=? AND status IN ('active','frozen') AND date BETWEEN ? AND ?)
     )
    `).bind(now,now,machine.id,d.today,d.tomorrow));
    statements.push(db.prepare("UPDATE bookings SET status='frozen',event_id=?,updated_at=? WHERE status='active' AND date>=? AND (machine_id=? OR (?='washer' AND group_id IN(SELECT group_id FROM bookings WHERE machine_id=? AND status='active' AND date>=?)))").bind(id,now,d.today,machine.id,machine.kind,machine.id,d.today));
   }
   statements.push(queueMachineNotice(db,(broken?'break:':'repair:')+id,machineNotice(machine,broken,d.today,d.tomorrow)));
   await db.batch(statements);return response({ok:true,eventId:id});
  }
  if(body.action==='restore'){
   const eventId=text(body.eventId,100),groupId=text(body.groupId,100);if(!eventId||!groupId)fail('Выберите замороженную запись.');
   const rows=(await db.prepare("SELECT b.*,m.kind FROM bookings b JOIN machines m ON m.id=b.machine_id WHERE group_id=? AND event_id=? AND b.status='frozen' ORDER BY CASE m.kind WHEN 'washer' THEN 0 ELSE 1 END").bind(groupId,eventId).all<Booking&{kind:string}>()).results;
   if(!rows.length)fail('Замороженная запись не найдена.',409);
   if(rows.some(b=>!schedule(b.date,c.config).slots.some(s=>s.start===b.start&&s.end===b.end)))fail('Расписание изменилось — восстановление невозможно.',409);
   await db.batch([...rows.map(b=>db.prepare("UPDATE bookings SET status='active',event_id=NULL,updated_at=?,config_revision=? WHERE id=? AND status='frozen' AND event_id=?").bind(now,c.revision,b.id,eventId)),...(rows[0].user_id.startsWith('manual:')?[]:[queue(db,'restore:'+eventId+':'+groupId,rows[0].user_id,`Запись восстановлена администратором:\n${rows.map(b=>`${b.kind==='washer'?'Машинка':'Сушка'} №${b.machine_id}, ${b.date} ${clock(b.start)}–${clock(b.end)}`).join('\n')}`)])]);
   return response({ok:true});
  }
  if(body.action==='resolveComplaint'){await db.prepare("UPDATE complaints SET status='resolved',resolved_by=?,resolved_at=? WHERE id=? AND status='open'").bind(user.id,now,text(body.id,100)).run();return response({ok:true});}
  if(body.action==='administrator'){
   if(!admin.founder)fail('Администраторов назначает владелец.',403);
   const id=text(body.userId,20);if(!/^[1-9]\d{0,18}$/.test(id)||typeof body.active!=='boolean')fail('Укажите Telegram ID и статус.');
   if(id===user.id||await db.prepare('SELECT 1 FROM administrators WHERE user_id=? AND founder=1').bind(id).first())fail('Нельзя отключить владельца.');
   await db.prepare('INSERT INTO administrators(user_id,active) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET active=excluded.active').bind(id,body.active?1:0).run();return response({ok:true});
  }
  if(body.action==='settings')fail('Общая пауза отключена. Меняйте статус нужной машинки отдельно.');
  fail('Неизвестное действие.');
 }catch(e){
  if(e instanceof InputError)return response({error:e.message},e.status);
  if(String(e).includes('resident_banned'))return response({error:'Запись и обращения для пользователя заблокированы. Сначала снимите бан.'},403);
  if(String(e).includes('protected_admin')||String(e).includes('admin_changed'))return response({error:'Действие недоступно: проверьте права администратора.'},403);
  if(String(e).includes('ban_revision'))return response({error:'Блокировка уже изменилась. Обновите список.'},409);
  if(String(e).includes('complaint_rate_limit'))return response({error:'Обращение уже отправлено. Подождите минуту перед следующим.'},429);
  const message=String(e);
  if(message.includes('booking_cooldown'))return response({error:'Бесплатная запись доступна через 7 суток после предыдущей записи.',code:'booking_cooldown'},409);
  const constraints:{[key:string]:string}={machine_broken:'Техника сломана. Выберите другую.',schedule_changed:'Расписание изменилось или запись приостановлена.',slot_started:'Это время уже началось или дата недоступна.',booking_conflict:'Время уже занято. Обновите расписание.',dryer_without_wash:'Для сушки нужна действующая стирка, которая закончится до начала сушки.',machine_revision:'Статус уже изменился. Обновите страницу.',UNIQUE:'Время уже занято или запись уже существует.'};
  for(const [code,error] of Object.entries(constraints))if(message.includes(code))return response({error},409);
  console.error('laundry_mutation_failed');return response({error:'Не удалось сохранить. Обновите страницу и проверьте результат.'},503);
 }
}
