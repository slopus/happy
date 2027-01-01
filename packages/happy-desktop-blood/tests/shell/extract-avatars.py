"""Rebuild the public avatar resources from the Desktop renderer source.

Usage: python3 -B tests/shell/extract-avatars.py /path/to/happy-desktop
No renderer code is executed. Reject new expressions or a changed table shape.
"""

import collections
import json
from pathlib import Path
import re
import sys


def extract(ui):
    src = ui / 'src/avatarShader'
    shader = (src / 'shaderSource.ts').read_text()
    result = {}
    for name, ext in [('VERTEX', 'vert'), ('FRAGMENT', 'frag')]:
        source, = re.findall(r'export const AVATAR_SHADER_' + name + r' = `([^`]*)`;', shader)
        if not source.startswith('#version 300 es') or '${' in source or '\\' in source:
            raise ValueError('Expected an unescaped GLSL ES 3 shader')
        result['avatar.' + ext] = source.encode()
    raw = (src / 'avatarShaderTable.ts').read_text().partition('AvatarShaderParameters[] = ')[2].strip().removesuffix(';')
    quoted = re.sub(r'\b(effect|colors|layout|angle|phase):', r'"\1":', raw)
    table = json.loads(re.sub(r',(?=\s*[}\]])', '', quoted))
    counts = collections.Counter(entry['effect'] for entry in table)
    if counts != {name: 40 for name in ('linear', 'thermal', 'topography', 'plasma', 'radial')}:
        raise ValueError('Expected the 200 Desktop placeholders in source order')
    for item in table:
        if set(item) != {'effect', 'colors', 'layout', 'angle', 'phase'} or len(item['layout']) != 4:
            raise ValueError('Unexpected avatar parameters')
        if len(item['colors']) not in {3, 4} or any(len(c) != 3 for c in item['colors']):
            raise ValueError('Expected RGB triplets')
    result['table.json'] = ('[\n' + ',\n'.join(json.dumps(item, separators=(',', ':'), allow_nan=False) for item in table) + '\n]\n').encode()
    result['LICENSE.txt'] = (ui / 'licenses/Crafted-Studios-Shaders-MIT.txt').read_bytes()
    return result


if __name__ == '__main__':
    output = Path(__file__).resolve().parents[2] / 'assets/avatars/shader'
    resources = extract(Path(sys.argv[1]) / 'packages/happy-desktop-ui')
    output.mkdir(parents=True, exist_ok=True)
    for name, contents in resources.items():
        path = output / name
        if '--check' in sys.argv:
            if path.read_bytes() != contents:
                raise SystemExit('Mismatch in ' + name)
        else:
            path.write_bytes(contents)
        print(name, len(contents))
