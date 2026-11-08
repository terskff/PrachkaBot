import assert from 'node:assert/strict';
import {browserFixture} from './browser-harness.mjs';
const f=await browserFixture();
try{
 const slow=await f.pageFor(990002,390,{sdk:async r=>{await new Promise(resolve=>setTimeout(resolve,600));await r.fulfill({contentType:'text/javascript',body:'window.Telegram={WebApp:{initData:"",ready(){throw Error("unsupported")},expand(){},setHeaderColor(){},setBackgroundColor(){}}};'});}});
 await slow.page.goto(f.origin);await slow.page.locator('.time-grid').waitFor();assert.equal(await slow.page.locator('#laundry-boot-error').count(),0);await slow.context.close();
 const malformed=await f.pageFor();let broken=true;
 await malformed.page.route('**/api/app',r=>broken?r.fulfill({contentType:'application/json',body:'{}'}):r.continue());await malformed.page.goto(f.origin);await malformed.page.getByRole('alert').waitFor();assert.equal(await malformed.page.locator('.loading-local').count(),0);
 broken=false;await malformed.page.getByRole('button',{name:'Повторить загрузку',exact:true}).click();await malformed.page.locator('.time-grid').waitFor();await malformed.context.close();
 const chunks=await f.pageFor();await chunks.page.route('**/*.js',r=>r.abort());await chunks.page.goto(f.origin);await chunks.page.locator('#laundry-boot-error').waitFor({timeout:18000});await chunks.page.screenshot({path:'outputs/verification/boot-fallback.jpg'});await chunks.context.close();
 assert.deepEqual(f.errors,[]);console.log('Browser loading: delayed SDK, optional SDK exception, malformed API recovery, missing-chunk fallback — passed.');
}finally{await f.close();}
