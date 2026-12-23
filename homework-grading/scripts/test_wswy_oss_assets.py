import io
import sqlite3
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
import wswy_oss_assets as assets
from wswy_oss_recover import recover


class FakeStore:
    def __init__(self):
        self.objects = {}

    def get_object(self, key):
        data = self.objects[key]
        response = io.BytesIO(data)
        response.headers = {'x-oss-server-side-encryption': 'AES256', 'Content-Length': str(len(data))}
        return response

    def write(self, key, data):
        self.objects[key] = data
        assets.check(self, key, assets.digest(data), len(data))


class AssetsTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.store = FakeStore()
        self.db = sqlite3.connect(':memory:')
        self.addCleanup(self.db.close)
        (self.root / 'images').mkdir()
        self.photo = self.root / 'class-images/a/photo.jpg'
        self.photo.parent.mkdir(parents=True)
        self.photo.write_bytes(b'photo')
        mock = patch.object(assets, 'save_verified', FakeStore.write)
        mock.start()
        self.addCleanup(mock.stop)

    def run_copy(self, verify=False):
        return assets.replicate(self.store, self.root, self.db, verify)

    def test_excludes_temp_and_symlinks(self):
        for p in ['.job/1.jpg', 'photo.jpg.views/1.jpg', 'a.json', '.tmp.png']:
            f = self.photo.parent / p
            f.parent.mkdir(exist_ok=True)
            f.write_bytes(b'ignored')
        (self.root / 'images/other.jpg').symlink_to(self.photo)
        (self.root / 'images/folder').symlink_to(self.photo.parent)
        self.assertEqual(self.run_copy()['files'], 1)
        self.assertEqual(self.run_copy()['checked'], 0)
        self.assertEqual(self.run_copy(True)['checked'], 1)
        self.assertNotIn('photo', next(iter(self.store.objects)))

    def test_distinct_classes_and_revisions(self):
        b = self.root / 'class-images/b/photo.jpg'
        b.parent.mkdir()
        b.write_bytes(b'photo')
        self.assertEqual(self.run_copy()['checked'], 2)
        self.photo.write_bytes(b'new')
        self.assertEqual(self.run_copy()['checked'], 1)
        self.assertEqual(len(self.store.objects), 3)

    def test_verified_recovery(self):
        self.run_copy()
        dest = self.root / 'recovery'
        item = 'class-images/a/photo.jpg'
        manifest = [assets.digest(b'photo') + '  ' + item]
        self.assertEqual(recover(self.store, manifest, dest), (1, 5))
        self.assertEqual((dest / item).read_bytes(), b'photo')
        with self.assertRaises(FileExistsError):
            recover(self.store, manifest, dest)
        with self.assertRaises(ValueError):
            recover(self.store, [assets.digest(b'photo') + '  images/../a.jpg'], self.root / 'invalid')
        self.store.objects[next(iter(self.store.objects))] = b'wrong'
        with self.assertRaises(ValueError):
            recover(self.store, manifest, self.root / 'bad')
        self.assertFalse((self.root / 'bad' / item).exists())

    def test_clean_only_missing_cache_after_complete_sync(self):
        self.run_copy()
        self.photo.unlink()
        self.run_copy()
        self.assertEqual(self.db.execute('SELECT count(*) FROM verified').fetchone()[0], 1)
        (self.root / 'images/live.jpg').write_bytes(b'live')
        with patch.object(assets, 'save_verified', side_effect=OSError()):
            with self.assertRaises(OSError):
                self.run_copy()
        self.assertEqual(self.db.execute('SELECT count(*) FROM verified').fetchone()[0], 1)
        self.run_copy()
        self.assertEqual(self.db.execute('SELECT path FROM verified').fetchall(), [('images/live.jpg',)])
        self.assertEqual(len(self.store.objects), 2)

    def test_corruption(self):
        self.run_copy()
        self.store.objects[next(iter(self.store.objects))] = b'wrong'
        with self.assertRaises(ValueError):
            self.run_copy(True)

    def test_failure_resumable(self):
        with patch.object(assets, 'save_verified', side_effect=OSError()):
            with self.assertRaises(OSError):
                self.run_copy()
        self.assertEqual(self.run_copy()['checked'], 1)
        self.assertEqual(self.photo.read_bytes(), b'photo')


if __name__ == '__main__':
    unittest.main()
