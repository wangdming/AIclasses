"""Recover only files from an explicit, trusted backup manifest into a fresh directory."""
import argparse
import hashlib
import os
from pathlib import Path
import re
import sys

from wswy_oss_assets import client, digest, FORMATS, MAX_BYTES, PREFIX


def recover(bucket, manifest, target):
    if not target.is_absolute() or target.parent.resolve() != target.parent:
        raise ValueError('unsafe destination')
    target.mkdir(mode=0o700, exist_ok=False)
    count = total = 0
    for line in manifest:
        checksum, separator, relative = line.rstrip('\n').partition('  ')
        if not separator or not re.fullmatch('[0-9a-f]{64}', checksum):
            raise ValueError('invalid checksum')
        path = Path(relative)
        if not path.parts or path.as_posix() != relative or path.is_absolute() or '..' in path.parts:
            raise ValueError('invalid path')
        if path.parts[0] not in ('images', 'class-images') or path.suffix.lower() not in FORMATS:
            continue
        if any(s.startswith('.') or s.endswith('.views') for s in path.parts):
            continue
        dest = target / path
        dest.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        key = PREFIX + digest(relative.encode()) + '/' + checksum
        obj = bucket.get_object(key)
        size = int(obj.headers['Content-Length'])
        if obj.headers.get('x-oss-server-side-encryption') != 'AES256' or not 0 < size <= MAX_BYTES:
            raise ValueError('invalid object')
        actual = hashlib.sha256()
        tmp = dest.with_name('.' + dest.name + '.partial')
        with tmp.open('xb') as out:
            for buf in iter(lambda: obj.read(262144), b''):
                if out.tell() + len(buf) > size:
                    raise ValueError('invalid length')
                actual.update(buf)
                out.write(buf)
            if out.tell() != size or actual.hexdigest() != checksum:
                raise ValueError('invalid content')
            out.flush()
            os.fsync(out.fileno())
        os.link(tmp, dest)
        tmp.unlink()
        count += 1
        total += size
    if not count:
        raise ValueError('no files selected')
    return count, total


if __name__ == '__main__':
    os.umask(0o077)
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('new_directory', type=Path)
    args = cli.parse_args()
    try:
        print('Recovered files and bytes:', *recover(client(), sys.stdin, args.new_directory))
    except Exception as error:
        print('Recovery failed:', type(error).__name__, file=sys.stderr)
        sys.exit(1)
