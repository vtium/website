"""Stage the reviewed APT files and exact nginx routes. Never copy a package."""
import gzip
import hashlib
import re
import subprocess
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from email.parser import Parser
from email.utils import parsedate_to_datetime
from pathlib import Path

# ci/release.gpg at vtium/vtium-debian commit 13c61dad5cedf02926ace55e30d1e83b6e8315c4.
PIN = 'b9f4be6e493f54e1f3ede15878900b08869f74490977fc58b317af8f0ad3d452'
SUITES = {'trixie': '', 'noble': '~ubuntu24.04', 'resolute': '~ubuntu26.04'}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def need(condition, message):
    if not condition:
        raise ValueError(message)


def source(suite, armor):
    key = ''.join('  ' + (line or '.') + '\n' for line in armor.splitlines())
    return (f'Types: deb\nURIs: https://packages.vtium.org/apt\nSuites: {suite}\n'
            f'Components: main\nArchitectures: amd64\nSigned-By:\n{key}')


def verify(suite, config, signed):
    lines = config.splitlines()[6:]
    armor = ''.join((line[2:] if line != '  .' else '') + '\n' for line in lines)
    need(source(suite, armor) == config and re.fullmatch(
        r'-----BEGIN PGP PUBLIC KEY BLOCK-----\n\n[A-Za-z0-9+/=\n]+-----END PGP PUBLIC KEY BLOCK-----\n',
        armor), 'Unexpected APT source or key format')
    with tempfile.TemporaryDirectory() as home:
        key = subprocess.check_output(['gpg', '--batch', '--no-options', '--homedir', home, '--dearmor'],
                                      input=armor.encode())
        need(sha(key) == PIN, 'Unexpected APT key')
        ring = Path(home) / 'public.gpg'
        ring.write_bytes(key)
        need(signed.startswith(b'-----BEGIN PGP SIGNED MESSAGE-----\n'), 'Expected a clearsigned InRelease')
        clear = subprocess.check_output(['gpgv', '--homedir', home, '--keyring', str(ring), '--output', '-', '-'],
                                        input=signed)
    return Parser().parsestr(clear.decode())


def route(suite, path):
    # Derive the only allowed URL from the package name, suite and revision.
    suffix = re.escape(SUITES[suite])
    match = re.fullmatch(r'pool/(vtium|vtium-terminfo)_([0-9]+\.[0-9]+\.[0-9]+(?:~alpha\.[0-9]+)?-[1-9][0-9]*)'
                         + suffix + r'_(amd64|all)\.deb', path)
    need(match, 'Invalid pool path')
    name, version, arch = match.groups()
    need(arch == ('amd64' if name == 'vtium' else 'all'), 'Unexpected architecture')
    os = 'debian' if suite == 'trixie' else 'ubuntu'
    tag = f'{os}-{suite}-amd64-v{version.replace("~", "-")}'
    return 'https://github.com/vtium/vtium-debian/releases/download/' + tag + '/' + path[5:].replace('~', '-')


def snapshot(folder, now):
    suite = folder.name
    need(suite in SUITES, 'Unknown APT suite')
    top = 'dists/' + suite + '/'
    prefix = 'main/binary-amd64/'
    names = [f'vtium-{suite}.sources', top + 'InRelease', top + prefix + 'Packages', top + prefix + 'Packages.gz']
    files = {name: (folder / name).read_bytes() for name in names}
    release = verify(suite, files[names[0]].decode(), files[names[1]])
    for field, value in [('Origin', 'vtium'), ('Suite', suite), ('Codename', suite),
                         ('Architectures', 'amd64'), ('Components', 'main')]:
        need(release.get_all(field) == [value], f'Unexpected {field}')
    start, end = (parsedate_to_datetime(release[f]) for f in ['Date', 'Valid-Until'])
    need(start <= now < end and end - start <= timedelta(days=7), 'Index expired or outside validity window')
    expected = sorted((sha(files[n]), str(len(files[n])), n[len(top):]) for n in names[2:])
    actual = sorted(tuple(line.split()) for line in release['SHA256'].splitlines() if line.strip())
    need(actual == expected, 'Signed index digests differ')
    need(gzip.decompress(files[names[3]]) == files[names[2]], 'Compressed index differs')
    entries = [Parser().parsestr(row) for row in files[names[2]].decode().strip().split('\n\n')]
    need(sorted(p['Package'] for p in entries) == ['vtium', 'vtium-terminfo']
         and len({p['Version'] for p in entries}) == 1, 'Expected one matching package pair')
    routes = {}
    for package in entries:
        path, digest = package['Filename'], package['SHA256']
        need(path == 'pool/{Package}_{Version}_{Architecture}.deb'.format_map(package)
             and re.fullmatch('[0-9a-f]{64}', digest), 'Invalid package metadata')
        routes[path] = (route(suite, path), digest)
    expected_rows = sorted('\t'.join([path, url, digest]) for path, (url, digest) in routes.items())
    need(sorted((folder / 'routes.tsv').read_text().splitlines()) == expected_rows, 'Redirect map differs')
    return files, routes, end


def stage(root, site):
    files, routes = {}, {}
    now = datetime.now(timezone.utc)
    if root.exists():
        need(not root.is_symlink() and not any(f.is_symlink() for f in root.rglob('*')), 'Unexpected symlink')
        for folder in sorted(root.iterdir()):
            metadata, mapping, expiry = snapshot(folder, now)
            print(folder.name, 'valid until', expiry.isoformat())
            files.update(metadata)
            routes.update(mapping)
    # Keep exact redirects for packages named in older cached indexes.
    history = root.parent / 'apt-history.tsv'
    if history.exists():
        need(not history.is_symlink(), 'Unexpected history symlink')
        for row in history.read_text().splitlines():
            suite, path, url, digest = row.split('\t')
            need(suite in SUITES and route(suite, path) == url and re.fullmatch('[0-9a-f]{64}', digest),
                 'Invalid historical route')
            need(routes.setdefault(path, (url, digest)) == (url, digest), 'Existing revision changed')
    config = []
    for name, data in sorted(files.items()):
        out = site / 'packages' / 'apt' / name
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(data)
        config.append(f'location = /apt/{name} {{ add_header Cache-Control "no-cache"; try_files $uri =404; }}')
    for name, (url, _) in sorted(routes.items()):
        config.append(f'location = /apt/{name} {{ return 302 {url}; }}')
    (site / 'apt.conf').write_text('\n'.join(config) + '\n')


if __name__ == '__main__':
    stage(Path('packages/apt'), Path(sys.argv[1]))
