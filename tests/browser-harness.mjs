import {createRequire} from 'node:module';
import {readFileSync,readdirSync,mkdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {homedir} from 'node:os';
import {Miniflare} from 'miniflare';
import {signedSession} from '../scripts/local-runtime.mjs';
export async function browserFixture(){
 let require=createRequire(process.env.PLAYWRIGHT_PACKAGE||import.meta.url),chromium;
 try{({chromium}=require('playwright'));}catch{require=createRequire(join(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright/package.json'));({chromium}=require('playwright'));}
 const chrome=process.env.CHROME_PATH||(existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')?'C:/Program Files/Google/Chrome/Application/chrome.exe':undefined);
 const token='isolated-browser-token';
 const mf=new Miniflare({modules:[{type:'ESModule',path:'dist/server/index.js'},...readdirSync('dist/server',{recursive:true}).filter(p=>p.endsWith('.js')&&p!=='index.js').map(path=>({type:'ESModule',path:'dist/server/'+path}))],modulesRoot:'dist/server',compatibilityDate:'2026-05-15',compatibilityFlags:['nodejs_compat'],assets:{directory:'dist/client',routerConfig:{has_user_worker:true}},d1Databases:{DB:'browser-fixture'},bindings:{TELEGRAM_BOT_TOKEN:token},outboundService:()=>new Response('External traffic disabled',{status:503})});
 const db=await mf.getD1Database('DB');
 for(const name of readdirSync('drizzle').filter(n=>n.endsWith('.sql')).sort())for(const sql of readFileSync('drizzle/'+name,'utf8').split('--> statement-breakpoint'))if(sql.trim())await db.prepare(sql.trim()).run();
 await db.prepare("INSERT INTO administrators(user_id,founder) VALUES('990001',1)").run();
 const origin=String(await mf.ready).replace(/\/$/,'');
 const browser=await chromium.launch({headless:true,...(chrome?{executablePath:chrome}:{})});const errors=[];
 async function pageFor(id=990002,width=1280,options={}){
  const context=await browser.newContext({viewport:{width,height:960}});const page=await context.newPage();
  page.on('pageerror',e=>errors.push(e.message));
  const sdk=`window.Telegram={WebApp:{initData:${JSON.stringify(signedSession(id,'verified_user',token))},ready(){},expand(){},setHeaderColor(){},setBackgroundColor(){},HapticFeedback:{notificationOccurred(){}}}};`;
  await page.route('https://telegram.org/**',options.sdk|| (r=>r.fulfill({contentType:'text/javascript',body:sdk})));
  return {page,context};
 }
 mkdirSync('outputs/verification',{recursive:true});
 return {mf,db,origin,browser,errors,pageFor,close:async()=>{await browser.close();await mf.dispose();}};
}
