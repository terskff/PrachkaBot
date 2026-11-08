"""Durable Telegram inbox/outbox: exactly one `poll` and one `send` process.

Separate SQLite storage leaves D1/bookings/Sheets untouched. An update is
acknowledged only after a FULL-synchronous commit. No raw errors or IDs in logs.
"""
import argparse
import json
import os
from pathlib import Path
import random
import re
import signal
import sqlite3
import subprocess
import threading
import time
from urllib.parse import urlparse
from uuid import uuid4

STATE = Path('/var/lib/laundry/bot/offset')
QUEUE = STATE.parent / 'queue.sqlite3'
LOCAL_URL = 'http://127.0.0.1:8787/api/telegram'
MAX_ATTEMPTS = 8
LEASE_SECONDS = 90  # preflight + registration + send, each with a total deadline
WELCOME = 'Прачечная · Общежитие СПбПУ 14\n\nВыберите время на сегодня или завтра и приходите к началу своей стирки. Сушку можно добавить после стирки. Контакты администраторов — в разделе «Пожаловаться».'


class ApiError(Exception):
    def __init__(self, category, status=0, retry_after=0):
        super().__init__(category)
        self.category, self.status, self.retry_after = category, status, retry_after


def post_json(url, data, headers=None, timeout=15, telegram=True, method='POST'):
    # curl max-time covers DNS, TCP, TLS and the entire body. Queue policy owns
    # retries. Secrets and payloads go through stdin, never process arguments.
    config = 'url = ' + json.dumps(url) + '\n'
    if method == 'POST':
        config += 'data = ' + json.dumps(json.dumps(data, ensure_ascii=True)) + '\n'
    for key, value in {'Content-Type': 'application/json', **(headers or {})}.items():
        config += 'header = ' + json.dumps(f'{key}: {value}') + '\n'
    try:
        result = subprocess.run(
            ['curl', '-q', '--silent', '--ipv4', '--connect-timeout', '5',
             '--max-time', str(timeout), '--max-filesize', '2097152',
             '--config', '-', '--write-out', '\n%{http_code}'],
            input=config.encode(), capture_output=True, timeout=timeout + 2,
        )
    except (OSError, subprocess.TimeoutExpired):
        raise ApiError('transport') from None
    if result.returncode:
        raise ApiError('timeout' if result.returncode == 28 else 'transport')
    body, _, raw_status = result.stdout.rpartition(b'\n')
    try:
        status = int(raw_status)
    except ValueError:
        raise ApiError('invalid_response') from None
    try:
        response = json.loads(body)
    except ValueError:
        response = {}
    if not isinstance(response, dict):
        response = {}
    code = response.get('error_code', status) if telegram else status
    if type(code) is not int:
        code = status
    if not 200 <= status < 300 or (telegram and response.get('ok') is False):
        parameters = response.get('parameters')
        retry = parameters.get('retry_after', 0) if isinstance(parameters, dict) else 0
        retry = retry if type(retry) is int and 0 < retry <= 2**31 else 0
        raise ApiError('http', code, retry)
    if response.get('ok') is not True:
        raise ApiError('invalid_response', status)
    return response


class ProcessLock:
    """OS lock released on process death; stale files do not block a restart."""
    def __init__(self, path):
        self.file = open(path, 'a+b')
        try:
            if os.name == 'nt':
                import msvcrt
                self.file.seek(0); self.file.write(b'0'); self.file.flush(); self.file.seek(0)
                msvcrt.locking(self.file.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(self.file, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            self.file.close()
            raise RuntimeError('process_already_running') from None

    def close(self):
        self.file.close()


def save_offset(offset, path=STATE):
    temporary = path.with_suffix('.tmp')
    with temporary.open('w', encoding='ascii') as file:
        file.write(str(offset)); file.flush(); os.fsync(file.fileno())
    os.replace(temporary, path)
    if os.name != 'nt':
        fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
        try: os.fsync(fd)
        finally: os.close(fd)


def start_recipient(update):
    message = update.get('message')
    if not isinstance(message, dict): return None
    chat, user = message.get('chat'), message.get('from')
    if not isinstance(chat, dict) or not isinstance(user, dict): return None
    if (chat.get('type') == 'private' and user.get('is_bot') is False
            and type(chat.get('id')) is int and 0 < chat['id'] < 2**53
            and type(user.get('id')) is int and 0 < user['id'] < 2**53
            and isinstance(message.get('text'), str)
            and re.match(r'^/start(?:\s|$|@)', message['text'])):
        return chat['id'], user['id']
    return None


class Queue:
    def __init__(self, path=QUEUE, offset_path=STATE):
        self.db = sqlite3.connect(path, timeout=5)
        self.db.row_factory = sqlite3.Row
        self.db.execute('PRAGMA journal_mode=WAL')
        self.db.execute('PRAGMA synchronous=FULL')
        self.db.executescript('''
            CREATE TABLE IF NOT EXISTS cursor (id INTEGER PRIMARY KEY CHECK(id=1), value INTEGER NOT NULL);
            CREATE TABLE IF NOT EXISTS updates (
                update_id INTEGER PRIMARY KEY, chat_id INTEGER, user_id INTEGER,
                state TEXT NOT NULL, registered INTEGER NOT NULL DEFAULT 0,
                attempts INTEGER NOT NULL DEFAULT 0, next_at REAL NOT NULL DEFAULT 0,
                lease_until REAL NOT NULL DEFAULT 0, claim TEXT,
                error TEXT, created_at REAL NOT NULL
            );
            CREATE INDEX IF NOT EXISTS updates_ready ON updates(state,next_at,update_id);
            CREATE TABLE IF NOT EXISTS control (key TEXT PRIMARY KEY, until_at REAL NOT NULL);
        ''')
        columns={row[1] for row in self.db.execute('PRAGMA table_info(updates)')}
        for name in ('first_name','last_name','username'):
            if name not in columns: self.db.execute(f"ALTER TABLE updates ADD COLUMN {name} TEXT NOT NULL DEFAULT ''")
        # Import legacy offset once. The DB cursor and tasks share a transaction;
        # a stale compatibility file after a crash can never discard a task.
        with self.db:
            if not self.db.execute('SELECT 1 FROM cursor').fetchone():
                offset = int(offset_path.read_text()) if offset_path.exists() else 0
                if offset < 0: raise ValueError('invalid_offset')
                self.db.execute('INSERT INTO cursor VALUES(1,?)', (offset,))

    def close(self):
        self.db.close()

    def offset(self):
        return self.db.execute('SELECT value FROM cursor WHERE id=1').fetchone()[0]

    def ingest(self, updates, now=None):
        now = time.time() if now is None else now
        if not isinstance(updates, list): raise ValueError('invalid_updates')
        with self.db:
            for update in updates:
                if not isinstance(update, dict) or type(update.get('update_id')) is not int or update['update_id'] < 0:
                    raise ValueError('invalid_update')
                recipient = start_recipient(update)
                self.db.execute('''INSERT OR IGNORE INTO updates
                    (update_id,chat_id,user_id,state,created_at) VALUES(?,?,?,?,?)''',
                    (update['update_id'], recipient[0] if recipient else None,
                     recipient[1] if recipient else None, 'pending' if recipient else 'ignored', now))
                if recipient:
                    profile=update['message']['from']
                    self.db.execute("UPDATE updates SET first_name=?,last_name=?,username=? WHERE update_id=? AND state='pending' AND registered=0", tuple(str(profile.get(k) or '')[:100] for k in ('first_name','last_name','username'))+(update['update_id'],))
                self.db.execute('UPDATE cursor SET value=MAX(value,?) WHERE id=1', (update['update_id'] + 1,))
        return self.offset()

    def claim(self, now):
        self.db.execute('BEGIN IMMEDIATE')
        try:
            self.db.execute("UPDATE updates SET state='pending',claim=NULL WHERE state='sending' AND lease_until<=?", (now,))
            self.db.execute("UPDATE updates SET state='exhausted',error='attempt_limit' WHERE state='pending' AND attempts>=?", (MAX_ATTEMPTS,))
            pause = self.db.execute('SELECT MAX(until_at) FROM control').fetchone()[0] or 0
            row = None if pause > now else self.db.execute("SELECT * FROM updates WHERE state='pending' AND next_at<=? ORDER BY next_at,update_id LIMIT 1", (now,)).fetchone()
            if row:
                claim = uuid4().hex
                self.db.execute("UPDATE updates SET state='sending',claim=?,lease_until=?,attempts=attempts+1 WHERE update_id=?", (claim, now + LEASE_SECONDS, row['update_id']))
                row = dict(self.db.execute('SELECT * FROM updates WHERE update_id=?', (row['update_id'],)).fetchone())
            self.db.commit()
            return row
        except BaseException:
            self.db.rollback(); raise

    def registered(self, job):
        with self.db:
            self.db.execute('UPDATE updates SET registered=1 WHERE update_id=? AND claim=?', (job['update_id'], job['claim']))

    def finish(self, job, state, now, error=None, delay=0, pause=0):
        with self.db:
            self.db.execute('''UPDATE updates SET state=?,next_at=?,error=?,claim=NULL,lease_until=0
                WHERE update_id=? AND claim=?''', (state, now + delay, error, job['update_id'], job['claim']))
            if pause:
                self.db.execute("INSERT INTO control VALUES('send_pause',?) ON CONFLICT(key) DO UPDATE SET until_at=MAX(until_at,excluded.until_at)", (now + pause,))

    def counts(self):
        return dict(self.db.execute('SELECT state,COUNT(*) FROM updates GROUP BY state'))

    def retry_exhausted(self):
        # Explicit operator recovery after the underlying outage is fixed.
        # Never resurrect sent/dead jobs or move the reception cursor.
        with self.db:
            return self.db.execute("UPDATE updates SET state='pending',attempts=0,next_at=0,error=NULL WHERE state='exhausted'").rowcount


def retry_delay(attempt):
    return min(300, 2 ** min(attempt, 8)) + random.uniform(0, 1)


def send_one(queue, token, secret, app_url, request=post_json, clock=time.time):
    job = queue.claim(clock())
    if not job: return False
    stage = 'register'
    try:
        if not job['registered']:
            headers = {'X-Telegram-Bot-Api-Secret-Token': secret, 'X-Laundry-Telegram-Protocol': 'queue-v1'}
            # GET fails harmlessly against an old Worker: never POST to a legacy
            # route that might send its own message during a mixed-version deploy.
            ready = request(LOCAL_URL, {}, headers, timeout=5, telegram=False, method='GET')
            if ready.get('protocol') != 'queue-v1': raise ApiError('protocol_mismatch')
            response = request(LOCAL_URL, {'message': {'chat': {'id': job['chat_id'], 'type': 'private'},
                'from': {'id': job['user_id'], 'is_bot': False,'first_name':job['first_name'],'last_name':job['last_name'],'username':job['username']}, 'text': '/start'}},
                headers, timeout=10, telegram=False)
            if response.get('registered') is not True: raise ApiError('protocol_mismatch')
            queue.registered(job)
        stage = 'send'
        request(f'https://api.telegram.org/bot{token}/sendMessage', {
            'chat_id': job['chat_id'], 'text': WELCOME,
            'reply_markup': {'inline_keyboard': [[{'text': 'Открыть прачечную', 'web_app': {'url': app_url}}]]},
        }, timeout=15)
        queue.finish(job, 'sent', clock())
        print('telegram_send success', flush=True)
    except ApiError as error:
        permanent = stage == 'send' and error.status in (400, 403)
        state = 'dead' if permanent else 'exhausted' if job['attempts'] >= MAX_ATTEMPTS else 'pending'
        delay = retry_delay(job['attempts'])
        pause = 0
        if error.status == 429:
            pause = delay = max(delay, error.retry_after or 60)
        elif error.status in (401, 404) or (stage == 'register' and error.status in (400, 403, 405, 409)) or error.category == 'protocol_mismatch':
            pause = delay = 300
        queue.finish(job, state, clock(), f'{stage}:{error.category}:{error.status}', delay, pause)
        print(f'telegram_send stage={stage} category={error.category} status={error.status} state={state}', flush=True)
    return True


def poll_once(queue, token, request=post_json, offset_path=STATE):
    response = request(f'https://api.telegram.org/bot{token}/getUpdates',
                       {'offset': queue.offset(), 'timeout': 5, 'limit': 100, 'allowed_updates': ['message']}, timeout=15)
    offset = queue.ingest(response.get('result'))
    save_offset(offset, offset_path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['poll', 'send', 'status', 'retry-exhausted'], nargs='?', default='poll')
    args = parser.parse_args()
    os.umask(0o077)
    QUEUE.parent.mkdir(parents=True, exist_ok=True)
    lock = ProcessLock(QUEUE.parent / (args.mode + '.lock'))
    queue = Queue()
    stop = threading.Event()
    for sig in (signal.SIGINT, signal.SIGTERM): signal.signal(sig, lambda *_: stop.set())
    try:
        if args.mode == 'status':
            print(json.dumps(queue.counts())); return
        if args.mode == 'retry-exhausted':
            print(json.dumps({'requeued': queue.retry_exhausted()})); return
        token, secret = os.environ['TELEGRAM_BOT_TOKEN'], os.environ['WEBHOOK_SECRET']
        app_url = os.environ['APP_URL']
        parsed = urlparse(app_url)
        if parsed.scheme != 'https' or not parsed.hostname: raise ValueError('invalid_app_url')
        failures = 0
        while not stop.is_set():
            try:
                if args.mode == 'poll':
                    poll_once(queue, token)
                    stop.wait(0.1)
                elif not send_one(queue, token, secret, app_url): stop.wait(0.5)
                failures = 0
            except (ApiError, OSError, sqlite3.Error, ValueError) as error:
                failures += 1
                status = error.status if isinstance(error, ApiError) else 0
                print(f'telegram_{args.mode} retry category={type(error).__name__} status={status}', flush=True)
                delay = max(retry_delay(failures), error.retry_after) if isinstance(error, ApiError) else retry_delay(failures)
                if status in (401, 403, 409): delay = max(delay, 300)
                stop.wait(delay)
    finally:
        queue.close(); lock.close()


if __name__ == '__main__':
    main()
