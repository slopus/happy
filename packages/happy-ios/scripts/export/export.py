"""Local production-scheme archive and export. Run from the Happy repository root."""
import json
import os
from pathlib import Path
import subprocess
import tempfile

from ios_session import launch
from production import BUNDLE, TEAM, take_mobile_inputs
from verify_export import verify


SIGNING_INPUTS = ('APPLE_TEAM_ID', 'APPLE_BUNDLE_ID', 'APPLE_DISTRIBUTION_P12_BASE64',
                  'APPLE_DISTRIBUTION_P12_PASSWORD', 'APPLE_PROVISIONING_PROFILE_BASE64')
IOS = Path('packages/happy-ios')


def preflight():
    def git(*args):
        return subprocess.check_output(['git', *args], text=True).strip()

    git('fetch', 'origin', 'main')
    if (git('branch', '--show-current') != 'main' or git('status', '--porcelain')
            or git('rev-parse', 'HEAD') != git('rev-parse', 'origin/main')
            or not Path('.git').is_dir()):
        raise SystemExit('Use clean main at origin/main in the primary checkout.')
    subprocess.run(['node', 'scripts/native-version.cjs', 'check', 'ios'], check=True)
    return git('rev-parse', 'HEAD')


def main():
    os.umask(0o077)
    mobile = take_mobile_inputs()
    inputs = {name: os.environ.pop(name, '') for name in SIGNING_INPUTS}
    if not all(inputs.values()):
        raise SystemExit('Missing iOS signing or mobile build inputs')
    commit = preflight()
    Path('.context').mkdir(exist_ok=True)
    out = Path(tempfile.mkdtemp(dir='.context', prefix='happy-ios-')).resolve()
    print(f'Output and private build logs in {out}', flush=True)
    # Generate next to project.yml to preserve all relative package references.
    # A command-line PROVISIONING_PROFILE_SPECIFIER also reaches SwiftPM bundles.
    try:
        with tempfile.NamedTemporaryFile(dir=IOS, suffix='.yml') as overlay:
            overlay.write(Path(__file__).with_name('signing.yml').read_bytes())
            overlay.flush()
            subprocess.run(['xcodegen', 'generate', '--spec', overlay.name], cwd=IOS, check=True)
        launch(Path(__file__).with_name('archive.py'), dict(inputs, **mobile, HAPPY_OUTPUT=str(out)))
    finally:
        subprocess.run(['xcodegen', 'generate'], cwd=IOS, check=True)
    ipa, = (out / 'export').glob('*.ipa')
    report = verify(out / 'Happy.xcarchive', ipa, BUNDLE, TEAM, mobile=mobile)
    report['commit'] = commit
    (out / 'verified.json').write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
