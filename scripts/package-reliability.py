"""Package an already tested local build. Does not connect to or deploy a server."""
import hashlib
import io
import json
from pathlib import Path
import re
import tarfile
import sys

ROOT = Path(__file__).resolve().parent.parent
SOURCES = [
    'app/api/telegram/route.ts', 'app/page.tsx', 'app/layout.tsx',
    'lib/app-loading.ts', 'lib/load-diagnostics.ts', 'lib/app-data.ts', 'lib/schedule.ts', 'lib/boot-guard.ts',
    'build/sites-worker.ts', 'scripts/telegram-poller.py',
    'scripts/laundry-bot-poller.service', 'scripts/laundry-bot-sender.service',
    'docs/reliability-rollout.md', 'README.md',
    'next.config.ts', 'vite.config.ts',
]
SOURCES += ['lib/request-body.ts','app/api/app/route.ts','app/api/notifications/route.ts','app/api/notifications/claim/route.ts','app/api/notifications/complete/route.ts','lib/laundry-api.ts','lib/laundry-types.ts','lib/laundry-validation.ts','lib/notifications.ts','lib/notification-delivery.ts','lib/telegram.ts','lib/server.ts','db/schema.ts','scripts/notifications-sender.py','scripts/laundry-notifications.service','scripts/sheets-sync.py','scripts/migrate-database.mjs','docs/multi-machine-local.md','package.json','.env.example']
SOURCES += [path.relative_to(ROOT).as_posix() for folder in ('preview','drizzle') for path in (ROOT/folder).rglob('*') if path.is_file()]
UNCHANGED = ['package-lock.json', 'scripts/laundry-sheets.service']


def main():
    server = ROOT / 'dist/server/index.js'
    assert server.is_file(), 'Build first'
    content = server.read_text(encoding='utf-8')
    assert 'queue-v1' in content and 'Telegram unavailable' not in content, 'Unexpected Worker build'
    paths = [ROOT / name for name in SOURCES]
    for path in sorted((ROOT / 'dist').rglob('*')):
        if path.is_file() and not path.is_symlink() and not any(part.startswith(('.env', '.dev.vars')) for part in path.relative_to(ROOT).parts):
            paths.append(path)
    manifest = {'protocol': 'queue-v1', 'sources': SOURCES, 'files': {}, 'unchanged': {}}
    for path in paths:
        data = path.read_bytes()
        assert not re.search(rb'\b\d{7,12}:[A-Za-z0-9_-]{30,}\b|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----', data), 'Secret-like content: ' + str(path.relative_to(ROOT))
        manifest['files'][path.relative_to(ROOT).as_posix()] = hashlib.sha256(data).hexdigest()
    for name in UNCHANGED:
        manifest['unchanged'][name] = hashlib.sha256((ROOT / name).read_bytes()).hexdigest()
    target = ROOT / (sys.argv[1] if len(sys.argv) > 1 else 'work/laundry-reliability.tar.gz')
    target.parent.mkdir(exist_ok=True)
    with tarfile.open(target, 'w:gz') as archive:
        for path in paths:
            archive.add(path, arcname=path.relative_to(ROOT).as_posix(), recursive=False)
        data = json.dumps(manifest, indent=2).encode()
        info = tarfile.TarInfo('reliability-manifest.json'); info.size = len(data)
        archive.addfile(info, io.BytesIO(data))
    with tarfile.open(target) as archive:
        for name, expected in manifest['files'].items():
            assert hashlib.sha256(archive.extractfile(name).read()).hexdigest() == expected
    print('Release archive verified:', target, 'files:', len(paths), 'bytes:', target.stat().st_size)
    print('sha256:', hashlib.sha256(target.read_bytes()).hexdigest())


if __name__ == '__main__': main()
