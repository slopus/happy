"""Local archive and export of Happy production or a preview. Run from the Happy repository root.

    export.py                                           production, its checked-in build number
    export.py --preview --build N --profile <path>      preview build N, signed with that profile
    export.py [--preview] --compile-only --cache DIR    compile into the cache: no secrets, nothing signed

mobile_release.py adds --commit, --out, --derived-data and --cache (see cache.py). Without --cache
nothing from an earlier build is used.
"""
import argparse
import base64
from contextlib import contextmanager, nullcontext
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

import cache as kept
from archive import archive_command
from ios_session import HandoffError, launch, user_keychains
from production import TEAM, VARIANTS, project_overlay, take_mobile_inputs
from verify_export import verify


SIGNING_INPUTS = ('APPLE_TEAM_ID', 'APPLE_BUNDLE_ID', 'APPLE_DISTRIBUTION_P12_BASE64',
                  'APPLE_DISTRIBUTION_P12_PASSWORD', 'APPLE_PROVISIONING_PROFILE_BASE64')
IOS = kept.IOS
CALLS_CORE = kept.CALLS_CORE
RUST_TARGETS = ('aarch64-apple-ios', 'aarch64-apple-ios-sim')
# Homebrew's rustup, whose proxies stay off the default PATH, and rustup's own installs.
# They go first: Homebrew's plain rust formula has no iOS targets.
RUST_PATHS = (Path('/opt/homebrew/opt/rustup/bin'), Path.home() / '.cargo/bin')


def rust_environment():
    """The environment build-ios.sh needs, or exit naming what this Mac lacks."""
    path = os.pathsep.join([*map(str, RUST_PATHS), os.environ.get('PATH', '')])
    if not (shutil.which('cargo', path=path) and shutil.which('rustc', path=path)):
        raise SystemExit('Happy Calls\' core needs Rust: brew install rustup, then rustup default stable.')
    # uniffi-bindgen's templates fail to resolve through /var's symlink to /private/var.
    cargo_home = Path(os.environ.get('CARGO_HOME') or Path.home() / '.cargo').resolve()
    env = dict(os.environ, PATH=path, CARGO_HOME=str(cargo_home))
    sysroot = subprocess.check_output(['rustc', '--print', 'sysroot'], cwd=CALLS_CORE, env=env, text=True)
    missing = [t for t in RUST_TARGETS if not (Path(sysroot.strip()) / 'lib/rustlib' / t).is_dir()]
    if missing:
        raise SystemExit(f'Happy Calls\' core needs the Rust targets {", ".join(missing)}: '
                         f'rustup target add {" ".join(missing)}')
    return env


def git(*args):
    return subprocess.check_output(['git', *args], text=True).strip()


def preflight(commit=None):
    """Clean main at a freshly fetched origin/main, or at the `commit` pinned that way earlier."""
    pinned = commit is not None
    if not pinned:
        git('fetch', 'origin', 'main')
        commit = git('rev-parse', 'origin/main')
    if (git('branch', '--show-current') != 'main' or git('status', '--porcelain')
            or git('rev-parse', 'HEAD') != commit or not Path('.git').is_dir()):
        raise SystemExit(f'Use clean main at {"the pinned commit" if pinned else "origin/main"} in the primary checkout.')
    if not pinned:
        subprocess.run(['node', 'scripts/native-version.cjs', 'check', 'ios'], check=True)
    return commit


def unmodified(commit):
    """The build read `commit` and nothing else: the checkout did not move or change under it."""
    if git('rev-parse', 'HEAD') != commit or git('status', '--porcelain'):
        raise SystemExit(f'The checkout is no longer exactly {commit[:12]}: this build is not from one commit.')


def build_calls_core(env):
    """Release links the calls core only when its xcframework exists (Package.swift), and fails without it."""
    subprocess.run([str((CALLS_CORE / 'build-ios.sh').resolve())], env=env, check=True)
    if not kept.FRAMEWORK.is_dir():
        raise SystemExit('build-ios.sh left no HappyCallsCoreFFI.xcframework.')
    if git('status', '--porcelain'):
        raise SystemExit('build-ios.sh regenerated calls-core bindings that differ from the committed ones: '
                         'commit them to main first (git diff packages/happy-calls-core).')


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
    parser.add_argument('--commit', help='The commit mobile_release.py pinned; the checkout must be exactly it')
    parser.add_argument('--out', type=Path, help='An empty folder for the archive, IPA and logs')
    parser.add_argument('--cache', type=Path, help='Reuse packages, the calls core and compiles kept in this folder')
    parser.add_argument('--derived-data', type=Path, help='With --cache: a fixed path, emptied before and after')
    parser.add_argument('--compile-only', action='store_true', help='Archive unsigned, to fill --cache; no secrets')
    parser.add_argument('xcodebuild', nargs='*', help='--compile-only: more xcodebuild arguments, after --')
    args = parser.parse_args(argv)
    if args.compile_only:
        if args.build or args.profile or not args.cache:
            parser.error('--compile-only needs --cache, and takes no --build or --profile')
    elif args.preview != bool(args.build) or args.preview != bool(args.profile):
        parser.error('--preview needs --build and --profile, and production takes neither')
    elif args.xcodebuild:
        parser.error('a signed build takes no other xcodebuild arguments')
    if bool(args.cache) != bool(args.derived_data):
        parser.error('--cache and --derived-data go together')
    if args.build and not args.build.isdigit():
        parser.error('--build is a whole number')
    return args


@contextmanager
def generated_project(variant):
    # Generate next to project.yml to preserve all relative package references.
    # A command-line PROVISIONING_PROFILE_SPECIFIER also reaches SwiftPM bundles.
    try:
        with tempfile.NamedTemporaryFile(dir=IOS, suffix='.yml') as overlay:
            overlay.write(project_overlay(variant, Path(__file__).with_name('signing.yml').read_text(),
                                          (IOS / 'project.yml').read_text()).encode())
            overlay.flush()
            subprocess.run(['xcodegen', 'generate', '--spec', overlay.name], cwd=IOS, check=True)
        yield
    finally:
        subprocess.run(['xcodegen', 'generate'], cwd=IOS, check=True)


def compile_only(out, derived, arguments):
    """The signed build's archive without signing: its compiles land in the cache."""
    with (out / 'archive.log').open('wb') as log:
        subprocess.run([*archive_command(out, derived, None, arguments), 'CODE_SIGNING_ALLOWED=NO'],
                       env=dict(os.environ, HAPPY_RELEASE_WITHOUT_CALL_AGENT='1'),
                       stdout=log, stderr=subprocess.STDOUT, check=True)


def main(argv=None):
    os.umask(0o077)
    args = arguments(argv)
    variant = 'preview' if args.preview else 'production'
    mobile, inputs = {}, {}
    if not args.compile_only:
        mobile = take_mobile_inputs()
        inputs = {name: os.environ.pop(name, '') for name in SIGNING_INPUTS}
        if not all(inputs.values()):
            raise SystemExit('Missing iOS signing or mobile build inputs')
    rust = rust_environment()
    commit = preflight(args.commit)
    if args.out:
        out = args.out.resolve()
        out.mkdir(parents=True, exist_ok=True)
    else:
        Path('.context').mkdir(exist_ok=True)
        out = Path(tempfile.mkdtemp(dir='.context', prefix='happy-ios-')).resolve()
    print(f'Output and private build logs in {out}', flush=True)
    cache = args.cache.resolve() if args.cache else None
    if cache:
        kept.calls_core(cache, rust, build_calls_core)
        derived_data = kept.empty_folder(args.derived_data.resolve())
    else:
        build_calls_core(rust)
        derived_data = nullcontext(out / 'DerivedData')
    with generated_project(variant), derived_data as derived:
        folder = kept.packages(cache / 'packages' if cache else out / 'packages', out / 'packages.log', args.xcodebuild)
        settings = [*kept.package_arguments(folder), '-skipPackageUpdates', '-disableAutomaticPackageResolution',
                    *(kept.compiler_settings(cache) if cache else []), *args.xcodebuild]
        if args.compile_only:
            compile_only(out, derived, settings)
        else:
            extra = dict(HAPPY_VARIANT=variant, HAPPY_DERIVED_DATA=str(derived),
                         HAPPY_XCODEBUILD_ARGUMENTS=json.dumps(settings))
            if args.preview:
                extra.update(HAPPY_BUILD_NUMBER=args.build,
                             HAPPY_VARIANT_PROFILE_BASE64=base64.b64encode(args.profile.read_bytes()).decode())
            sign(dict(inputs, **mobile, **extra, HAPPY_OUTPUT=str(out)), out / 'session.log')
    unmodified(commit)
    if args.compile_only:
        return
    ipa, = (out / 'export').glob('*.ipa')
    report = verify(out / 'Happy.xcarchive', ipa, VARIANTS[variant]['bundle'], TEAM, mobile=mobile, build_number=args.build)
    report['commit'] = commit
    report['reused'] = 'packages, calls core and compiler outputs' if cache else 'nothing'
    (out / 'verified.json').write_text(json.dumps(report, indent=2))
    print(json.dumps(report, indent=2))


if __name__ == '__main__':
    main()
