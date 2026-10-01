"""Deliver Telegram updates to the local app when inbound webhooks are unavailable."""

import json
import os
from pathlib import Path
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


STATE = Path('/var/lib/laundry/bot/offset')
LOCAL_URL = 'http://127.0.0.1:8787/api/telegram'


def post_json(url: str, data: dict, headers: dict | None = None, timeout: int = 40) -> dict:
    request = Request(
        url,
        data=json.dumps(data, ensure_ascii=False).encode('utf-8'),
        headers={'Content-Type': 'application/json', **(headers or {})},
    )
    with urlopen(request, timeout=timeout) as response:
        return json.load(response)


def save_offset(offset: int) -> None:
    temporary = STATE.with_suffix('.tmp')
    temporary.write_text(str(offset), encoding='ascii')
    os.replace(temporary, STATE)


def deliver_updates(updates: list[dict], offset: int, secret: str) -> int:
    for update in updates:
        post_json(LOCAL_URL, update, {'X-Telegram-Bot-Api-Secret-Token': secret}, timeout=25)
        offset = update['update_id'] + 1
        save_offset(offset)
        print(f'Telegram update delivered: {update["update_id"]}', flush=True)
    return offset


def main() -> None:
    token = os.environ['TELEGRAM_BOT_TOKEN']
    secret = os.environ['WEBHOOK_SECRET']
    api = f'https://api.telegram.org/bot{token}/getUpdates'
    offset = int(STATE.read_text(encoding='ascii')) if STATE.exists() else 0
    print('Telegram polling started', flush=True)
    while True:
        try:
            stage = 'getUpdates'
            result = post_json(api, {'offset': offset, 'timeout': 5, 'limit': 100, 'allowed_updates': ['message']}, timeout=15)
            if not result.get('ok'):
                raise RuntimeError('Telegram getUpdates returned an error')
            stage = 'local delivery'
            offset = deliver_updates(result['result'], offset, secret)
        except (HTTPError, URLError, TimeoutError, OSError, ValueError, KeyError, RuntimeError) as error:
            detail = f'HTTP {error.code}' if isinstance(error, HTTPError) else str(error).replace(token, 'REDACTED').replace(secret, 'REDACTED')
            print(f'Telegram {stage} retry: {detail}', file=sys.stderr, flush=True)
            offset = int(STATE.read_text(encoding='ascii')) if STATE.exists() else 0
            time.sleep(2)


if __name__ == '__main__':
    main()
