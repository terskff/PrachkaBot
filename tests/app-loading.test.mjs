import test from 'node:test';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {loadSchedule, waitForTelegram, notifySuccess, SCHEDULE_ERROR} from '../lib/app-loading.ts';
import {createLoadDiagnostics, sanitizeLoadReport, sendLoadReport} from '../lib/load-diagnostics.ts';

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
  return {result: await loadSchedule({diagnostics, signal, validate, sdkTimeoutMs: 25, requestTimeoutMs: 25, ...options}), diagnostics};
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
  const promise = run({sdkTimeoutMs: 100});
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

test('two hung reads are aborted, then a new manual attempt can recover', async () => {
  browser();
  const signals = [];
  globalThis.fetch = (_, options) => {signals.push(options.signal); return new Promise(() => {});};
  const diagnostics = createLoadDiagnostics();
  await assert.rejects(run({diagnostics}), {message: SCHEDULE_ERROR});
  assert.equal(signals.length, 2);
  assert.ok(signals.every(signal => signal.aborted));
  assert.equal(diagnostics.snapshot().events.filter(e => e.event === 'request_timeout').length, 2);
  globalThis.fetch = async () => Response.json(data);
  assert.deepEqual((await run()).result, data);
});

test('deadline includes a response body that never finishes', async () => {
  browser();
  let calls = 0;
  globalThis.fetch = async () => {calls++; return {ok: true, json: () => new Promise(() => {})};};
  await assert.rejects(run(), {message: SCHEDULE_ERROR});
  assert.equal(calls, 2);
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
