"""Restricted, local-only OSS transport. The web service has no IMDS access."""
import base64
import datetime as dt
import hashlib
import hmac
import json
import os
import re
import secrets
import socketserver
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler
from pathlib import Path
from wswy_oss_assets import (instance_credentials, client, digest, signature, BUCKET,
                             STATE, ROOT, PREFIX, FORMATS)

STAGE = 'production/staging/'
PUBLIC = 'https://' + BUCKET + '.oss-cn-shanghai.aliyuncs.com'
UPLOAD_MAX = 25 * 1024 * 1024
SOCKET = '/run/wswy-oss/gateway.sock'
lock = threading.Lock()
cached = None


def credentials():
    global cached
    with lock:
        if not cached or cached[0] < time.monotonic():
            key = instance_credentials()
            remaining = dt.datetime.fromisoformat(key['Expiration'].replace('Z', '+00:00')).timestamp() - time.time()
            if remaining < 420:
                raise ValueError('refresh')
            cached = (time.monotonic() + min(300, remaining - 420), key)
        return cached[1]


def upload_policy(key, size, auth):
    if not re.fullmatch(STAGE + r'[0-9a-f]{64}', key) or type(size) != int or not 1 <= size <= UPLOAD_MAX:
        raise ValueError('invalid object')
    now = dt.datetime.now(dt.timezone.utc)
    today = now.strftime('%Y%m%d')
    scope = [today, 'cn-shanghai', 'oss', 'aliyun_v4_request']
    fields = {'key': key, 'x-oss-signature-version': 'OSS4-HMAC-SHA256',
              'x-oss-credential': '/'.join([auth['AccessKeyId'], *scope]),
              'x-oss-date': now.strftime('%Y%m%dT%H%M%SZ'),
              'x-oss-security-token': auth['SecurityToken'],
              'x-oss-forbid-overwrite': 'true', 'x-oss-server-side-encryption': 'AES256',
              'success_action_status': '204'}
    policy = {'expiration': (now + dt.timedelta(seconds=300)).strftime('%Y-%m-%dT%H:%M:%S.000Z'),
              'conditions': [{'bucket': BUCKET}, ['content-length-range', size, size],
                             *({k: v} for k, v in fields.items())]}
    encoded = base64.b64encode(json.dumps(policy, separators=(',', ':')).encode())
    signing_key = ('aliyun_v4' + auth['AccessKeySecret']).encode()
    for value in scope:
        signing_key = hmac.digest(signing_key, value.encode(), 'sha256')
    fields.update(policy=encoded.decode())
    fields['x-oss-signature'] = hmac.new(signing_key, encoded, hashlib.sha256).hexdigest()
    return {'url': PUBLIC + '/', 'fields': fields}


def signed_get(key, auth):
    import oss2
    if not re.fullmatch(PREFIX + r'[0-9a-f]{64}/[0-9a-f]{64}', key) and not re.fullmatch(STAGE + r'render/[0-9a-f]{64}', key):
        raise ValueError('key')
    bucket = oss2.Bucket(client(auth).auth, 'https://oss-cn-shanghai.aliyuncs.com',
                          BUCKET, region='cn-shanghai')
    return bucket.sign_url('GET', key, 90, slash_safe=True)


def verified_file(rel, root=ROOT, state=STATE):
    path = root / rel
    if (not rel.startswith('class-images/') or path.resolve() != path or
            path.relative_to(root).as_posix() != rel or path.suffix.lower() not in FORMATS
            or any(part.startswith('.') or part.endswith('.views') for part in Path(rel).parts)):
        return None
    stamp = signature(path.stat())
    db = sqlite3.connect(state.as_uri() + '?mode=ro', uri=True, timeout=0.15)
    try:
        row = db.execute('SELECT stamp,object_key,sha,size FROM verified WHERE path=?', (rel,)).fetchone()
    finally:
        db.close()
    if row and row[0] == stamp and row[1] == PREFIX + digest(rel.encode()) + '/' + row[2]:
        return {'key': row[1], 'sha256': row[2], 'size': row[3]}
    return None


def pull(key, size, sha):
    if not re.fullmatch(STAGE + r'[0-9a-f]{64}', key) or not 1 <= size <= UPLOAD_MAX:
        raise ValueError('invalid staging')
    obj = client(credentials()).get_object(key)
    if int(obj.headers['Content-Length']) != size or obj.headers.get('x-oss-server-side-encryption') != 'AES256':
        raise ValueError('header')
    data = obj.read(size + 1)
    if len(data) != size or digest(data) != sha:
        raise ValueError('checksum')
    return data


def publish(data, key=None):
    auth = credentials()
    key = key or STAGE + 'render/' + secrets.token_hex(32)
    b = client(auth)
    headers = {'x-oss-server-side-encryption': 'AES256', 'x-oss-forbid-overwrite': 'true',
               'Cache-Control': 'private, no-store', 'Content-Type': 'application/octet-stream'}
    b.put_object(key, data, headers=headers)
    return {'url': signed_get(key, auth), 'sha256': digest(data), 'size': len(data)}


def issue_read(rel):
    found = verified_file(rel)
    if found:
        return {'url': signed_get(found['key'], credentials()),
                'sha256': found['sha256'], 'size': found['size']}
    if not re.fullmatch(r'parent-homework/(?:[a-f0-9-]{36}/){2}[a-f0-9-]{36}', rel) and not re.fullmatch(r'class-images/[a-f0-9-]{36}/[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp|heic)(?:\.views/sheet-v1-[xy]\.jpg)?', rel):
        return None
    path = ROOT / rel
    if path.resolve() != path or not path.is_file() or path.stat().st_size > UPLOAD_MAX:
        return None
    with open(path, 'rb', opener=lambda p, flags: os.open(p, flags | os.O_NOFOLLOW)) as f:
        data = f.read(UPLOAD_MAX + 1)
    if not data or len(data) > UPLOAD_MAX:
        return None
    # Previews and not-yet-mirrored files use only the one-day temporary namespace.
    return publish(data)


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        try:
            length = int(self.headers['Content-Length'])
            if length <= 0 or length > (UPLOAD_MAX if self.path == '/render' else 4096):
                raise ValueError('length')
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise ValueError('length')
            args = None if self.path == '/render' else json.loads(raw)
            if self.path == '/render':
                if not raw.startswith(b'\x89PNG\r\n\x1a\n'):
                    raise ValueError('format')
                data = json.dumps(publish(raw)).encode()
            elif self.path == '/read':
                obj = issue_read(args['path'])
                if not obj:
                    self.send_error(404)
                    return
                data = json.dumps(obj).encode()
            elif self.path == '/issue':
                data = json.dumps(upload_policy(STAGE + secrets.token_hex(32), args['size'], credentials())).encode()
            elif self.path == '/pull':
                data = pull(args['key'], args['size'], args['sha256'])
            else:
                raise ValueError('action')
            self.send_response(200)
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except Exception:
            self.send_error(503)


class Gateway(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
    daemon_threads = True
    gate = threading.BoundedSemaphore(8)

    def process_request(self, request, addr):
        request.settimeout(30)
        if not self.gate.acquire(False):
            return self.shutdown_request(request)
        super().process_request(request, addr)

    def process_request_thread(self, request, addr):
        try:
            super().process_request_thread(request, addr)
        finally:
            self.gate.release()

    def handle_error(self, request, addr):
        pass


if __name__ == '__main__':
    os.umask(0o077)
    Path(SOCKET).unlink(missing_ok=True)
    with Gateway(SOCKET, Handler) as server:
        server.serve_forever()
