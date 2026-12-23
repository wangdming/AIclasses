#!/usr/bin/env python3
"""Serialize memory-heavy template alignment across worker processes on one host."""
import fcntl
import os
import sys
import tempfile
import time

if len(sys.argv) < 2:
    raise SystemExit('alignment command required')
lock_path = os.path.join(tempfile.gettempdir(), 'wswy-timed-template-align.lock')
descriptor = os.open(lock_path, os.O_CREAT | os.O_RDWR, 0o600)
started = time.monotonic()
fcntl.flock(descriptor, fcntl.LOCK_EX)
print(f'lock_wait_ms={round((time.monotonic() - started) * 1000)}', file=sys.stderr, flush=True)
os.set_inheritable(descriptor, True)
os.execv(sys.executable, [sys.executable, *sys.argv[1:]])
