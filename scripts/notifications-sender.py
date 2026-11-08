"""Lease D1 notifications over loopback; send with the existing curl transport."""
import importlib.util
import os
from pathlib import Path
import signal
import threading

spec = importlib.util.spec_from_file_location('telegram_transport', Path(__file__).with_name('telegram-poller.py'))
transport = importlib.util.module_from_spec(spec)
spec.loader.exec_module(transport)


def deliver_one(base, token, secret, request=transport.post_json):
    headers = {'X-Telegram-Bot-Api-Secret-Token': secret}
    result = request(base + '/claim', {}, headers, timeout=10, telegram=False)
    job = result.get('job')
    if not job:
        return False
    completion = {'id': job['id'], 'claim_id': job['claim_id'], 'ok': False}
    try:
        request(f'https://api.telegram.org/bot{token}/sendMessage', {'chat_id': job['user_id'], 'text': job['text']}, timeout=15)
        completion['ok'] = True
    except transport.ApiError as error:
        completion.update(code=error.status if 100 <= error.status <= 599 else 'network', retry_after=error.retry_after)
    request(base + '/complete', completion, headers, timeout=10, telegram=False)
    return True


def main():
    token, secret = os.environ['TELEGRAM_BOT_TOKEN'], os.environ['WEBHOOK_SECRET']
    base = os.environ.get('LAUNDRY_NOTIFICATIONS_URL', 'http://127.0.0.1:8787/api/notifications').rstrip('/')
    if not base.startswith(('http://127.0.0.1:', 'http://localhost:')):
        raise ValueError('Notification API must be loopback')
    state = Path(os.environ.get('LAUNDRY_BOT_STATE', '/var/lib/laundry/bot'))
    state.mkdir(parents=True, exist_ok=True)
    lock = transport.ProcessLock(state / 'notifications.lock')
    stop = threading.Event()
    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    try:
        while not stop.is_set():
            try:
                stop.wait(0.06 if deliver_one(base, token, secret) else 3)
            except (transport.ApiError, KeyError, ValueError):
                print('notification_delivery retry', flush=True)
                stop.wait(3)
    finally:
        lock.close()


if __name__ == '__main__':
    main()
