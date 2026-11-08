"""One-way, read-only SQLite -> Google Sheets mirror of today's laundry schedule."""
import argparse
import datetime as dt
import hashlib
import json
import logging
import os
from pathlib import Path
import signal
import sqlite3
import threading
import time
from urllib.parse import quote
from urllib.request import urlopen

MOSCOW = dt.timezone(dt.timedelta(hours=3))
HEADERS = ['Дата', 'Время', 'Статус', 'Фамилия', 'Общежитие', 'Комната']
LOG = logging.getLogger('laundry-sheets')


def digest(value):
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, sort_keys=True).encode()).hexdigest()


def read_snapshot(path):
    # Never open a writable connection, create a DB, apply a migration or add triggers.
    db = sqlite3.connect(Path(path).resolve().as_uri() + '?mode=ro', uri=True, timeout=5)
    db.row_factory = sqlite3.Row
    try:
        db.execute('PRAGMA query_only=ON')
        db.execute('BEGIN')
        settings = db.execute('SELECT json,revision FROM settings WHERE id=1').fetchone()
        if settings is None:
            raise ValueError('Missing settings')
        columns = {r['name'] for r in db.execute('PRAGMA table_info(bookings)')}
        multi = 'machine_id' in columns and 'status' in columns
        rows = [dict(r) for r in db.execute(
            'SELECT id,date,start,end,surname,dorm,room' + (',machine_id' if multi else '') +
            ' FROM bookings' + (" WHERE status='active'" if multi else '') + ' ORDER BY date,start,id')]
        snapshot = {'config': json.loads(settings['json']), 'revision': settings['revision'], 'bookings': rows}
        if multi:
            snapshot['machines'] = [dict(r) for r in db.execute('SELECT id,kind,status,revision FROM machines ORDER BY id')]
        return snapshot
    finally:
        db.close()


def clock(minutes):
    return f'{minutes // 60:02}:{minutes % 60:02}'


def render_rows(snapshot, day, now):
    if 'machines' in snapshot:
        records = [HEADERS.copy()]
        for machine in snapshot['machines']:
            source = {'config': snapshot['config'], 'bookings': [b for b in snapshot['bookings'] if b['machine_id'] == machine['id']]}
            rows = render_rows(source, day, now)[1:]
            label = ('Машинка' if machine['kind'] == 'washer' else 'Сушка') + f" №{machine['id']}"
            for row in rows:
                row[1] = label + ' · ' + row[1]
                if machine['status'] == 'broken' and row[2] in ('Свободно', 'Время прошло', 'Запись закрыта'):
                    row[2] = 'СЛОМАНА'
            records.extend(rows)
        return records
    today = now.astimezone(MOSCOW).date()
    if day['date'] != today.isoformat():
        raise ValueError('Schedule date mismatch')
    date_value = (today - dt.date(1899, 12, 30)).days
    now_minutes = now.astimezone(MOSCOW).hour * 60 + now.astimezone(MOSCOW).minute
    bookings = [r for r in snapshot['bookings'] if r['date'] == today.isoformat()]
    records = []
    for b in bookings:
        conflict = any(b['start'] < x['end'] and b['end'] > x['start'] for x in day['blocks'])
        records.append((b['start'], 1, [date_value, f"{clock(b['start'])}–{clock(b['end'])}",
            'Занято · пересечение с уборкой' if conflict else 'Занято', b['surname'], b['dorm'], b['room']]))
    for slot in day['slots']:
        if not any(slot['start'] < b['end'] and slot['end'] > b['start'] for b in bookings):
            status = 'Время прошло' if slot['start'] <= now_minutes else 'Запись закрыта' if snapshot['config']['paused'] else 'Свободно'
            records.append((slot['start'], 2, [date_value, f"{clock(slot['start'])}–{clock(slot['end'])}", status, '', '', '']))
    for block in day['blocks']:
        records.append((block['start'], 0, [date_value, f"{clock(block['start'])}–{clock(block['end'])}", block['label'], '', '', '']))
    records.sort(key=lambda r: (r[0], r[1]))
    return [HEADERS.copy()] + [r[2] for r in records]


def padded(rows):
    return [(r + [''] * len(HEADERS))[:len(HEADERS)] for r in rows]


class SheetsClient:
    def __init__(self, keyfile, spreadsheet_id, sheet_id, sheet_name='Сегодня'):
        from google.oauth2 import service_account
        from google.auth.transport.requests import AuthorizedSession
        credentials = service_account.Credentials.from_service_account_file(
            keyfile, scopes=['https://www.googleapis.com/auth/spreadsheets'])
        self.session = AuthorizedSession(credentials, refresh_timeout=20)
        self.base = 'https://sheets.googleapis.com/v4/spreadsheets/' + spreadsheet_id
        self.sheet_id, self.sheet_name = int(sheet_id), sheet_name
        self.verified = False
        self.previous_rows = 0

    def request(self, method, suffix='', **kwargs):
        with self.session.request(method, self.base + suffix, timeout=(5, 25), **kwargs) as response:
            if not response.ok:
                # Do not log credentials, submitted bookings or arbitrary API response bodies.
                raise RuntimeError(f'Google Sheets HTTP {response.status_code}')
            return response.json()

    def metadata(self):
        return self.request('GET', params={'fields': 'spreadsheetId,spreadsheetUrl,properties,sheets.properties'})

    def values(self, end=300):
        name = "'" + self.sheet_name.replace("'", "''") + "'"
        return self.request('GET', '/values/' + quote(f'{name}!A1:F{end}', safe=''),
                            params={'valueRenderOption': 'UNFORMATTED_VALUE'}).get('values', [])

    def publish(self, rows, now):
        if not self.verified:
            sheet = next(s['properties'] for s in self.metadata()['sheets'] if s['properties']['sheetId'] == self.sheet_id)
            if sheet['title'] != self.sheet_name:
                raise ValueError('Target sheet name changed')
            existing = self.values(min(300, sheet['gridProperties']['rowCount']))
            if existing and existing[0] != HEADERS:
                raise ValueError('Unexpected schedule header; preserving sheet')
            self.previous_rows = min(1, len(existing))
            for row in existing[1:]:
                if len(row) < 3 or not isinstance(row[0], (int, float)) or '–' not in str(row[1]):
                    break
                self.previous_rows += 1
            self.capacity = sheet['gridProperties']['rowCount']
            self.verified = True
        end = max(len(rows), self.previous_rows)
        body_rows = []
        for row in rows + [[''] * len(HEADERS) for _ in range(end - len(rows))]:
            # Explicit stringValue prevents a surname/room starting with '=' becoming a formula.
            body_rows.append({'values': [{'userEnteredValue': {'numberValue' if isinstance(v, (int, float)) else 'stringValue': v}} for v in row]})
        area = {'sheetId': self.sheet_id, 'startRowIndex': 0, 'endRowIndex': end, 'startColumnIndex': 0, 'endColumnIndex': 6}
        requests = []
        capacity = self.capacity
        growth = len(rows) - self.previous_rows
        if growth > 0 and any(any(v != '' for v in row) for row in self.values(len(rows))[self.previous_rows:]):
            # Preserve user notes below the schedule, including their formatting.
            requests.append({'insertDimension': {'range': {'sheetId': self.sheet_id,
                'dimension': 'ROWS', 'startIndex': self.previous_rows,
                'endIndex': self.previous_rows + growth}, 'inheritFromBefore': False}})
            capacity += growth
        if end > capacity:
            requests.append({'updateSheetProperties': {'properties': {'sheetId': self.sheet_id, 'gridProperties': {'rowCount': end}}, 'fields': 'gridProperties.rowCount'}})
        requests.extend([
            {'updateCells': {'range': area, 'rows': body_rows, 'fields': 'userEnteredValue'}},
            {'repeatCell': {'range': {**area, 'endRowIndex': len(rows)}, 'cell': {'userEnteredFormat': {
                'textFormat': {'fontFamily': 'Arial', 'fontSize': 11}, 'verticalAlignment': 'MIDDLE', 'wrapStrategy': 'WRAP'}},
                'fields': 'userEnteredFormat(textFormat,verticalAlignment,wrapStrategy)'}},
            {'repeatCell': {'range': {**area, 'endRowIndex': 1}, 'cell': {'userEnteredFormat': {
                'backgroundColor': {'red': 0.94, 'green': 0.94, 'blue': 0.94}, 'textFormat': {'bold': True}}},
                'fields': 'userEnteredFormat(backgroundColor,textFormat.bold)'}},
            {'repeatCell': {'range': {**area, 'startRowIndex': 1, 'endRowIndex': len(rows), 'endColumnIndex': 1},
                'cell': {'userEnteredFormat': {'numberFormat': {'type': 'DATE', 'pattern': 'dd.mm.yyyy'}}}, 'fields': 'userEnteredFormat.numberFormat'}},
            {'updateDimensionProperties': {'range': {'sheetId': self.sheet_id, 'dimension': 'ROWS', 'startIndex': 0, 'endIndex': len(rows)},
                'properties': {'pixelSize': 34}, 'fields': 'pixelSize'}},
            {'updateCells': {'start': {'sheetId': self.sheet_id, 'rowIndex': 0, 'columnIndex': 0},
                'rows': [{'values': [{'note': 'Автоматическое зеркало базы бота. Изменения делайте в боте.\nОбновлено: ' + now.astimezone(MOSCOW).strftime('%d.%m.%Y %H:%M:%S МСК')}]}], 'fields': 'note'}},
            {'setBasicFilter': {'filter': {'range': {**area, 'endRowIndex': len(rows)}}}},
        ])
        self.request('POST', ':batchUpdate', json={'requests': requests})
        actual = self.values(end)
        while actual and all(v == '' for v in actual[-1]):
            actual.pop()
        if padded(actual) != rows:
            raise ValueError('Google Sheets readback mismatch')
        self.previous_rows = len(rows)
        self.capacity = max(capacity, end)


def fetch_schedule(api_url):
    with urlopen(api_url, timeout=10) as response:
        return json.load(response)


def save_state(path, state):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(state), encoding='utf-8')
    os.chmod(temporary, 0o600)
    os.replace(temporary, path)


class Mirror:
    def __init__(self, database, client, statefile, api_url, refresh_seconds=300):
        self.database, self.client, self.statefile, self.api_url = database, client, statefile, api_url
        self.refresh_seconds = refresh_seconds
        self.last_digest = None
        self.last_write = 0
        self.schedule_key = None
        self.day = None

    def sync(self, now=None):
        now = now or dt.datetime.now(MOSCOW)
        today = now.astimezone(MOSCOW).date().isoformat()
        source = read_snapshot(self.database)
        key = digest([today, source['config'], source['revision']])
        if key != self.schedule_key:
            data = fetch_schedule(self.api_url)
            if data['today'] != today or data['config'] != source['config'] or data['revision'] != source['revision']:
                raise ValueError('Schedule changed during snapshot; retrying')
            self.day = next(day for day in data['days'] if day['date'] == today)
            self.schedule_key = key
        rows = render_rows(source, self.day, now)
        signature = digest(rows)
        if signature == self.last_digest and time.monotonic() - self.last_write < self.refresh_seconds:
            return False
        self.client.publish(rows, now)
        # Save progress only after both write and readback succeed. Restart always reconciles.
        save_state(self.statefile, {'date': today, 'synced_at': now.isoformat(), 'digest': signature,
            'database_bookings': len(source['bookings']), 'today_bookings': sum(b['date'] == today for b in source['bookings'])})
        self.last_digest, self.last_write = signature, time.monotonic()
        LOG.info('Synced date=%s bookings=%s total=%s rows=%s', today,
                 sum(b['date'] == today for b in source['bookings']), len(source['bookings']), len(rows)-1)
        return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--once', action='store_true')
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO, format='%(asctime)s %(levelname)s %(message)s')
    state = Path(os.environ.get('SHEETS_STATE_FILE', '/var/lib/laundry-sheets/state.json'))
    state.parent.mkdir(parents=True, exist_ok=True)
    import fcntl
    with state.with_suffix('.lock').open('w') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        client = SheetsClient(os.environ['GOOGLE_APPLICATION_CREDENTIALS'], os.environ['GOOGLE_SHEETS_ID'], os.environ['GOOGLE_SHEET_ID'])
        mirror = Mirror(os.environ['LAUNDRY_DB_PATH'], client, state, os.environ.get('LAUNDRY_API_URL', 'http://127.0.0.1:8787/api/app'))
        if args.once:
            mirror.sync()
            return
        stopped = threading.Event()
        for sig in (signal.SIGTERM, signal.SIGINT):
            signal.signal(sig, lambda *_: stopped.set())
        interval = max(2, int(os.environ.get('SHEETS_POLL_SECONDS', '5')))
        failures = 0
        while not stopped.is_set():
            try:
                mirror.sync()
                failures = 0
            except Exception as error:
                failures += 1
                LOG.error('Sync failed (%s); previous sheet retained, retrying', type(error).__name__)
            stopped.wait(min(60, interval * 2 ** min(failures, 4)))


if __name__ == '__main__':
    main()
