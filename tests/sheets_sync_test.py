import datetime as dt
import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from contextlib import closing
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('sheets_sync', Path(__file__).resolve().parent.parent / 'scripts/sheets-sync.py')
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)
NOW = dt.datetime(2026, 10, 1, 16, 0, tzinfo=sync.MOSCOW)
CONFIG = {'paused': False}
DAY = {'date': '2026-10-01', 'slots': [{'start': 960, 'end': 1010}, {'start': 1010, 'end': 1060}],
       'blocks': [{'start': 480, 'end': 960, 'label': 'Генеральная уборка'}]}


class FakeClient:
    def __init__(self):
        self.rows = None
        self.fail = False
        self.writes = 0

    def publish(self, rows, now):
        self.writes += 1
        if self.fail:
            raise OSError('offline')
        self.rows = rows


class SheetsSyncTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='.sheets-test-', dir=Path(__file__).parent)
        self.addCleanup(self.temp.cleanup)
        self.database = Path(self.temp.name) / 'test.sqlite'
        self.state = Path(self.temp.name) / 'state.json'
        with closing(sqlite3.connect(self.database)) as db, db:
            db.executescript('CREATE TABLE settings(id INTEGER PRIMARY KEY,json TEXT,revision INTEGER);'
                'CREATE TABLE bookings(id TEXT PRIMARY KEY,date TEXT,start INTEGER,end INTEGER,surname TEXT,dorm TEXT,room TEXT);')
            db.execute('INSERT INTO settings VALUES(1,?,1)', (json.dumps(CONFIG),))
        self.client = FakeClient()
        self.mirror = sync.Mirror(self.database, self.client, self.state, 'http://test')
        self.schedule = patch.object(sync, 'fetch_schedule', return_value={'today': DAY['date'], 'days': [DAY], 'config': CONFIG, 'revision': 1})
        self.schedule.start()
        self.addCleanup(self.schedule.stop)

    def sql(self, query, args=()):
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute(query, args)

    def book(self, date='2026-10-01', start=960, name='Тестов'):
        self.sql('INSERT INTO bookings VALUES(?,?,?,?,?,?,?)', (date, date, start, start+50, name, '14а', '001'))

    def test_create_move_cancel_and_tomorrow_filter(self):
        self.book('2026-10-02')
        self.mirror.sync(NOW)
        self.assertFalse(any('Тестов' in r for r in self.client.rows))
        self.book()
        self.mirror.sync(NOW)
        self.assertEqual([r[1] for r in self.client.rows if r[3]=='Тестов'], ['16:00–16:50'])
        self.sql('UPDATE bookings SET start=1010,end=1060 WHERE date=?', ('2026-10-01',))
        self.mirror.sync(NOW)
        self.assertEqual([r[1] for r in self.client.rows if r[3]=='Тестов'], ['16:50–17:40'])
        self.sql('DELETE FROM bookings WHERE date=?', ('2026-10-01',))
        self.mirror.sync(NOW)
        self.assertFalse(any('Тестов' in r for r in self.client.rows))
        self.assertEqual(len(sync.read_snapshot(self.database)['bookings']), 1)

    def test_failure_keeps_checkpoint_and_next_attempt_catches_up(self):
        self.mirror.sync(NOW)
        before = self.state.read_text()
        self.book()
        self.client.fail = True
        with self.assertRaises(OSError):
            self.mirror.sync(NOW)
        self.assertEqual(self.state.read_text(), before)
        self.client.fail = False
        self.assertTrue(self.mirror.sync(NOW))
        self.assertTrue(any('Тестов' in r for r in self.client.rows))
        self.assertFalse(self.mirror.sync(NOW))

    def test_moscow_rollover_and_restart_reconcile(self):
        self.book('2026-10-02')
        self.mirror.sync(NOW)
        tomorrow = {**DAY, 'date': '2026-10-02'}
        with patch.object(sync, 'fetch_schedule', return_value={'today': tomorrow['date'], 'days': [tomorrow], 'config': CONFIG, 'revision': 1}):
            self.assertTrue(self.mirror.sync(dt.datetime(2026,10,1,21,0,tzinfo=dt.timezone.utc)))
        self.assertEqual(json.loads(self.state.read_text())['date'], '2026-10-02')
        self.assertTrue(any('Тестов' in r for r in self.client.rows))
        self.assertTrue(sync.Mirror(self.database,self.client,self.state,'http://test').sync(NOW))

    def test_source_is_read_only_and_preserves_unusual_bookings(self):
        self.book(start=700)
        before = self.database.read_bytes()
        self.mirror.sync(NOW)
        self.assertEqual(self.database.read_bytes(), before)
        self.assertTrue(any(r[1]=='11:40–12:30' and r[3]=='Тестов' for r in self.client.rows))
        missing = Path(self.temp.name) / 'missing.sqlite'
        with self.assertRaises(sqlite3.OperationalError):
            sync.read_snapshot(missing)
        self.assertFalse(missing.exists())

    def test_multiple_machines_and_frozen_history(self):
        self.sql('ALTER TABLE bookings ADD machine_id INTEGER DEFAULT 1')
        self.sql("ALTER TABLE bookings ADD status TEXT DEFAULT 'active'")
        self.sql('CREATE TABLE machines(id INTEGER PRIMARY KEY,kind TEXT,status TEXT,revision INTEGER)')
        self.sql("INSERT INTO machines VALUES(1,'washer','working',1),(2,'washer','working',1),(4,'dryer','broken',1)")
        self.sql('INSERT INTO bookings VALUES(?,?,?,?,?,?,?,?,?)', ('wash1', DAY['date'], 960, 1010, 'Первый', '14', '502', 1, 'active'))
        self.sql('INSERT INTO bookings VALUES(?,?,?,?,?,?,?,?,?)', ('wash2', DAY['date'], 960, 1010, 'Второй', '14', '503', 2, 'active'))
        self.sql('INSERT INTO bookings VALUES(?,?,?,?,?,?,?,?,?)', ('dryer', DAY['date'], 1010, 1060, 'Замороженный', '14', '502', 4, 'frozen'))
        snapshot = sync.read_snapshot(self.database)
        before = self.database.read_bytes()
        rows = sync.render_rows(snapshot, DAY, NOW)
        self.assertEqual(len(snapshot['bookings']), 2)
        self.assertTrue(any(r[1] == 'Машинка №1 · 16:00–16:50' and r[3] == 'Первый' for r in rows))
        self.assertTrue(any(r[1] == 'Машинка №2 · 16:00–16:50' and r[3] == 'Второй' for r in rows))
        self.assertTrue(any(r[1] == 'Сушка №4 · 16:50–17:40' and r[2] == 'СЛОМАНА' for r in rows))
        self.assertFalse(any('Замороженный' in r for r in rows))
        self.assertEqual(self.database.read_bytes(), before)

    def test_clears_old_rows_and_does_not_evaluate_formulas(self):
        client = sync.SheetsClient.__new__(sync.SheetsClient)
        client.sheet_id,client.sheet_name,client.verified,client.previous_rows,client.capacity = 0,'Сегодня',True,5,1000
        rows = [sync.HEADERS, [46296, '16:00–16:50', 'Занято', '=1+1', '14а', '001']]
        client.values = lambda _: [r[:] for r in rows]
        calls = []
        client.request = lambda *a, **kw: calls.append(kw['json'])
        client.publish(rows,NOW)
        update = calls[0]['requests'][0]['updateCells']
        self.assertEqual(len(update['rows']),5)
        self.assertEqual(update['rows'][1]['values'][3],{'userEnteredValue':{'stringValue':'=1+1'}})
        self.assertTrue(all(c['userEnteredValue']['stringValue']=='' for row in update['rows'][2:] for c in row['values']))

    def test_restart_and_growth_preserve_footer(self):
        client = sync.SheetsClient.__new__(sync.SheetsClient)
        client.sheet_id, client.sheet_name, client.verified = 0, 'Сегодня', False
        client.metadata = lambda: {'sheets': [{'properties': {'sheetId': 0, 'title': 'Сегодня', 'gridProperties': {'rowCount': 100}}}]}
        old = [sync.HEADERS, [46296, '16:00–16:50', 'Занято', 'Тест', '14а', '001']]
        rows = old + [[46296, '16:50–17:40', 'Свободно', '', '', '']]
        footer = ['', 'Контакт администратора']
        sheet = old + [footer]
        calls = []
        client.values = lambda end: sheet[:end]
        def request(*args, **kwargs):
            calls.append(kwargs['json'])
            sheet[:] = rows + [footer]
        client.request = request
        client.publish(rows, NOW)
        self.assertEqual(calls[0]['requests'][0]['insertDimension']['range']['startIndex'], 2)
        self.assertEqual(sheet[-1], footer)


if __name__ == '__main__':
    unittest.main()
