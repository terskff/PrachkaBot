import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch
from uuid import uuid4


SOURCE = Path(__file__).resolve().parent.parent / 'scripts' / 'telegram-poller.py'
spec = importlib.util.spec_from_file_location('telegram_poller', SOURCE)
poller = importlib.util.module_from_spec(spec)
spec.loader.exec_module(poller)


class TelegramPollerTest(unittest.TestCase):
    def test_offset_is_saved_only_after_successful_delivery(self):
        state = SOURCE.parent.parent / 'tests' / f'.poller-offset-{uuid4()}'
        try:
            with patch.object(poller, 'STATE', state):
                updates = [{'update_id': 40}, {'update_id': 41}]
                with patch.object(poller, 'post_json', side_effect=[{}, OSError('local app unavailable')]) as send:
                    with self.assertRaises(OSError):
                        poller.deliver_updates(updates, 40, 'secret')
                    self.assertEqual(poller.STATE.read_text(), '41')
                    self.assertEqual(send.call_count, 2)
                with patch.object(poller, 'post_json', return_value={}):
                    self.assertEqual(poller.deliver_updates(updates[1:], 41, 'secret'), 42)
                    self.assertEqual(poller.STATE.read_text(), '42')
        finally:
            state.unlink(missing_ok=True)
            state.with_suffix('.tmp').unlink(missing_ok=True)


if __name__ == '__main__':
    unittest.main()
