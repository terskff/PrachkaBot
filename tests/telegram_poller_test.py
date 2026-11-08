import importlib.util
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch

SOURCE = Path(__file__).resolve().parent.parent / 'scripts' / 'telegram-poller.py'
spec = importlib.util.spec_from_file_location('telegram_poller', SOURCE)
poller = importlib.util.module_from_spec(spec)
spec.loader.exec_module(poller)


def update(number, user=101):
    return {'update_id': number, 'message': {'chat': {'id': user, 'type': 'private'},
            'from': {'id': user, 'is_bot': False}, 'text': '/start'}}


class TelegramQueueTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='.bot-test-', dir=SOURCE.parent.parent / 'tests')
        self.root = Path(self.temp.name)
        self.offset = self.root / 'offset'
        self.offset.write_text('40')
        self.path = self.root / 'queue.sqlite3'
        self.queue = poller.Queue(self.path, self.offset)
        self.now = 1000
        self.calls = []

    def test_profile_survives_restart_and_is_sent_to_registration(self):
        payload=update(41)
        payload['message']['from'].update(first_name='Иван',last_name='Тестов',username='actual_username')
        self.queue.ingest([payload],self.now)
        self.queue.close()
        self.queue=poller.Queue(self.path,self.offset)
        self.assertTrue(self.send())
        registrations=[body for url,body,kwargs in self.calls if url==poller.LOCAL_URL and kwargs.get('method')!='GET']
        self.assertEqual(registrations[0]['message']['from']['username'],'actual_username')
        self.assertEqual(registrations[0]['message']['from']['first_name'],'Иван')

    def tearDown(self):
        self.queue.close()
        self.temp.cleanup()

    def request(self, url, data, headers=None, **kwargs):
        self.calls.append((url, data, kwargs))
        if kwargs.get('method') == 'GET': return {'ok': True, 'protocol': 'queue-v1'}
        if url == poller.LOCAL_URL: return {'ok': True, 'registered': True}
        return {'ok': True, 'result': {}}

    def send(self, request=None):
        return poller.send_one(self.queue, 'test-token', 'test-secret', 'https://example.com',
                               request=request or self.request, clock=lambda: self.now)

    def test_batch_commit_and_deduplication(self):
        self.assertEqual(self.queue.ingest([update(40), update(41, 102)]), 42)
        self.queue.ingest([update(40), update(41, 102)])
        self.assertEqual(self.queue.counts(), {'pending': 2})
        self.send(); self.send()
        self.queue.ingest([update(40)])
        self.assertFalse(self.send())
        self.assertEqual(self.queue.counts(), {'sent': 2})
        self.assertEqual(len([c for c in self.calls if c[0].endswith('/sendMessage')]), 2)

    def test_invalid_batch_rolls_back_tasks_and_cursor(self):
        with self.assertRaises(ValueError): self.queue.ingest([update(40), {'update_id': 'bad'}])
        self.assertEqual(self.queue.offset(), 40)
        self.assertEqual(self.queue.counts(), {})

    def test_ignored_updates_are_durable_without_personal_payload(self):
        self.queue.ingest([{'update_id': 40, 'message': {'text': 'private text'}}, {'update_id': 41, 'message': []}])
        self.assertEqual(self.queue.counts(), {'ignored': 2})
        self.assertEqual(self.queue.offset(), 42)
        self.assertIsNone(self.queue.db.execute('SELECT chat_id FROM updates LIMIT 1').fetchone()[0])

    def test_legacy_offset_is_imported_once_and_mirror_failure_is_safe(self):
        def receive(url, data, **kwargs):
            self.assertEqual(data['offset'], 40)
            return {'ok': True, 'result': [update(40)]}
        with patch.object(poller, 'save_offset', side_effect=OSError('disk')):
            with self.assertRaises(OSError): poller.poll_once(self.queue, 'token', receive, self.offset)
        self.assertEqual(self.offset.read_text(), '40')
        self.queue.close(); self.queue = poller.Queue(self.path, self.offset)
        self.assertEqual(self.queue.offset(), 41)
        self.assertEqual(self.queue.counts(), {'pending': 1})
        def acknowledge(url, data, **kwargs):
            self.assertEqual(data['offset'], 41)
            self.assertEqual(self.queue.counts(), {'pending': 1})
            return {'ok': True, 'result': []}
        poller.poll_once(self.queue, 'token', acknowledge, self.offset)
        self.assertEqual(self.offset.read_text(), '41')

    def test_failed_sql_commit_does_not_advance_offset_file(self):
        with patch.object(self.queue, 'ingest', side_effect=sqlite3.OperationalError('disk full')):
            with self.assertRaises(sqlite3.Error):
                poller.poll_once(self.queue, 'token', lambda *a, **k: {'ok': True, 'result': [update(40)]}, self.offset)
        self.assertEqual(self.offset.read_text(), '40')

    def test_400_and_403_do_not_block_other_users(self):
        for status in [400, 403]:
            first = status
            self.queue.ingest([update(first, 101), update(first + 1, 102)])
            def request(url, data, *args, **kwargs):
                if url.endswith('/sendMessage') and data['chat_id'] == 101:
                    raise poller.ApiError('http', status)
                return self.request(url, data, *args, **kwargs)
            self.assertTrue(self.send(request)); self.assertTrue(self.send(request))
        self.assertEqual(self.queue.counts(), {'dead': 2, 'sent': 2})

    def test_network_failure_and_5xx_are_delayed_not_head_of_line(self):
        for error in [poller.ApiError('timeout'), poller.ApiError('transport'), poller.ApiError('http', 503)]:
            self.queue.ingest([update(self.now, 101), update(self.now + 1, 102)])
            def request(url, data, *args, **kwargs):
                if url.endswith('/sendMessage') and data['chat_id'] == 101: raise error
                return self.request(url, data, *args, **kwargs)
            self.send(request)
            self.assertTrue(self.send(request))
            self.assertFalse(self.send(request))
            self.now += 400
            self.send()
        self.assertEqual(self.queue.counts(), {'sent': 6})
        self.assertEqual(len([c for c in self.calls if c[0] == poller.LOCAL_URL and c[2].get('method') != 'GET']), 6)

    def test_429_pause_survives_restart_and_honors_retry_after(self):
        self.queue.ingest([update(40), update(41, 102)])
        def request(url, data, *args, **kwargs):
            if url.endswith('/sendMessage'): raise poller.ApiError('http', 429, 600)
            return self.request(url, data, *args, **kwargs)
        self.send(request)
        self.queue.close(); self.queue = poller.Queue(self.path, self.offset)
        self.now += 599; self.assertFalse(self.send())
        self.now += 1; self.assertTrue(self.send()); self.assertTrue(self.send())
        self.assertEqual(self.queue.counts(), {'sent': 2})

    def test_auth_failure_pauses_sender_without_discarding_tasks(self):
        self.queue.ingest([update(40), update(41, 102)])
        def request(url, data, *args, **kwargs):
            if url.endswith('/sendMessage'): raise poller.ApiError('http', 401)
            return self.request(url, data, *args, **kwargs)
        self.send(request)
        self.assertEqual(self.queue.counts(), {'pending': 2})
        self.assertFalse(self.send())

    def test_legacy_worker_handshake_never_posts_or_sends(self):
        self.queue.ingest([update(40)])
        def old_worker(url, data, headers=None, **kwargs):
            self.assertEqual(kwargs['method'], 'GET')
            raise poller.ApiError('http', 405)
        self.send(old_worker)
        self.assertEqual(self.queue.counts(), {'pending': 1})

    def test_retries_have_a_limit_and_keep_exhausted_task(self):
        self.queue.ingest([update(40)])
        for _ in range(poller.MAX_ATTEMPTS):
            self.assertTrue(self.send(lambda *a, **k: (_ for _ in ()).throw(poller.ApiError('transport'))))
            self.now += 1000
        self.assertFalse(self.send())
        self.assertEqual(self.queue.counts(), {'exhausted': 1})
        cursor = self.queue.offset()
        self.assertEqual(self.queue.retry_exhausted(),1)
        self.assertEqual(self.queue.offset(),cursor)
        self.assertTrue(self.send())
        self.assertEqual(self.queue.counts(),{'sent':1})
        self.assertEqual(self.queue.retry_exhausted(),0)

    def test_competing_claims_and_stale_completion(self):
        self.queue.ingest([update(40)])
        first = self.queue.claim(self.now)
        other = poller.Queue(self.path, self.offset)
        try:
            self.assertIsNone(other.claim(self.now))
            second = other.claim(self.now + poller.LEASE_SECONDS)
            self.assertNotEqual(first['claim'], second['claim'])
            self.queue.finish(first, 'sent', self.now)
            self.assertEqual(other.counts(), {'sending': 1})
            other.finish(second, 'sent', self.now)
        finally: other.close()

    def test_real_process_crash_recovers_committed_task_and_lease(self):
        code = '''import importlib.util,os,sys
s=importlib.util.spec_from_file_location('p',sys.argv[1]);p=importlib.util.module_from_spec(s);s.loader.exec_module(p)
q=p.Queue(p.Path(sys.argv[2]),p.Path(sys.argv[3]));q.ingest([{'update_id':40,'message':{'chat':{'id':101,'type':'private'},'from':{'id':101,'is_bot':False},'text':'/start'}}]);q.claim(1000);os._exit(0)
'''
        subprocess.run([sys.executable, '-c', code, str(SOURCE), str(self.path), str(self.offset)], check=True)
        self.queue.close(); self.queue = poller.Queue(self.path, self.offset)
        self.assertEqual(self.queue.offset(), 41)
        self.assertFalse(self.send())
        self.now += poller.LEASE_SECONDS
        self.assertTrue(self.send())
        self.assertEqual(self.queue.counts(), {'sent': 1})

    def test_single_receiver_lock(self):
        lock = poller.ProcessLock(self.root / 'poll.lock')
        try:
            with self.assertRaises((RuntimeError, OSError)): poller.ProcessLock(self.root / 'poll.lock')
        finally: lock.close()
        poller.ProcessLock(self.root / 'poll.lock').close()

    def test_receiver_can_commit_while_sender_is_in_http_call(self):
        self.queue.ingest([update(40)])
        receiver = poller.Queue(self.path, self.offset)
        try:
            def request(url, data, *args, **kwargs):
                if url.endswith('/sendMessage'):
                    receiver.ingest([update(41, 102)])
                    raise poller.ApiError('timeout')
                return self.request(url, data, *args, **kwargs)
            self.send(request)
            self.assertEqual(receiver.offset(),42)
            self.assertEqual(receiver.counts(),{'pending':2})
            self.assertTrue(self.send())
        finally: receiver.close()


class HttpTransportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        class Handler(BaseHTTPRequestHandler):
            def log_message(self, *args): pass
            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
                if self.path == '/slow': time.sleep(1)
                status = int(self.path[1:]) if self.path[1:].isdigit() else 200
                payload = {'ok': status == 200, 'result': body, 'error_code': status, 'parameters': {'retry_after': 77}}
                if self.path == '/malformed': content = b'<html>'
                else: content = json.dumps(payload).encode()
                try:
                    self.send_response(status); self.send_header('Content-Length', str(len(content))); self.end_headers(); self.wfile.write(content)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError): pass
        cls.server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True); cls.thread.start()
        cls.url = f'http://127.0.0.1:{cls.server.server_port}'

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown(); cls.server.server_close(); cls.thread.join()

    def test_curl_preserves_unicode_and_json_quoting(self):
        payload = {'text': 'Привет "мир"\n\\next', 'chat_id': 123}
        self.assertEqual(poller.post_json(self.url + '/200', payload)['result'], payload)

    def test_curl_error_codes_and_retry_after(self):
        for status in [400, 403, 429, 503]:
            with self.assertRaises(poller.ApiError) as caught: poller.post_json(self.url + '/' + str(status), {})
            self.assertEqual(caught.exception.status, status)
            self.assertEqual(caught.exception.retry_after, 77)

    def test_total_deadline_and_malformed_response(self):
        start = time.monotonic()
        with self.assertRaises(poller.ApiError): poller.post_json(self.url + '/slow', {}, timeout=0.15)
        self.assertLess(time.monotonic() - start, 0.9)
        with self.assertRaises(poller.ApiError): poller.post_json(self.url + '/malformed', {})


if __name__ == '__main__': unittest.main()
