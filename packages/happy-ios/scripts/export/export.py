"""Local archive and export of Happy production or a preview. Run from the Happy repository root.

    export.py                                           production, its checked-in build number
    export.py --preview --build N --profile <path>      preview build N, signed with that profile
"""
import argparse
import base64
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

from ios_session import HandoffError, launch, user_keychains
from production import TEAM, VARIANTS, take_mobile_inputs
from verify_export import verify


SIGNING_INPUTS = ('APPLE_TEAM_ID', 'APPLE_BUNDLE_ID', 'APPLE_DISTRIBUTION_P12_BASE64',
                  'APPLE_DISTRIBUTION_P12_PASSWORD', 'APPLE_PROVISIONING_PROFILE_BASE64')
IOS = Path('packages/happy-ios')
CALLS_CORE = Path('packages/happy-calls-core')
WIDGET_CORE = Path('packages/happy-widget-core/clients/widget-core')
# Each Rust core Release links: its build script, and what that must leave.
CORES = ((CALLS_CORE / 'build-ios.sh', CALLS_CORE / 'dist/HappyCallsCoreFFI.xcframework'),
         (WIDGET_CORE / 'build-ios.sh', WIDGET_CORE / 'dist/ios/HappyWidgetCoreFFI.xcframework'))
RUST_TARGETS = ('aarch64-apple-ios', 'aarch64-apple-ios-sim')
# Homebrew's rustup, whose proxies stay off the default PATH, and rustup's own installs.
# They go first: Homebrew's plain rust formula has no iOS targets.
RUST_PATHS = (Path('/opt/homebrew/opt/rustup/bin'), Path.home() / '.cargo/bin')


def rust_environment():
    """The environment build-ios.sh needs, or exit naming what this Mac lacks."""
    path = os.pathsep.join([*map(str, RUST_PATHS), os.environ.get('PATH', '')])
    if not (shutil.which('cargo', path=path) and shutil.which('rustc', path=path)):
        raise SystemExit('Happy\'s Rust cores need Rust: brew install rustup, then rustup default stable.')
    # uniffi-bindgen's templates fail to resolve through /var's symlink to /private/var.
    cargo_home = Path(os.environ.get('CARGO_HOME') or Path.home() / '.cargo').resolve()
    env = dict(os.environ, PATH=path, CARGO_HOME=str(cargo_home))
    sysroot = subprocess.check_output(['rustc', '--print', 'sysroot'], cwd=CALLS_CORE, env=env, text=True)
    missing = [t for t in RUST_TARGETS if not (Path(sysroot.strip()) / 'lib/rustlib' / t).is_dir()]
    if missing:
        raise SystemExit(f'Happy\'s Rust cores need the Rust targets {", ".join(missing)}: '
                         f'rustup target add {" ".join(missing)}')
    return env


def preflight():
    def git(*args):
        return subprocess.check_output(['git', *args], text=True).strip()

    rust = rust_environment()
    git('fetch', 'origin', 'main')
    if (git('branch', '--show-current') != 'main' or git('status', '--porcelain')
            or git('rev-parse', 'HEAD') != git('rev-parse', 'origin/main')
            or not Path('.git').is_dir()):
        raise SystemExit('Use clean main at origin/main in the primary checkout.')
    subprocess.run(['node', 'scripts/native-version.cjs', 'check', 'ios'], check=True)
    # Release links the calls core and the widget core only when their xcframeworks exist
    # (Package.swift), and fails without them. Build both from this commit every time, so
    # neither is ever stale.
    for script, framework in CORES:
        subprocess.run([str(script.resolve())], env=rust, check=True)
        if not framework.is_dir():
            raise SystemExit(f'{script} left no {framework.name}.')
    if git('status', '--porcelain'):
        raise SystemExit('build-ios.sh regenerated calls-core bindings that differ from the committed ones: '
                         'commit them to main first (git diff packages/happy-calls-core).')
    return git('rev-parse', 'HEAD')


def sign(inputs, log):
    """Archive and export in the signing session, retrying once when the handoff alone failed."""
    try:
        launch(Path(__file__).with_name('archive.py'), inputs, log=log)
    except HandoffError as error:
        # The child never acknowledged its inputs, so it made no keychain or profile;
        # retry only when the keychain list confirms that.
        if user_keychains():
            raise
        print(f'{error}. Retrying once.', flush=True)
        launch(Path(__file__).with_name('archive.py'), inputs, log=log)


def arguments(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--preview', action='store_true', help='Build Happy (preview), com.slopus.happy.preview')
    parser.add_argument('--build', help="The preview's build number: one above its highest in App Store Connect")
    parser.add_argument('--profile', type=Path, help="The preview's App Store provisioning profile (.mobileprovision)")
    args = parser.parse_args(argv)
    if args.preview != bool(args.build) or args.preview != bool(args.profile):
        parser.error('--preview needs --build and --profile, and production takes neither')
    if args.build and not args.build.isdigit():
        parser.error('--build is a whole number')
    return args


def main(argv=None):
    os.umask(0o077)
    args = arguments(argv)
    variant = 'preview' if args.preview else 'production'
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
        extra = dict(HAPPY_VARIANT=variant)
        if args.preview:
            extra.update(HAPPY_BUILD_NUMBER=args.build,
                         HAPPY_VARIANT_PROFILE_BASE64=base64.b64encode(args.profile.read_bytes()).decode())
        sign(dict(inputs, **mobile, **extra, HAPPY_OUTPUT=str(out)), out / 'session.log')
    finally:
        subprocess.run(['xcodegen', 'generate'], cwd=IOS, check=True)
    ipa, = (out / 'export').glob('*.ipa')
    report = verify(out / 'Happy.xcarchive', ipa, VARIANTS[variant]['bundle'], TEAM, mobile=mobile, build_number=args.build)
    report['commit'] = commit
    (out / 'verified.json').write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
