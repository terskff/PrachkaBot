import assert from 'node:assert/strict';
import {browserFixture} from './browser-harness.mjs';
const f=await browserFixture();
try{
 const data=await (await f.mf.dispatchFetch('http://local/api/app')).json();
 data.user=null;data.admin=false;data.founder=false;data.mine=[];
 data.machines=data.machines.map(m=>({...m,status:[3,4].includes(m.id)?'working':'broken'}));
 data.occupied=data.days[0].slots.flatMap(s=>[{machine_id:3,date:data.today,...s,surname:'Тестов'},{machine_id:4,date:data.today,start:s.end,end:s.end+50,surname:'Тестов'}]);
 const {page}=await f.pageFor(990002,390);
 await page.route('**/api/app',r=>r.fulfill({contentType:'application/json',body:JSON.stringify(data)}));
 await page.goto(f.origin);await page.locator('.time-grid').waitFor();
 assert.match(await page.locator('.time-panel-heading').innerText(),/МАШИНКА №3/);
 await page.getByRole('button',{name:/2 Сушка/}).click();
 assert.match(await page.locator('.time-panel-heading').innerText(),/СУШКА №4/);
 const late=page.getByRole('button',{name:/23:00–23:50, занято/});await late.waitFor();await late.click();
 await page.getByRole('dialog').getByText('Тестов',{exact:true}).waitFor();
 await page.screenshot({path:'outputs/verification/full-day-dryer.jpg'});await page.getByRole('button',{name:'Закрыть',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'Подтвердить запись',exact:true}).count(),0);
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
 assert.deepEqual(f.errors,[]);console.log('Fully occupied day: working washer 3 selected; dryer 4 schedule and late reservation viewable without creating a new booking.');
}finally{await f.close();}
