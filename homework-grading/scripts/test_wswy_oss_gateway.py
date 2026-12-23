import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch
import wswy_oss_gateway as g


class GatewayTest(unittest.TestCase):
    def test_view(self):
        with tempfile.TemporaryDirectory() as name, patch.object(g, 'ROOT', Path(name).resolve()), patch.object(g, 'publish', side_effect=lambda b: b):
            rel = 'class-images/' + str(uuid.uuid4()) + '/sample.png.views/sheet-v1-x.jpg'
            f = g.ROOT / rel
            f.parent.mkdir(parents=True)
            f.write_bytes(b'page')
            self.assertEqual(g.issue_read(rel), b'page')
            self.assertIsNone(g.issue_read('../foo'))
            f.unlink()
            f.symlink_to('/etc/hosts')
            self.assertIsNone(g.issue_read(rel))

    def test_key_boundary(self):
        for k in [g.PREFIX + '0'*64, g.STAGE + 'render/' + '1'*64, g.STAGE + '../']:
            with self.assertRaises(ValueError):
                g.upload_policy(k, 10, {})
