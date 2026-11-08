import test from 'node:test';
import assert from 'node:assert/strict';
import {bufferApiRequest} from '../lib/request-body.ts';
test('API body is consumed before an early rejection without losing headers, URL or JSON',async()=>{
 const raw=JSON.stringify({text:'Проверка'}),request=new Request('http://test/api/app?date=2026-10-31',{method:'POST',headers:{'Content-Type':'application/json','x-telegram-init-data':'fictional'},body:raw});
 const buffered=await bufferApiRequest(request);assert.equal(request.bodyUsed,true);assert.ok(buffered instanceof Request);assert.equal(buffered.url,request.url);assert.equal(buffered.headers.get('x-telegram-init-data'),'fictional');assert.equal(await buffered.text(),raw);
});
test('API buffering enforces byte limits and leaves bodyless reads unchanged',async()=>{
 const get=new Request('http://test/api/app');assert.equal(await bufferApiRequest(get),get);
 const big=new Request('http://test/api/app',{method:'POST',body:'я'.repeat(9000)});assert.equal((await bufferApiRequest(big)).status,413);
 const exact=new Request('http://test/api/app',{method:'POST',body:'x'.repeat(16384)});assert.equal((await (await bufferApiRequest(exact)).text()).length,16384);
});
