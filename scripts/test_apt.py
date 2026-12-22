"""Exercise the package-host builder with a disposable key and no network."""
import gzip
import os
import subprocess
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from email.utils import format_datetime
from pathlib import Path
from unittest.mock import patch

import apt_site as apt


class Snapshot(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.site = self.root / 'out'
        self.site.mkdir()
        self.src = self.root / 'apt'
        self.suite = self.src / 'trixie'
        self.index = self.suite / 'dists/trixie'
        self.binary = self.index / 'main/binary-amd64'
        self.binary.mkdir(parents=True)
        self.env = dict(os.environ, GNUPGHOME=temp.name, LC_ALL='C')
        self.gpg('--passphrase', '', '--quick-gen-key', 'APT test', 'ed25519', 'sign', '1d')
        self.addCleanup(subprocess.run, ['gpgconf', '--kill', 'gpg-agent'], env=self.env, check=True)
        key = self.gpg('--export')
        self.key = patch.object(apt, 'PIN', apt.sha(key))
        self.key.start()
        self.addCleanup(self.key.stop)
        self.source = self.suite / 'vtium-trixie.sources'
        self.source.write_text(apt.source('trixie', self.gpg('--armor', '--export').decode()))
        packages = ''
        self.routes = self.suite / 'routes.tsv'
        routes = ''
        for name, arch in [('vtium', 'amd64'), ('vtium-terminfo', 'all')]:
            filename = f'pool/{name}_0.1.0~alpha.18-1_{arch}.deb'
            digest = apt.sha(name.encode())
            packages += f'Package: {name}\nArchitecture: {arch}\nVersion: 0.1.0~alpha.18-1\nFilename: {filename}\nSHA256: {digest}\n\n'
            asset = filename[5:].replace('~', '-')
            url = f'https://github.com/vtium/vtium-debian/releases/download/debian-trixie-amd64-v0.1.0-alpha.18-1/{asset}'
            routes += f'{filename}\t{url}\t{digest}\n'
        self.routes.write_text(routes)
        self.packages = self.binary / 'Packages'
        self.packages.write_text(packages)
        (self.binary / 'Packages.gz').write_bytes(gzip.compress(packages.encode()))
        self.sign()

    def gpg(self, *args, data=None):
        return subprocess.check_output(['gpg', '--batch', '--no-options', *args], input=data, env=self.env)

    def sign(self, age=0):
        start = datetime.now(timezone.utc) - timedelta(days=age)
        text = ('Origin: vtium\nSuite: trixie\nCodename: trixie\nComponents: main\nArchitectures: amd64\n'
                f'Date: {format_datetime(start)}\nValid-Until: {format_datetime(start + timedelta(days=7))}\nSHA256:\n')
        for f in self.binary.iterdir():
            text += f' {apt.sha(f.read_bytes())} {f.stat().st_size} main/binary-amd64/{f.name}\n'
        (self.index / 'InRelease').write_bytes(self.gpg('--clearsign', data=text.encode()))

    def stage(self):
        apt.stage(self.src, self.site)

    def test_routes(self):
        self.stage()
        config = (self.site / 'apt.conf').read_text()
        self.assertEqual(config.count('return 302'), 2)
        self.assertIn('location = /apt/vtium-trixie.sources ', config)
        self.assertNotIn('noble', config)
        self.assertEqual((self.site / 'packages/apt/vtium-trixie.sources').read_bytes(), self.source.read_bytes())
        self.assertFalse(list(self.site.rglob('*.deb')))

    def test_previous_revision(self):
        row = self.routes.read_text().splitlines()[0]
        previous = self.root / 'apt-history.tsv'
        previous.write_text('trixie\t' + row.replace('alpha.18', 'alpha.17') + '\n')
        self.stage()
        self.assertEqual((self.site / 'apt.conf').read_text().count('return 302'), 3)
        previous.write_text('trixie\t' + row[:-64] + '0'*64 + '\n')
        with self.assertRaisesRegex(ValueError, 'revision changed'):
            self.stage()

    def test_rejections(self):
        for path, change in [
            (self.source, lambda b: b + b'\nTypes: deb\nTrusted: yes\n'),
            (self.routes, lambda b: b.replace(b'github.com', b'example.com')),
            (self.routes, lambda b: b + b),
            (self.packages, lambda b: b + b'X'),
            (self.index / 'InRelease', lambda b: b.replace(b'Origin: vtium', b'Origin: wrong')),
        ]:
            before = path.read_bytes()
            path.write_bytes(change(before))
            with self.assertRaises((ValueError, subprocess.CalledProcessError), msg=str(path)):
                self.stage()
            path.write_bytes(before)
        self.sign(age=8)
        with self.assertRaisesRegex(ValueError, 'expired'):
            self.stage()
        with patch.object(apt, 'PIN', '0'*64), self.assertRaisesRegex(ValueError, 'key'):
            self.stage()


if __name__ == '__main__':
    unittest.main()
