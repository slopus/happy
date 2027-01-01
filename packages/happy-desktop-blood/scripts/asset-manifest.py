"""Build a deterministic list of the static files the browser may cache."""
import base64
import hashlib
import json
import sys
from pathlib import Path


def static_file(name):
    return (name in {'index.html', 'happy.wasm'} or
            ('/' not in name and name.endswith('.mjs')) or
            (name.startswith('assets/') and name.endswith(('.png', '.webp', '.ttf', '.woff2'))))


def manifest(root, source):
    assets = {}
    for file in sorted(root.rglob('*')):
        name = file.relative_to(root).as_posix()
        if file.is_file() and static_file(name):
            if file.is_symlink() or not file.resolve().is_relative_to(root.resolve()):
                raise ValueError(f'Unexpected asset link {name}')
            digest = hashlib.sha256(file.read_bytes()).digest()
            assets[name] = 'sha256-' + base64.b64encode(digest).decode('ascii')
    if not {'index.html', 'happy.wasm', 'io.mjs', 'surface.mjs', 'grain.mjs',
            'generated.mjs', 'generated-worker.mjs', 'generated-data.mjs',
            'avatar.mjs', 'avatar-worker.mjs', 'local.mjs', 'local-worker.mjs'} <= assets.keys():
        raise ValueError('Incomplete static app')
    data = json.dumps(assets, sort_keys=True, separators=(',', ':'))
    worker = source.read_bytes()
    version = hashlib.sha256(data.encode() + worker).hexdigest()
    header = f'const version = "{version}"; const assets = {data};\n'
    (root / 'offline.js').write_bytes(header.encode() + worker)
    print(f'{len(assets)} public assets verified for browser restore')


if __name__ == '__main__':
    manifest(Path(sys.argv[1]), Path(sys.argv[2]))
