import assert from 'node:assert/strict';
import {browserFixture} from './browser-harness.mjs';
const f=await browserFixture();
try{
 const {page:resident}=await f.pageFor(990002,390);await resident.goto(f.origin);await resident.locator('.time-panel-heading').waitFor();
 const data=await (await f.mf.dispatchFetch('http://local/api/app')).json();
 async function chooseWash(){
  if(data.nowMinutes>=480)await resident.getByRole('button',{name:/Завтра/}).click();
  await resident.locator('.time-slot:not([disabled]):not(.slot-occupied)').first().click();await resident.getByRole('button',{name:'Только стирка',exact:true}).click();
 }
 await chooseWash();
 for(const [name,value] of [['Фамилия','Блокируемый'],['Общежитие','14а'],['Комната','308']])await resident.getByRole('textbox',{name,exact:true}).fill(value);
 await resident.getByRole('button',{name:'Подтвердить запись',exact:true}).click();await resident.getByRole('heading',{name:'Моя запись',exact:true}).waitFor();
 const before=(await f.db.prepare('SELECT * FROM bookings').all()).results;
 const {page:admin}=await f.pageFor(990001,390);await admin.goto(f.origin);await admin.locator('.time-panel-heading').waitFor();
 await admin.getByRole('button',{name:'Управление',exact:true}).click();await admin.getByRole('tab',{name:'Пользователи',exact:true}).click();
 await f.db.prepare("INSERT INTO residents(user_id,name,surname,updated_at) VALUES('import:old-id','Архив','Блокируемый','now')").run();
 await admin.getByRole('textbox',{name:'Поиск пользователя',exact:true}).fill('БЛОКИРУЕМЫЙ');
 await admin.getByText('Найдено: 1',{exact:true}).waitFor();
 await admin.getByRole('button',{name:'Заблокировать 990002',exact:true}).click();
 await admin.getByRole('dialog').getByText(/Telegram ID: 990002/).waitFor();
 const comment='Нарушение правил\nПовторное нарушение';await admin.getByRole('textbox',{name:'Комментарий (только для администраторов)',exact:true}).fill(comment);
 let failOnce=true;await admin.route('**/api/app',route=>{if(route.request().method()==='POST'&&route.request().postDataJSON()?.action==='residentBan'&&failOnce){failOnce=false;return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'Тестовая ошибка сохранения.'})});}return route.continue();});
 await admin.getByRole('button',{name:'Подтвердить бан',exact:true}).click();await admin.getByRole('dialog').getByRole('alert').getByText('Тестовая ошибка сохранения.',{exact:true}).waitFor();
 assert.equal(await admin.getByRole('textbox',{name:'Комментарий (только для администраторов)',exact:true}).inputValue(),comment);
 await admin.getByRole('button',{name:'Подтвердить бан',exact:true}).click();
 await admin.getByText('Пользователь заблокирован. Его будущие записи отменены.',{exact:true}).waitFor();await admin.getByRole('button',{name:'Разбанить 990002',exact:true}).waitFor();
 const cancelled=(await f.db.prepare('SELECT * FROM bookings').all()).results;assert.equal(cancelled.length,before.length);assert.ok(cancelled.every(b=>b.status==='cancelled'));
 await admin.screenshot({path:'outputs/verification/resident-bans-mobile.jpg',fullPage:true});assert.ok(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await admin.setViewportSize({width:320,height:900});assert.ok(await admin.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 await resident.reload();await resident.getByText(/Запись и обращения для вас заблокированы администратором/).waitFor();assert.equal(await resident.getByRole('heading',{name:'Моя запись',exact:true}).count(),0);
 await chooseWash();assert.equal(await resident.getByRole('button',{name:'Подтвердить запись',exact:true}).isDisabled(),true);
 await resident.getByRole('button',{name:'Пожаловаться',exact:true}).click();assert.equal(await resident.getByRole('button',{name:'Отправить сообщение о технике',exact:true}).isDisabled(),true);
 await resident.getByRole('button',{name:'Записаться',exact:true}).click();
 await admin.getByRole('button',{name:'Показать заблокированных',exact:true}).click();await admin.getByRole('button',{name:'Разбанить 990002',exact:true}).click();await admin.getByRole('button',{name:'Подтвердить разбан',exact:true}).click();await admin.getByText('Бан снят.',{exact:true}).waitFor();
 await resident.reload();await resident.locator('.time-panel-heading').waitFor();assert.equal(await resident.getByText(/Запись и обращения для вас заблокированы администратором/).count(),0);
 await chooseWash();await resident.getByRole('button',{name:'Подтвердить запись',exact:true}).click();await resident.getByRole('heading',{name:'Моя запись',exact:true}).waitFor();
 assert.deepEqual(f.errors,[]);console.log('Browser bans: admin-only search/confirm/ban/unban; resident booking+complaints blocked; multiline comment accepted, failed form preserves input, existing booking cancelled; rebooking after unban; mobile 390/320 passed.');
}finally{await f.close();}
