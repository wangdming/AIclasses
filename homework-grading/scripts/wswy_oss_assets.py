"""Private, additive asset replication. No credentials on disk or public ACLs."""
import argparse
import hashlib
import json
import os
import sqlite3
import stat
import sys
import time
from pathlib import Path
from urllib.request import build_opener, ProxyHandler, Request

ROOT = Path('/var/lib/eshuxiushi-grading')
STATE = Path('/var/lib/wswy-assets/verified.sqlite')
BUCKET = 'example-school-assets'
ENDPOINT = 'https://oss-cn-shanghai-internal.aliyuncs.com'
FORMATS = {'.jpeg', '.jpg', '.png', '.webp', '.heic', '.pdf'}
PREFIX = 'production/objects/v1/'
MAX_BYTES = 128 * 1024 * 1024


def instance_credentials():
    http = build_opener(ProxyHandler({}))
    base = 'http://100.100.100.200/latest/'
    token = http.open(Request(base + 'api/token', method='PUT', headers={
        'X-aliyun-ecs-metadata-token-ttl-seconds': '60'}), timeout=4).read().decode()

    def meta(suffix):
        req = Request(base + 'meta-data/ram/security-credentials/' + suffix,
                      headers={'X-aliyun-ecs-metadata-token': token})
        return http.open(req, timeout=4).read().decode().strip()

    name = meta('')
    if name.lower() != 'exampleassetsrole':
        raise RuntimeError('unexpected role')
    key = json.loads(meta(name))
    if key['Code'] != 'Success':
        raise RuntimeError('role unavailable')
    return key


def client(key=None):
    import oss2
    key = key or instance_credentials()
    auth = oss2.StsAuth(key['AccessKeyId'], key['AccessKeySecret'],
                        key['SecurityToken'], auth_version='v4')
    return oss2.Bucket(auth, ENDPOINT, BUCKET, region='cn-shanghai',
                       connect_timeout=15, enable_crc=True)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def save_verified(bucket, key, data):
    import oss2
    if not key.startswith(PREFIX) or '..' in key:
        raise ValueError('scope')
    try:
        bucket.put_object(key, data, headers={
            'x-oss-forbid-overwrite': 'true', 'x-oss-server-side-encryption': 'AES256',
            'Cache-Control': 'private, no-store', 'Content-Type': 'application/octet-stream'})
    except oss2.exceptions.ServerError as exc:
        if exc.status != 409 or exc.code != 'FileAlreadyExists':
            raise
    check(bucket, key, digest(data), len(data))


def check(bucket, key, expected, size):
    result = bucket.get_object(key)
    if result.headers.get('x-oss-server-side-encryption') != 'AES256':
        raise ValueError('encryption')
    if int(result.headers['Content-Length']) != size:
        raise ValueError('length')
    actual = hashlib.sha256()
    for chunk in iter(lambda: result.read(262144), b''):
        actual.update(chunk)
    if actual.hexdigest() != expected:
        raise ValueError('digest')


def selected(root):
    for folder in ('class-images', 'images'):
        base = root / folder
        if base.is_symlink() or not base.is_dir():
            raise ValueError('source')
        def fail(error):
            raise error
        for path, dirs, files in os.walk(base, onerror=fail):
            dirs[:] = sorted(d for d in dirs if not d.startswith('.') and
                             not d.endswith('.views') and not (Path(path) / d).is_symlink())
            for name in sorted(files):
                f = Path(path) / name
                if name.startswith('.') or f.suffix.lower() not in FORMATS:
                    continue
                if stat.S_ISREG(f.lstat().st_mode) and f.resolve() == f:
                    yield f


def signature(info):
    return f'{info.st_dev}:{info.st_ino}:{info.st_size}:{info.st_mtime_ns}:{info.st_ctime_ns}'


def replicate(bucket, root, database, verify=False):
    database.execute('CREATE TABLE IF NOT EXISTS verified(path TEXT PRIMARY KEY, '
                     'stamp TEXT, object_key TEXT, sha TEXT, size INTEGER)')
    current = set()
    count = changed = total = 0
    for f in selected(root):
        path = f.relative_to(root).as_posix()
        current.add(path)
        before = f.lstat()
        stamp = signature(before)
        previous = database.execute('SELECT stamp,object_key,sha,size FROM verified WHERE path=?',
                                    (path,)).fetchone()
        count += 1
        total += before.st_size
        if previous and previous[0] == stamp and not verify:
            continue
        if not 0 < before.st_size <= MAX_BYTES:
            raise ValueError('size')
        with os.fdopen(os.open(f, os.O_RDONLY | os.O_NOFOLLOW), 'rb') as source:
            if signature(os.fstat(source.fileno())) != stamp:
                raise RuntimeError('changed')
            data = source.read(MAX_BYTES + 1)
        if signature(f.lstat()) != stamp or len(data) != before.st_size:
            raise RuntimeError('changed')
        sha = digest(data)
        key = PREFIX + digest(path.encode()) + '/' + sha
        if verify:
            if not previous or previous[1:] != (key, sha, len(data)):
                raise ValueError('missing verified version')
            check(bucket, key, sha, len(data))
        else:
            save_verified(bucket, key, data)
            if signature(f.lstat()) != stamp:
                raise RuntimeError('changed')
            with database:
                database.execute('INSERT OR REPLACE INTO verified VALUES(?,?,?,?,?)',
                                 (path, stamp, key, sha, len(data)))
        changed += 1
    if not verify and current:
        # This is a local upload cache only. Keep all immutable OSS revisions.
        stale = [row for row in database.execute('SELECT path FROM verified')
                 if row[0] not in current and not os.path.lexists(root / row[0])]
        with database:
            database.executemany('DELETE FROM verified WHERE path=?', stale)
    return {'files': count, 'checked': changed, 'bytes': total}


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument('mode', choices=['probe', 'sync', 'verify'])
    mode = parser.parse_args().mode
    bucket = client()
    if mode == 'probe':
        data = b'wswy storage connectivity v1\n'
        key = PREFIX + 'probe/' + digest(data)
        save_verified(bucket, key, data)
        print('probe ok: private endpoint, AES256, SHA256')
    else:
        db = sqlite3.connect(STATE)
        try:
            print(json.dumps(replicate(bucket, ROOT, db, mode == 'verify')))
        finally:
            db.close()


if __name__ == '__main__':
    try:
        main()
    except Exception as exc:
        # SDK errors can contain signatures, URLs and file names.
        print('asset operation failed', type(exc).__name__, getattr(exc, 'status', ''),
              getattr(exc, 'code', ''), file=sys.stderr)
        sys.exit(1)
