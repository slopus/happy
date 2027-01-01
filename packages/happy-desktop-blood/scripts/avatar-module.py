"""Package the licensed Desktop shader and presets for the offline worker."""
import json
import sys
from pathlib import Path


def bundle(web):
    # Work only on staged copies. Keep the license on disk and in the cached
    # module. WebGL receives the original shader text, including final newlines.
    folder = web / 'assets/avatars/shader'
    inputs = [folder / name for name in ('table.json', 'avatar.vert', 'avatar.frag')]
    table, vertex, fragment = [p.read_bytes().decode('utf-8') for p in inputs]
    values = json.loads(table)
    if not isinstance(values, list) or len(values) != 200:
        raise ValueError('Expected all 200 Desktop avatar presets')
    license_text = (folder / 'LICENSE.txt').read_text(encoding='utf-8')
    header = ''.join('// ' + line + '\n' for line in license_text.splitlines())
    module = (header + f'export const table = {table.strip()};\n'
              f'export const vertex = {json.dumps(vertex)};\n'
              f'export const fragment = {json.dumps(fragment)};\n')
    (web / 'generated-data.mjs').write_text(module, encoding='utf-8')
    for source in inputs:
        source.unlink()
    # This is a Mac-only derived source, never fetched by the web worker.
    (folder / 'Generated.metal').unlink(missing_ok=True)


if __name__ == '__main__':
    bundle(Path(sys.argv[1]))
