import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {loadSchedule, waitForTelegram, notifySuccess, SCHEDULE_ERROR, SCHEDULE_TIMEOUT_ERROR} from '../lib/app-loading.ts';
import {createLoadDiagnostics, sanitizeLoadReport, sendLoadReport} from '../lib/load-diagnostics.ts';
import {isData} from '../lib/app-data.ts';
import {defaults, schedule} from '../lib/schedule.ts';
import {bootGuard} from '../lib/boot-guard.ts';
import {runInNewContext} from 'node:vm';

test('pre-React guard reports failed modules without leaking URLs or error text', () => {
  const listeners={}, reports=[],nodes=[];let now=0,timeout;
  const scope={Date:{now:()=>now},Math,JSON,URL,location:{href:'https://example.com/'},setTimeout:fn=>(timeout=fn,1),clearTimeout(){},
    window:{addEventListener:(name,fn)=>listeners[name]=fn,removeEventListener(){}},
    document:{getElementById:()=>null,createElement:()=>({style:{},setAttribute(){},appendChild(){}}),body:{appendChild:node=>nodes.push(node)}},
    XMLHttpRequest:class {open(){}setRequestHeader(){}send(body){reports.push(JSON.parse(body));}}};
  runInNewContext(bootGuard,scope);
  listeners.error({target:{tagName:'SCRIPT',src:'https://example.com/_next/static/chunks/framework-AbCd1234.js?secret=private'}});
  listeners.unhandledrejection({reason:{name:'TypeError',message:'Importing a module script failed. private-data'}});
  now=15001;timeout();
  assert.equal(nodes.length,1);assert.equal(reports.length,1);
  assert.ok(sanitizeLoadReport(reports[0]));
  assert.equal(reports[0].events[0].asset,'framework-AbCd1234.js');
  assert.equal(reports[0].events[1].cause,'module_fetch');
  assert.equal(JSON.stringify(reports).includes('private'),false);
  assert.equal(JSON.stringify(reports).includes('https:'),false);
});

const validate = value => value?.days?.length === 2;
const data = {days: ['today', 'tomorrow']};
const app = () => ({initData: 'signed-test-data', ready(){}, expand(){}, setHeaderColor(){}, setBackgroundColor(){}});
function browser(sdk = app()) {
  globalThis.window = {Telegram: sdk ? {WebApp: sdk} : undefined};
  const scripts = [];
  globalThis.document = {
    createElement() { return {removed: false, remove(){this.removed = true;}}; },
    head: {appendChild(script) { scripts.push(script); }},
  };
  return scripts;
}
async function run(options = {}) {
  const diagnostics = createLoadDiagnostics();
  const signal = new AbortController().signal;
  return {result: await loadSchedule({diagnostics, signal, validate, sdkTimeoutMs: 25, requestTimeoutMs: 75, ...options}), diagnostics};
}
const originalFetch = globalThis.fetch;
test.after(() => {globalThis.fetch = originalFetch; delete globalThis.window; delete globalThis.document;});

test('delayed SDK gates the first authenticated request and does not block the interface', async () => {
  const scripts = browser(null);
  let calls = 0;
  globalThis.fetch = async (url, options) => {
    calls++;
    assert.equal(url, '/api/app');
    assert.equal(options.headers['x-telegram-init-data'], 'signed-test-data');
    return Response.json(data);
  };
  // The first Response.json initializes Node's HTTP client; do not time that
  // cold start with the tiny deadlines used by the explicit timeout tests.
  const promise = run({sdkTimeoutMs: 100, requestTimeoutMs: 1000});
  await delay(5);
  assert.equal(calls, 0);
  assert.equal(scripts[0].async, true);
  window.Telegram = {WebApp: app()};
  scripts[0].onload();
  const loaded = await promise;
  assert.deepEqual(loaded.result, data);
  assert.equal(calls, 1);
  assert.deepEqual(loaded.diagnostics.snapshot().events.map(e => e.event), ['sdk_wait','sdk_ready','request_sent','request_ok']);
});

test('SDK failure stops requests and a manual retry can load a new script', async () => {
  const scripts = browser(null);
  let requests = 0;
  globalThis.fetch = async () => {requests++; return Response.json(data);};
  const failed = assert.rejects(run(), /Не удалось загрузить Telegram/);
  scripts[0].onerror();
  await failed;
  assert.equal(requests, 0);
  assert.equal(scripts[0].removed, true);
  const retry = run();
  assert.equal(scripts.length, 2);
  window.Telegram = {WebApp: app()}; scripts[1].onload();
  assert.deepEqual((await retry).result, data);
});

test('hung SDK times out and leaves no unauthenticated schedule request', async () => {
  const scripts = browser(null);
  let calls = 0;
  globalThis.fetch = async () => {calls++; return Response.json(data);};
  const diagnostics = createLoadDiagnostics();
  await assert.rejects(run({diagnostics}), /Не удалось загрузить Telegram/);
  assert.equal(calls, 0);
  assert.equal(scripts[0].removed, true);
  assert.ok(diagnostics.snapshot().events.some(e => e.event === 'sdk_timeout'));
});

test('all optional SDK setup failures and haptic failure leave successful operations intact', async () => {
  const broken = app();
  for (const method of ['ready','expand','setHeaderColor','setBackgroundColor']) broken[method] = () => {throw new Error('private detail');};
  broken.HapticFeedback = {notificationOccurred(){throw new Error('private detail');}};
  browser(broken);
  globalThis.fetch = async () => Response.json(data);
  const {result, diagnostics} = await run();
  notifySuccess(diagnostics);
  assert.deepEqual(result, data);
  assert.equal(diagnostics.snapshot().events.filter(e => e.event === 'sdk_setup_failed').length, 5);
  assert.ok(!JSON.stringify(diagnostics.snapshot()).includes('private detail'));
});

test('a hung read exhausts the single budget, then manual retry can recover', async () => {
  browser();
  const signals = [];
  globalThis.fetch = (_, options) => {signals.push(options.signal); return new Promise(() => {});};
  const diagnostics = createLoadDiagnostics();
  await assert.rejects(run({diagnostics}), {message: SCHEDULE_TIMEOUT_ERROR});
  assert.equal(signals.length, 1);
  assert.ok(signals.every(signal => signal.aborted));
  assert.equal(diagnostics.snapshot().events.filter(e => e.event === 'request_timeout').length, 1);
  globalThis.fetch = async () => Response.json(data);
  assert.deepEqual((await run()).result, data);
});

test('deadline includes a response body that never finishes', async () => {
  browser();
  let calls = 0;
  globalThis.fetch = async () => {calls++; return {ok: true, json: () => new Promise(() => {})};};
  await assert.rejects(run(), {message: SCHEDULE_TIMEOUT_ERROR});
  assert.equal(calls, 1);
});

test('one transient error is retried and slower successful reads remain successful', async () => {
  browser();
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if (calls === 1) return new Response('temporary', {status: 503});
    await delay(8);
    return Response.json(data);
  };
  assert.deepEqual((await run()).result, data);
  assert.equal(calls, 2);
});

test('authentication errors preserve the server message and are not retried', async () => {
  browser();
  let calls = 0;
  globalThis.fetch = async () => {calls++; return Response.json({error:'Сессия истекла.'}, {status:401});};
  await assert.rejects(run(), /Сессия истекла/);
  assert.equal(calls, 1);
});

test('network failure and malformed payloads have only one retry', async () => {
  browser();
  for (const response of [() => {throw new TypeError('Network');}, () => new Response('<html>'), () => Response.json({})]) {
    let calls = 0;
    globalThis.fetch = async () => {calls++; return response();};
    await assert.rejects(run(), {message:SCHEDULE_ERROR});
    assert.equal(calls, 2);
  }
});

test('unmount cancellation aborts an active read without retrying', async () => {
  browser();
  const controller = new AbortController();
  let calls = 0;
  let requestSignal;
  globalThis.fetch = (_, options) => {calls++; requestSignal = options.signal; return new Promise(() => {});};
  const rejected = assert.rejects(run({signal:controller.signal, requestTimeoutMs:1000}), {name:'AbortError'});
  await delay(5); controller.abort(); await rejected;
  assert.equal(calls, 1);
  assert.equal(requestSignal.aborted, true);
});

test('concurrent SDK waiters share the download', async () => {
  const scripts = browser(null);
  const first = waitForTelegram(100), second = waitForTelegram(100);
  assert.equal(scripts.length, 1);
  window.Telegram = {WebApp: app()}; scripts[0].onload();
  assert.equal(await first, await second);
});

test('diagnostics are bounded and whitelist away all supplied personal fields', () => {
  const diagnostics = createLoadDiagnostics();
  for(let i=0;i<50;i++) diagnostics.record('request_sent', {attempt:1});
  const report = diagnostics.snapshot();
  assert.equal(report.events.length, 40);
  const clean = sanitizeLoadReport({...report, initData:'sensitive', surname:'Private', events:report.events.map(e => ({...e, message:'sensitive', room:'502'}))});
  assert.deepEqual(clean, report);
  for (const input of [{...report,id:'sensitive'}, {...report,events:[{event:'sensitive',elapsedMs:0}]}, {...report,events:[{event:'sdk_ready',elapsedMs:0,status:999}]}, {...report,events:Array(41).fill(report.events[0])}]) assert.equal(sanitizeLoadReport(input), null);
});

test('diagnostics transport failure cannot break loading', async () => {
  globalThis.fetch = async (url, options) => {assert.equal(url,'/api/diagnostics');assert.equal(options.credentials,'omit');throw new TypeError('Offline');};
  await sendLoadReport(createLoadDiagnostics().snapshot());
});

test('SDK delay and hung API share a single total deadline', async () => {
  const scripts = browser(null);
  globalThis.fetch = () => new Promise(() => {});
  const start = performance.now();
  const failed = assert.rejects(run({sdkTimeoutMs:200, requestTimeoutMs:100}), {message:SCHEDULE_TIMEOUT_ERROR});
  await delay(60); window.Telegram = {WebApp:app()}; scripts[0].onload();
  await failed;
  const elapsed = performance.now() - start;
  assert.ok(elapsed >= 90 && elapsed < 150, `elapsed ${elapsed}`);
});

test('a retry uses only the remaining total budget', async () => {
  browser(); let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    if(calls === 1) {await delay(60); return new Response('temporary',{status:503});}
    return new Promise(() => {});
  };
  const start = performance.now();
  await assert.rejects(run({requestTimeoutMs:100}), {message:SCHEDULE_TIMEOUT_ERROR});
  assert.equal(calls,2);
  assert.ok(performance.now()-start < 150);
});

test('diagnostic record exceptions do not prevent a successful schedule', async () => {
  browser(); globalThis.fetch = async () => Response.json(data);
  const diagnostics = {record(){throw Error('telemetry');},snapshot(){throw Error('telemetry');}};
  assert.deepEqual((await run({diagnostics})).result,data);
});

test('missing and throwing crypto APIs leave diagnostic UUIDs valid', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis,'crypto');
  try {
    for(const crypto of [undefined, {}, {randomUUID(){throw Error('unsupported');},getRandomValues(){throw Error('unsupported');}}]) {
      Object.defineProperty(globalThis,'crypto',{value:crypto,configurable:true});
      const diagnostics = createLoadDiagnostics();diagnostics.record('ui_started');
      assert.ok(sanitizeLoadReport(diagnostics.snapshot()));
    }
  } finally {Object.defineProperty(globalThis,'crypto',descriptor);}
});

test('malformed schedule payloads cannot reach rendering or loop in schedule', () => {
  const good = {today:'2026-10-01',tomorrow:'2026-10-02',nowMinutes:123,config:defaults,revision:1,
    days:[{date:'2026-10-01',...schedule('2026-10-01',defaults)},{date:'2026-10-02',...schedule('2026-10-02',defaults)}],
    user:null,admin:false,mine:[],occupied:[]};
  assert.equal(isData(good),true);
  for(const bad of [null,{}, {...good,days:[]}, {...good,config:{duration:50}}, {...good,config:{...defaults,duration:0}},
    {...good,today:'invalid'}, {...good,occupied:[{date:'invalid',start:0,end:5}]},
    {...good,days:[{...good.days[0],slots:[{start:NaN,end:1}]},good.days[1]]}]) assert.equal(isData(bad),false);
  assert.throws(()=>schedule('2026-10-01',{...defaults,duration:0}),/Invalid schedule/);
});
