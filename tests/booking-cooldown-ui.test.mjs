import assert from 'node:assert/strict';
import {browserFixture} from './browser-harness.mjs';
import {defaults,dates,schedule,moscowMinutes} from '../lib/schedule.ts';

const fixture=await browserFixture();
try{
 const id=990012;
 const now=new Date();
 const days=dates(now);
 const date=moscowMinutes(now)<480?days.today:days.tomorrow;
 const slot=schedule(date,defaults).slots[0];
 const createdAt=new Date(now.getTime()-(4*86400+7*3600+26*60+18)*1000).toISOString();
 await fixture.db.prepare('INSERT INTO settings VALUES(1,?,1)').bind(JSON.stringify(defaults)).run();
 await fixture.db.prepare("INSERT INTO bookings(id,group_id,machine_id,date,start,end,user_id,name,surname,dorm,room,created_at) VALUES('timer-demo','timer-demo',1,?,?,?,?,'Тестовый жилец','Иванов','14','502',?)").bind(date,slot.start,slot.end,String(id),createdAt).run();
 await fixture.db.prepare("UPDATE bookings SET date=date('now','+3 hours','-4 days') WHERE id='timer-demo'").run();

 const {page}=await fixture.pageFor(id,390);
 await page.goto(fixture.origin);
 const dialog=page.getByRole('dialog',{name:'До бесплатной записи'});
 await dialog.waitFor();
 assert.equal(await dialog.getByRole('link',{name:'Записаться за 100 ₽'}).getAttribute('href'),'https://t.me/tersk_off');
 await dialog.getByText('Платной записью вы поддержите меня как автора',{exact:true}).waitFor();
 await dialog.getByText('Запись на любой свободный день и любое свободное время. Запись оформляется через личное сообщение.',{exact:true}).waitFor();
 const timer=dialog.getByRole('timer');
 const value=await timer.innerText();
 await page.waitForFunction(previous=>document.querySelector('.cooldown-timer')?.innerText!==previous,value);
 await page.screenshot({path:'outputs/verification/cooldown-mobile.png'});
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await page.setViewportSize({width:320,height:640});
 assert.equal(await dialog.evaluate(node=>node.scrollWidth>node.clientWidth),false);
 await dialog.getByRole('button',{name:'Закрыть'}).click();
 const banner=page.getByRole('button',{name:/До бесплатной записи/});
 await banner.waitFor();
 assert.equal(await dialog.isVisible(),false);
 await banner.click();await dialog.waitFor();await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
 await page.reload();await dialog.waitFor();

 const guest=await fixture.pageFor(990013,390);
 await guest.page.goto(fixture.origin);await guest.page.getByRole('heading',{name:'Запись на стирку'}).waitFor();
 assert.equal(await guest.page.getByRole('button',{name:/До бесплатной записи/}).count(),0);
 const offer=guest.page.getByRole('link',{name:/Платная запись на любое свободное время/});
 await offer.waitFor();
 assert.equal(await offer.getAttribute('href'),'https://t.me/tersk_off');
 assert.match(await offer.innerText(),/Стоимость: 100 рублей/);
 assert.equal(await guest.page.locator('.page-heading + .paid-booking-offer').count(),1);

 await fixture.db.prepare("INSERT INTO bookings(id,group_id,machine_id,date,start,end,user_id,name,surname,dorm,room,created_at) VALUES('current-demo','current-demo',1,?,?,?,'990013','Тестовый жилец','Иванов','14','502',?)").bind(date,slot.start,slot.end,new Date().toISOString()).run();
 await guest.page.reload();
 const guestDialog=guest.page.getByRole('dialog',{name:'До бесплатной записи'});
 await guestDialog.getByRole('button',{name:'Закрыть'}).click();
 await guest.page.getByRole('heading',{name:'Моя запись'}).waitFor();
 assert.equal(await offer.count(),0);
 await guest.page.getByRole('button',{name:'Отменить запись',exact:true}).click();
 await guest.page.getByRole('button',{name:'Да, отменить',exact:true}).click();
 await offer.waitFor();

 const expiring=await fixture.pageFor(id,390);
 await expiring.page.route('**/api/app',async route=>{
  const upstream=await route.fetch();
  const data=await upstream.json();
  data.bookingAvailableAt=new Date(data.serverNow+2500).toISOString();
  await route.fulfill({response:upstream,json:data});
 });
 await expiring.page.goto(fixture.origin);
 const expiringDialog=expiring.page.getByRole('dialog',{name:'До бесплатной записи'});
 await expiringDialog.waitFor();await expiringDialog.waitFor({state:'hidden',timeout:6000});
 assert.equal(await expiring.page.getByRole('button',{name:/До бесплатной записи/}).count(),0);
 assert.deepEqual(fixture.errors,[]);
 console.log('Cooldown UI: personal timer, dismiss/reopen, Telegram link, expiry and mobile layout passed.');
}finally{await fixture.close();}
