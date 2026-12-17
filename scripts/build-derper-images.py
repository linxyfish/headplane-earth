#!/usr/bin/env python3
"""Make Linux derper Docker save archives for RouterOS with Go and Python 3.9+.

Use Debian/Ubuntu ca-certificates. Set GOPROXY=off for cached builds.
Reusing the same Go version and enabled Mozilla roots reproduces the IDs.
"""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[2]
VERSION = 'v1.102.5'
MODULE_SUM = 'h1:2jK9VxQU4Vq/tyR7f2U2NqINxU0pV7R14TDBFsfguHE='
ARCHES = ('arm64', 'amd64', 'arm', '386')


def digest(data):
    return hashlib.sha256(data).hexdigest()


def encode(value):
    return json.dumps(value, sort_keys=True, separators=(',', ':')).encode()


def public_roots():
    # Avoid the combined host CA bundle, which may contain local private roots.
    enabled = set(Path('/etc/ca-certificates.conf').read_text().splitlines())
    files = sorted(p for p in Path('/usr/share/ca-certificates/mozilla').glob('*.crt')
                   if 'mozilla/' + p.name in enabled and not p.is_symlink())
    if not files:
        raise SystemExit('No enabled Mozilla certificates in ca-certificates')
    return b''.join(p.read_bytes().strip() + b'\n' for p in files)


def archive(entries):
    # USTAR with uid, gid and mtime fixed to zero.
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode='w', format=tarfile.USTAR_FORMAT) as tar:
        for name, mode, data in entries:
            info = tarfile.TarInfo(name)
            info.mode = mode
            if data is None:
                info.type = tarfile.DIRTYPE
                tar.addfile(info)
            else:
                info.size = len(data)
                tar.addfile(info, io.BytesIO(data))
    return output.getvalue()


def docker_save(arch, binary, roots):
    layer = archive([
        ('data/', 0o700, None), ('etc/', 0o755, None),
        ('etc/ssl/', 0o755, None), ('etc/ssl/certs/', 0o755, None),
        ('etc/ssl/certs/ca-certificates.crt', 0o644, roots),
        ('derper', 0o755, binary),
    ])
    diff = digest(layer)
    config = {
        'architecture': arch, 'os': 'linux',
        'config': {'Entrypoint': ['/derper'], 'Env': ['HOME=/data']},
        'rootfs': {'type': 'layers', 'diff_ids': ['sha256:' + diff]},
        'history': [{'created_by': 'COPY derper ' + VERSION + ' and Mozilla CA roots'}],
    }
    if arch == 'arm':
        config['variant'] = 'v7'
    raw = encode(config)
    image_id = digest(raw)
    tag = VERSION + '-' + arch
    manifest = [{'Config': image_id + '.json', 'RepoTags': ['derper:' + tag],
                 'Layers': [diff + '/layer.tar']}]
    # Classic single-image Docker save with legacy layer metadata.
    return image_id, archive([
        (image_id + '.json', 0o644, raw), (diff + '/', 0o755, None),
        (diff + '/VERSION', 0o644, b'1.0'),
        (diff + '/json', 0o644, encode(dict(config, id=diff))),
        (diff + '/layer.tar', 0o644, layer),
        ('manifest.json', 0o644, encode(manifest)),
        ('repositories', 0o644, encode({'derper': {tag: diff}})),
    ])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('arch', nargs='*', help='defaults to arm64 amd64 arm (v7) 386')
    parser.add_argument('--output', type=Path, default=ROOT / 'dist/derper' / VERSION / 'images')
    args = parser.parse_args()
    if set(args.arch) - set(ARCHES):
        parser.error('supported architectures: ' + ', '.join(ARCHES))
    tmp = ROOT / '.tmp'
    tmp.mkdir(exist_ok=True)
    args.output.mkdir(parents=True, exist_ok=True)
    roots = public_roots()
    env = dict(os.environ, GOWORK='off', GOFLAGS='', CGO_ENABLED='0', GOOS='linux',
               GOARM='7', GOARM64='v8.0', GOAMD64='v1', GO386='sse2')
    version = VERSION[1:]
    flags = ('-s -w -buildid= -X tailscale.com/version.longStamp=' + version +
             ' -X tailscale.com/version.shortStamp=' + version)
    with tempfile.TemporaryDirectory(prefix='derper.', dir=tmp) as work:
        module = json.loads(subprocess.check_output(
            ['go', 'mod', 'download', '-json', 'tailscale.com@' + VERSION], cwd=work, env=env))
        if module['Sum'] != MODULE_SUM:
            raise SystemExit('Unexpected tailscale.com module checksum')
        print(subprocess.check_output(['go', 'version'], cwd=module['Dir'], env=env,
                                      text=True).strip(), 'CA sha256:' + digest(roots))
        binary = Path(work) / 'derper'
        for arch in args.arch or ARCHES:
            subprocess.run(['go', 'build', '-mod=readonly', '-trimpath', '-buildvcs=false',
                            '-ldflags', flags, '-o', binary, './cmd/derper'],
                           cwd=module['Dir'], env=dict(env, GOARCH=arch), check=True)
            image_id, data = docker_save(arch, binary.read_bytes(), roots)
            path = args.output / ('derper-' + arch + '.tar')
            if path.exists():
                if path.read_bytes() != data:
                    raise SystemExit(f'{path} differs, specify a separate --output directory')
            else:
                with path.open('xb') as out:
                    out.write(data)
            print(f'{path} sha256:{image_id}', flush=True)


if __name__ == '__main__':
    main()
