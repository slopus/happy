"""Build Happy's signed store artifacts on a Happy Mac, from clean main. Nothing uploads.

    mobile_release.py ios --variant production --build N --push
    mobile_release.py ios --variant preview --build N --profile <preview.mobileprovision>
    mobile_release.py android --version-code N
    mobile_release.py all --production N --push --preview N --profile <...> --version-code N
    mobile_release.py warm          compile main into the caches; no secrets, signs nothing
    mobile_release.py confirm DIR   repeat only the last check of a finished build
    mobile_release.py clean

Run with /usr/bin/python3 -B from the primary checkout of the Happy repository, with
the signing secrets attached (see AGENTS.md, "Building mobile releases"). Each command
puts the checkout on main at a freshly fetched origin/main, checks the native version and
pins that commit. Builds then run in their own checkouts of it (lanes), so main may move
and other builds may start. A build is verified, must have left its checkout exactly at the
pinned commit, and that commit must still be on origin/main; then manifest.json is written
next to the artifact and printed last. Upload the manifest's file with the App Store
Connect or Google Play plugin. docs/mobile-releases.md says what is reused between builds.
"""
import argparse
import base64
import binascii
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
import fcntl
import gzip
import hashlib
import json
import os
from pathlib import Path
import plistlib
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import zipfile
import zlib


ROOT = Path(__file__).resolve().parents[2]
IOS = Path('packages/happy-ios')
ANDROID = Path('packages/happy-android')
EXPORT = IOS / 'scripts/export/export.py'
CONTEXT = Path('.context')
# Kept between releases: lanes/ (a checkout per platform), ios-cache/ and gradle-home/, with each
# build's results in out/. It is inside this checkout, in the releasing agent's own workspace, which
# other agents' sandboxed commands can't write. Never share it with development builds.
AREA = Path(os.environ.get('HAPPY_RELEASE_AREA') or ROOT / CONTEXT / 'mobile-release').resolve()
# Pauses between tries of a git command that failed on the network.
RETRY_DELAYS = (2, 5, 15, 30, 60)
TRANSIENT = re.compile(
    r'returned error: (408|429|5\d\d)|HTTP (408|429|5\d\d)|could not resolve|couldn.t resolve|timed? ?out'
    r'|connection (was )?(reset|refused|closed)|failed to connect|couldn.t connect|network is (unreachable|down)'
    r'|cannot lock ref|early EOF|unexpected disconnect|the remote end hung up|RPC failed|empty reply|SSL_ERROR|gnutls|TLS connect',
    re.I)
# Homebrew's rustup before rustup's own installs (Homebrew's plain rust has no iOS
# targets), then Homebrew for node, xcodegen and the JDK.
TOOL_PATHS = ('/opt/homebrew/opt/rustup/bin', str(Path.home() / '.cargo/bin'), '/opt/homebrew/bin')
JAVA_HOME = '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home'
# Android SDKs on the Happy Macs; the build takes the first with the NDK libs.versions.toml pins.
ANDROID_SDKS = (str(Path.home() / 'android-sdk'), '/opt/homebrew/share/android-commandlinetools')

# Each lane's checkout, and the cache in AREA that only its builds use.
LANES = dict(ios='ios-cache', android='gradle-home')

IOS_SECRETS = ('APPLE_TEAM_ID', 'APPLE_BUNDLE_ID', 'APPLE_DISTRIBUTION_P12_BASE64',
               'APPLE_DISTRIBUTION_P12_PASSWORD', 'APPLE_PROVISIONING_PROFILE_BASE64',
               'ELEVENLABS_AGENT_ID', 'REVENUECAT_IOS_KEY', 'POSTHOG_KEY')
ANDROID_SECRETS = {
    'ANDROID_KEYSTORE_BASE64': None, 'ANDROID_KEYSTORE_PASSWORD': None,
    'ANDROID_KEY_ALIAS': None, 'ANDROID_KEY_PASSWORD': None,
    'ELEVENLABS_AGENT_ID': r'agent_[A-Za-z0-9_]+',
    'POSTHOG_KEY': r'phc_[A-Za-z0-9_-]+',
    'REVENUECAT_ANDROID_KEY': r'goog_[A-Za-z0-9_-]+',
}
IOS_VARIANTS = {
    'production': dict(bundle='com.ex3ndr.happy'),
    'preview': dict(bundle='com.slopus.happy.preview'),
}
IOS_AUTHORITY = 'iPhone Distribution: Bulka, LLC (466DQWDR8C)'
ANDROID_SIGNER = 'CN=Happy Android Upload, O=Happy, C=US'
AAB = ANDROID / 'app/build/outputs/bundle/release/app-release.aab'

# Production's checked-in build number, in the three places that must agree.
BUILD_NUMBER_FILES = (
    (IOS / 'App/Info-Production.plist',
     r'(<key>CFBundleVersion</key>\s*<string>)(\d+)(</string>)'),
    (IOS / 'project.yml',
     r'(PRODUCT_BUNDLE_IDENTIFIER: com\.ex3ndr\.happy\n(?: {10}[A-Z_]+: [^\n]*\n)*? {10}'
     r'CURRENT_PROJECT_VERSION: ")(\d+)(")'),
    (IOS / 'Tests/HappyCoreTests/AppConfigurationTests.swift',
     r'(variant == \.production \? ")(\d+)(" : "1")'),
)


def fail(stage, message):
    raise SystemExit(f'mobile-release: {stage} failed: {message}')


def say(message):
    print(f'mobile-release {time.strftime("%H:%M:%S")}: {message}', flush=True)


class MainMoved(SystemExit):
    """origin/main took another commit before ours: nothing was pushed, and Step 0 can start over."""


@contextmanager
def locked(path, waiting):
    """Hold `path`'s lock, against other commands and this one's other builds alike."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            say(waiting)
            fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def run(*args, root=None, **kwargs):
    return subprocess.run([str(a) for a in args], cwd=root or ROOT, check=True, **kwargs)


def output(*args, root=None, env=None):
    return subprocess.check_output([str(a) for a in args], cwd=root or ROOT, text=True, env=env).strip()


def git(*args, root=None):
    return output('git', *args, root=root)


def over_network(stage, *args, root=None, env=None):
    """Run a command that reaches the remote, again when the network failed it. Returns its output."""
    for delay in (*RETRY_DELAYS, None):
        done = subprocess.run([str(a) for a in args], cwd=root or ROOT, env=env, capture_output=True, text=True)
        if not done.returncode:
            return done.stdout.strip()
        error = done.stderr.strip()
        if not TRANSIENT.search(error):
            fail(stage, f'{" ".join(map(str, args[:3]))} exited with {done.returncode}: {error}')
        if delay is None:
            raise Unreachable(stage, error)
        say(f'{stage}: the remote did not answer ({error.splitlines()[-1][:160]}); again in {delay} s')
        time.sleep(delay)


class Unreachable(SystemExit):
    """The remote stayed unreachable through every retry."""

    def __init__(self, stage, error):
        super().__init__(f'mobile-release: {stage} failed: the remote did not answer: {error}')


def fetch_main(stage, root=None):
    # One fetch at a time: two in the same checkout fail on each other's ref locks.
    with locked((root or ROOT) / '.git/mobile-release-fetch.lock', f'{stage}: waiting for another fetch'):
        over_network(stage, 'git', 'fetch', '-q', 'origin', 'main', root=root)


def tool_env(base=None):
    env = dict(os.environ if base is None else base)
    env['PATH'] = os.pathsep.join([*TOOL_PATHS, env.get('PATH', '/usr/bin:/bin')])
    return env


def require_env(names):
    """Missing or malformed inputs, by name only. Values are never printed."""
    problems = []
    for name in names:
        pattern = names[name] if isinstance(names, dict) else None
        value = os.environ.get(name, '')
        if not value:
            problems.append(f'{name} is missing')
        elif pattern and not re.fullmatch(pattern, value):
            problems.append(f'{name} is malformed')
    if problems:
        fail('inputs', '; '.join(problems) + '. Attach the signing secrets to this command.')


# Step 0 -----------------------------------------------------------------------------

def clean_main(root=None):
    """Put the primary checkout on main at a freshly fetched origin/main. Returns HEAD."""
    root = root or ROOT
    if not (root / '.git').is_dir():
        fail('step 0', f'{root} is not the primary checkout (a worktree?). Release from the primary checkout.')
    fetch_main('step 0', root)
    if git('status', '--porcelain', root=root):
        fail('step 0', 'the working tree is not clean. Commit or stash first.')
    upstream = git('rev-parse', 'origin/main', root=root)
    if git('rev-parse', 'HEAD', root=root) != upstream or git('branch', '--show-current', root=root) != 'main':
        local = subprocess.run(['git', 'rev-parse', '--verify', '-q', 'refs/heads/main'], cwd=root,
                               capture_output=True, text=True).stdout.strip()
        if local and subprocess.run(['git', 'merge-base', '--is-ancestor', local, upstream], cwd=root).returncode:
            fail('step 0', 'local main has commits that are not on origin/main. Push them first (sync to main).')
        git('checkout', '-q', '-B', 'main', 'origin/main', root=root)
    if (git('branch', '--show-current', root=root) != 'main' or git('status', '--porcelain', root=root)
            or git('rev-parse', 'HEAD', root=root) != upstream):
        fail('step 0', 'could not put the checkout on clean main at origin/main.')
    say(f'on clean main at {upstream[:12]}')
    return upstream


def unmodified(commit, stage, root):
    """The build's checkout is still exactly the pinned commit: nothing moved or edited it meanwhile."""
    head = git('rev-parse', 'HEAD', root=root)
    if head != commit:
        fail(stage, f'the checkout moved to {head[:12]} while building {commit[:12]}')
    changed = git('status', '--porcelain', root=root)
    if changed:
        fail(stage, f'the checkout changed while building {commit[:12]}:\n{changed}')


def still_on_main(commit, stage, root=None):
    """The pinned commit is in a freshly fetched origin/main, which may have moved on since."""
    fetch_main(stage, root)
    if subprocess.run(['git', 'merge-base', '--is-ancestor', commit, 'origin/main'], cwd=root or ROOT).returncode:
        fail(stage, f'{commit[:12]} is not on origin/main any more')


@contextmanager
def lane(name, commit):
    """This platform's own checkout, at a fixed path, holding exactly `commit` and no build output.

    Compiler caches name the path, so it never changes. One build at a time uses a lane.
    """
    folder = AREA / 'lanes' / name / 'happy'
    with locked(folder.parent / 'lane.lock', f'waiting for another build in the {name} lane'):
        if not (folder / '.git').is_dir():
            shutil.rmtree(folder, ignore_errors=True)
            run('git', 'clone', '-q', '--no-checkout', '--no-local', ROOT, folder)
        # The commit comes from this checkout, not the network; the remote is the real one.
        git('remote', 'set-url', 'origin', git('config', '--get', 'remote.origin.url'), root=folder)
        git('fetch', '-q', ROOT, commit, root=folder)
        git('checkout', '-q', '-f', '-B', 'main', commit, root=folder)
        git('clean', '-ffdxq', root=folder)
        unmodified(commit, 'lane', folder)
        yield folder


def native_version(platform):
    """`check` the platform, and require both platforms to carry the same version."""
    env = tool_env()
    try:
        version = over_network('version check', 'node', 'scripts/native-version.cjs', 'check', platform, env=env)
    except Unreachable:
        raise
    except SystemExit as error:
        fail('version check', f'{error}\nRun `set ios` and `set android`, land both on main, then rerun.')
    other = output('node', 'scripts/native-version.cjs', 'current', 'android' if platform == 'ios' else 'ios', env=env)
    if other != version:
        fail('version check', f'{platform} is {version} but the other platform is {other}. '
                              'Run `set ios` and `set android` and land both on main.')
    return version


# iOS ---------------------------------------------------------------------------------

def read_build_numbers(root=None):
    root = root or ROOT
    numbers = {}
    for path, pattern in BUILD_NUMBER_FILES:
        found = re.findall(pattern, (root / path).read_text())
        if len(found) != 1:
            fail('build number', f'expected one production build number in {path}, found {len(found)}')
        numbers[str(path)] = int(found[0][1])
    return numbers


def write_build_number(number, root=None):
    root = root or ROOT
    for path, pattern in BUILD_NUMBER_FILES:
        text = (root / path).read_text()
        (root / path).write_text(re.sub(pattern, lambda m: f'{m[1]}{number}{m[3]}', text, count=1))


def production_build_number(build, push, version, commit, root=None):
    """Make production's checked-in build number `build`, committing and pushing it. Returns HEAD."""
    numbers = set(read_build_numbers(root).values())
    if len(numbers) != 1:
        fail('build number', f'the three production build numbers disagree: {sorted(numbers)}')
    current, = numbers
    if current == build:
        say(f'production build {build} is already checked in')
        return commit
    if current != build - 1:
        fail('build number', f'main has production build {current}; --build {build} must be {current + 1} '
                             f'(App Store Connect\'s highest + 1). Check the number.')
    if not push:
        fail('build number', f'build {build} needs a commit on main: rerun with --push.')
    write_build_number(build, root)
    if set(read_build_numbers(root).values()) != {build}:
        fail('build number', 'the bump did not reach all three files')
    git('add', *(str(path) for path, _ in BUILD_NUMBER_FILES), root=root)
    git('commit', '-q', '-m', f'iOS: set production build {build} for {version}', root=root)
    push_main(commit, root)
    head = git('rev-parse', 'HEAD', root=root)
    still_on_main(head, 'push', root)
    say(f'pushed production build {build} to main as {head[:12]}')
    return head


def push_main(before, root=None):
    """Push HEAD to main as a fast-forward. If main moved, drop the commit and raise MainMoved."""
    head = git('rev-parse', 'HEAD', root=root)
    try:
        over_network('push', 'git', 'push', '-q', 'origin', 'HEAD:main', root=root)
        return
    except SystemExit as error:
        refused = error
    # A push can land although its answer was lost, and a repeat of it is then refused or a no-op.
    try:
        fetch_main('push', root)
    except SystemExit:
        fail('push', f'{refused}\nThe push may have landed: this checkout is still at {head[:12]}. Check '
                     'origin/main, then run the command again.')
    if not subprocess.run(['git', 'merge-base', '--is-ancestor', head, 'origin/main'], cwd=root or ROOT).returncode:
        return
    git('reset', '-q', '--hard', before, root=root)
    if git('rev-parse', 'origin/main', root=root) == before:
        fail('push', f'{refused}\nThe bump commit was dropped locally; main is unchanged.')
    raise MainMoved('mobile-release: push failed: origin/main moved; the bump commit was dropped locally. '
                    'Nothing was force-pushed or rebased; run the command again.')


def pin(platforms, build=None, push=False):
    """Step 0 and the version checks, then production's build number. Returns (commit, version).

    When main moves before the build number lands, Step 0 starts over from the new main.
    """
    with locked(AREA / 'pin.lock', 'waiting for another command to finish Step 0'):
        for tries_left in (2, 1, 0):
            commit = clean_main()
            version = None
            for platform in platforms:
                version = native_version(platform)
            if build is None:
                return commit, version
            if tries_left < 2 and build in read_build_numbers().values():
                fail('build number', f'someone else pushed production build {build} meanwhile. Check App Store Connect.')
            try:
                return production_build_number(build, push, version, commit), version
            except MainMoved:
                if not tries_left:
                    raise
                say('origin/main moved before the build number landed: starting over from the new main')


running = set()


def build_process(command, cwd, env, log):
    """Run a build with its output in `log`, so builds side by side stay readable. Returns its exit code."""
    say(f'output in {log}')
    with log.open('wb') as file:
        process = subprocess.Popen([str(part) for part in command], cwd=cwd, env=env, stdin=subprocess.DEVNULL,
                                   stdout=file, stderr=subprocess.STDOUT)
        running.add(process)
        try:
            return process.wait()
        except BaseException:
            process.terminate()
            process.wait()
            raise
        finally:
            running.discard(process)


def last_lines(log, count=25):
    return '\n'.join(log.read_text(errors='replace').splitlines()[-count:])


def new_out(name):
    (AREA / 'out').mkdir(parents=True, exist_ok=True)
    return Path(tempfile.mkdtemp(dir=AREA / 'out', prefix=f'{name}-'))


def check_ios_app(info, entitlements, signature, expected):
    """Every mismatch between an exported app's facts and what this build must be."""
    problems = []
    if f'Authority={IOS_AUTHORITY}' not in signature.splitlines():
        problems.append(f'not signed by {IOS_AUTHORITY}')
    if entitlements.get('aps-environment') != 'production':
        problems.append('aps-environment is not production')
    if entitlements.get('get-task-allow') is not False:
        problems.append('get-task-allow is not false')
    for key, value in (('CFBundleIdentifier', expected['bundle']), ('CFBundleVersion', expected['build']),
                       ('CFBundleShortVersionString', expected['version'])):
        if info.get(key) != value:
            problems.append(f'{key} is {info.get(key)!r}, expected {value!r}')
    return problems


def sha256(path):
    digest = hashlib.sha256()
    with Path(path).open('rb') as binary:
        for block in iter(lambda: binary.read(1024 * 1024), b''):
            digest.update(block)
    return digest.hexdigest()


def verify_ios(out, expected, commit):
    report_path = out / 'verified.json'
    if not report_path.is_file():
        fail('verify', f'no verified.json in {out}: export.py did not finish its own verification')
    report = json.loads(report_path.read_text())
    ipa = Path(report['ipa'])
    if report.get('commit') != commit:
        fail('verify', f'verified.json is for {report.get("commit")}, not {commit}')
    digest = sha256(ipa)
    if digest != report['sha256']:
        fail('verify', 'the IPA changed after export.py verified it')
    scratch = Path(tempfile.mkdtemp(dir=out, prefix='check-'))
    try:
        run('ditto', '-x', '-k', ipa, scratch)
        apps = list((scratch / 'Payload').glob('*.app'))
        if len(apps) != 1:
            fail('verify', f'expected one app in the IPA, found {len(apps)}')
        app = apps[0]
        try:
            run('codesign', '--verify', '--deep', '--strict', app)
        except subprocess.CalledProcessError:
            fail('verify', 'codesign --verify --deep --strict rejected the app')
        signature = subprocess.run(['codesign', '-dvvv', app], capture_output=True, text=True).stderr
        entitlements = plistlib.loads(subprocess.check_output(
            ['codesign', '-d', '--entitlements', '-', '--xml', app], stderr=subprocess.DEVNULL))
        info = plistlib.loads((app / 'Info.plist').read_bytes())
    finally:
        shutil.rmtree(scratch, ignore_errors=True)
    problems = check_ios_app(info, entitlements, signature, expected)
    if problems:
        fail('verify', '; '.join(problems))
    return dict(platform='ios', variant=expected['variant'], file=str(ipa), sha256=digest,
                bundle_id=expected['bundle'], version=expected['version'], build=expected['build'],
                commit=commit, verified=str(report_path))


def ios_environment():
    """export.py's: its own signing inputs, never Android's."""
    return tool_env({key: value for key, value in os.environ.items()
                     if key in IOS_SECRETS or key not in ANDROID_SECRETS})


def ios_cache_arguments(checkout):
    return ['--cache', AREA / 'ios-cache', '--derived-data', checkout.parent / 'DerivedData']


def build_ios(variant, build, profile, commit, version, clean_build=False):
    # Both variants use one lane: they are the same compiles, which the second then replays,
    # and macOS allows this account one signing session at a time anyway.
    with lane('ios', commit) as checkout:
        started = time.time()
        out = new_out(f'ios-{variant}')
        command = ['/usr/bin/python3', '-B', EXPORT, '--commit', commit, '--out', out]
        if variant == 'preview':
            command += ['--preview', '--build', build, '--profile', profile]
        if not clean_build:
            command += ios_cache_arguments(checkout)
        say(f'building iOS {variant} {version} ({build}) from {commit[:12]}')
        code = build_process(command, checkout, ios_environment(), out / 'build.log')
        if code:
            fail('export', f'export.py exited with {code}. Logs in {out} (build.log, archive.log, export.log, '
                           f'session.log).\n{last_lines(out / "build.log")}')
        unmodified(commit, 'export', checkout)
        expected = dict(variant=variant, bundle=IOS_VARIANTS[variant]['bundle'], version=version, build=str(build))
        record(out, verify_ios(out, expected, commit), clean_build, started)
    return finish(out)


def ios(args):
    require_env(IOS_SECRETS)
    production = args.variant == 'production'
    commit, version = pin(['ios'], args.build if production else None, args.push)
    profile = None if production else args.profile.resolve()
    return report([build_ios(args.variant, args.build, profile, commit, version, args.clean_build)])


# Android -----------------------------------------------------------------------------

def proto_fields(data):
    """(number, wire type, value) of a protobuf message; ValueError if it isn't one."""
    def varint(at):
        shift = value = 0
        while True:
            if at >= len(data) or shift > 63:
                raise ValueError('truncated varint')
            byte = data[at]
            value |= (byte & 0x7f) << shift
            at += 1
            if byte < 0x80:
                return value, at
            shift += 7
    at = 0
    fields = []
    while at < len(data):
        key, at = varint(at)
        number, kind = key >> 3, key & 7
        if kind == 0:
            value, at = varint(at)
        elif kind == 2:
            size, at = varint(at)
            if at + size > len(data):
                raise ValueError('truncated field')
            value, at = data[at:at + size], at + size
        elif kind in (1, 5):
            size = 8 if kind == 1 else 4
            if at + size > len(data):
                raise ValueError('truncated field')
            value, at = data[at:at + size], at + size
        else:
            raise ValueError('unsupported wire type')
        if number == 0:
            raise ValueError('field 0')
        fields.append((number, kind, value))
    return fields


def manifest_attributes(data, names=('versionCode', 'versionName', 'package'), depth=0):
    """Attributes of an AAB's proto AndroidManifest.xml (aapt2's XmlAttribute: name 2, value 3)."""
    found = {}
    if depth > 12:
        return found
    try:
        fields = proto_fields(data)
    except ValueError:
        return found
    strings = {number: value for number, kind, value in fields if kind == 2}
    name = strings.get(2, b'').decode('utf-8', 'replace')
    if name in names and 3 in strings:
        found[name] = strings[3].decode()
    for number, kind, value in fields:
        if kind == 2 and len(value) > 1:
            for key, attribute in manifest_attributes(value, names, depth + 1).items():
                found.setdefault(key, attribute)
    return found


def distinguished_name(text):
    return frozenset(part.strip() for part in text.split(','))


def check_jarsigner(text):
    """jarsigner -verify -verbose -certs output; it prints a DN's parts in either order."""
    problems = []
    if 'jar verified.' not in text:
        problems.append('jarsigner did not verify the bundle')
    signers = {distinguished_name(line.split('X.509,', 1)[1]) for line in text.splitlines() if 'X.509,' in line}
    if distinguished_name(ANDROID_SIGNER) not in signers:
        problems.append(f'not signed by {ANDROID_SIGNER}')
    return problems


def android_sdk(base=None, root=None):
    """ANDROID_HOME if set, else the first known SDK that has the pinned NDK."""
    source = os.environ if base is None else base
    versions = (root or ROOT) / ANDROID / 'gradle/libs.versions.toml'
    pinned = re.search(r'^android-ndk = "([^"]+)"', versions.read_text(), re.M)[1]
    candidates = [source['ANDROID_HOME']] if source.get('ANDROID_HOME') else list(ANDROID_SDKS)
    for sdk in candidates:
        if (Path(sdk) / 'ndk' / pinned).is_dir() or source.get('ANDROID_NDK_HOME'):
            return sdk
    fail('android sdk', f'no Android SDK with NDK {pinned} in {", ".join(candidates)}: '
                        f'sdkmanager "ndk;{pinned}", or set ANDROID_HOME / ANDROID_NDK_HOME')


def gradle_env(keystore, version_code, commit, timestamp, scratch, gradle_home, base=None, root=None):
    """Gradle's environment: the build's inputs under the names build.gradle.kts reads, nothing else secret.

    Without a keystore the bundle is unsigned, and without a voice agent it says so and must not ship.
    """
    source = dict(os.environ if base is None else base)
    env = {key: value for key, value in source.items()
           if key not in ANDROID_SECRETS and key not in IOS_SECRETS
           and not key.startswith(('HAPPY_', 'EXPO_PUBLIC_'))}
    env = tool_env(env)
    env.update(
        JAVA_HOME=source.get('JAVA_HOME') or JAVA_HOME,
        ANDROID_HOME=android_sdk(source, root),
        GRADLE_USER_HOME=str(gradle_home),
        TMPDIR=str(scratch), TMP=str(scratch), TEMP=str(scratch),
        HAPPY_VERSION_CODE=str(version_code),
        HAPPY_BUILD_COMMIT_SHA=commit,
        HAPPY_BUILD_COMMIT_TIMESTAMP=timestamp,
    )
    if keystore:
        env.update(
            HAPPY_RELEASE_KEYSTORE=str(keystore),
            HAPPY_RELEASE_KEYSTORE_PASSWORD=source['ANDROID_KEYSTORE_PASSWORD'],
            HAPPY_RELEASE_KEY_ALIAS=source['ANDROID_KEY_ALIAS'],
            HAPPY_RELEASE_KEY_PASSWORD=source['ANDROID_KEY_PASSWORD'],
            HAPPY_CALL_AGENT_V3_ID=source['ELEVENLABS_AGENT_ID'],
            EXPO_PUBLIC_POSTHOG_API_KEY=source['POSTHOG_KEY'],
            EXPO_PUBLIC_REVENUE_CAT_GOOGLE=source['REVENUECAT_ANDROID_KEY'],
        )
    else:
        env['HAPPY_RELEASE_WITHOUT_CALL_AGENT'] = '1'
    env['PATH'] = os.pathsep.join([str(Path(env['JAVA_HOME']) / 'bin'), env['PATH']])
    return env


def holds(path, secrets):
    """Whether a file, or what it holds gzipped (Gradle's cache entries), has one of `secrets` in it."""
    longest = max(map(len, secrets))
    for unpack in (lambda file: file, lambda file: gzip.GzipFile(fileobj=file)):
        tail = b''
        with path.open('rb') as file:
            try:
                for block in iter(lambda content=unpack(file): content.read(1024 * 1024), b''):
                    if any(secret in tail + block for secret in secrets):
                        return True
                    tail = (tail + block)[-longest:]
            except (OSError, EOFError, zlib.error):
                continue  # not gzip, or cut short
    return False


def purge_secrets(gradle_home, secrets, since):
    """Delete whatever Gradle wrote since `since` that holds a signing password.

    None should: AGP marks its signing tasks uncacheable and the configuration cache is off.
    """
    secrets = [secret.encode() for secret in secrets]
    purged = []
    for path in gradle_home.rglob('*'):
        try:
            if path.is_file() and not path.is_symlink() and path.stat().st_mtime >= since and holds(path, secrets):
                path.unlink()
                purged.append(str(path.relative_to(gradle_home)))
        except FileNotFoundError:
            continue
    for path in purged:
        say(f'WARNING: removed {path} from the kept Gradle home: it held a signing password. Report this.')
    return purged


def bundle_release(checkout, env, log, signed):
    """:app:bundleRelease in the lane, whose outputs (AGP writes the signing config there) go afterwards."""
    # No configuration cache: it would store the signing inputs on disk. No daemon outlives the build.
    try:
        return build_process(['./gradlew', '--console=plain', '--no-daemon', '--no-configuration-cache',
                              ':app:bundleRelease'], checkout / ANDROID, env, log)
    finally:
        if signed:
            shutil.rmtree(Path(env['GRADLE_USER_HOME']) / 'daemon', ignore_errors=True)


def build_android(version_code, commit, version, clean_build=False):
    try:
        keystore_bytes = base64.b64decode(os.environ['ANDROID_KEYSTORE_BASE64'], validate=True)
    except (binascii.Error, ValueError):
        fail('inputs', 'ANDROID_KEYSTORE_BASE64 is not base64')
    with lane('android', commit) as checkout:
        started = time.time()
        out = new_out('android')
        aab = out / f'happy-{version}-{version_code}.aab'
        scratch = out / 'tmp'
        scratch.mkdir()
        gradle_home = out / 'gradle-home' if clean_build else AREA / 'gradle-home'
        gradle_home.mkdir(exist_ok=True)
        # The keystore lives only in this private folder, for the length of the Gradle run.
        secret = Path(tempfile.mkdtemp(dir=out, prefix='keystore-'))
        try:
            keystore = secret / 'upload.jks'
            with keystore.open('wb') as file:
                os.chmod(keystore, 0o600)
                file.write(keystore_bytes)
            env = gradle_env(keystore, version_code, commit, git('show', '-s', '--format=%cI', commit), scratch,
                             gradle_home, root=checkout)
            say(f'building Android release {version} ({version_code}) from {commit[:12]}')
            code = bundle_release(checkout, env, out / 'build.log', signed=True)
            if code:
                fail('gradle', f':app:bundleRelease exited with {code}. Log: {out / "build.log"}\n'
                               f'{last_lines(out / "build.log")}')
            unmodified(commit, 'gradle', checkout)
            shutil.copyfile(checkout / AAB, aab)
        finally:
            shutil.rmtree(secret, ignore_errors=True)
            shutil.rmtree(scratch, ignore_errors=True)
            git('clean', '-ffdxq', root=checkout)
            if clean_build:
                shutil.rmtree(gradle_home, ignore_errors=True)
            else:
                purge_secrets(gradle_home, [os.environ['ANDROID_KEYSTORE_PASSWORD'],
                                            os.environ['ANDROID_KEY_PASSWORD']], started)
        record(out, verify_android(aab, env, version, version_code, commit), clean_build, started)
    return finish(out)


def android(args):
    require_env(ANDROID_SECRETS)
    commit, version = pin(['android'])
    return report([build_android(args.version_code, commit, version, args.clean_build)])


def verify_android(aab, env, version, version_code, commit):
    jarsigner = Path(env['JAVA_HOME']) / 'bin/jarsigner'
    checked = subprocess.run([str(jarsigner), '-verify', '-verbose', '-certs', str(aab)],
                             capture_output=True, text=True, env=env)
    problems = check_jarsigner(checked.stdout + checked.stderr)
    with zipfile.ZipFile(aab) as bundle:
        attributes = manifest_attributes(bundle.read('base/manifest/AndroidManifest.xml'))
    if attributes.get('package') != 'com.ex3ndr.happy':
        problems.append(f'package is {attributes.get("package")!r}, expected com.ex3ndr.happy')
    if attributes.get('versionCode') != str(version_code):
        problems.append(f'versionCode is {attributes.get("versionCode")!r}, expected {version_code}')
    if attributes.get('versionName') != version:
        problems.append(f'versionName is {attributes.get("versionName")!r}, expected {version}')
    if problems:
        fail('verify', '; '.join(problems))
    return dict(platform='android', variant='release', file=str(aab), sha256=sha256(aab),
                package='com.ex3ndr.happy', version=version, version_code=int(version_code), commit=commit)


# Shared ------------------------------------------------------------------------------

def record(out, manifest, clean_build, started):
    """Keep a verified build's facts on disk before anything else can fail. `clean` leaves it alone."""
    manifest = dict(manifest, clean_build=clean_build, seconds=round(time.time() - started))
    (out / 'unconfirmed.json').write_text(json.dumps(manifest, indent=2) + '\n')


def finish(out):
    """Check that a recorded build's commit is still on main, and only then name it manifest.json."""
    unconfirmed = out / 'unconfirmed.json'
    manifest = json.loads(unconfirmed.read_text())
    try:
        still_on_main(manifest['commit'], 'main check')
    except SystemExit as error:
        raise SystemExit(f'{error}\nThe build itself is finished and verified: {manifest["file"]}. Do not upload it '
                         f'yet, and do not build it again: `mobile_release.py confirm {out}` repeats this check alone.')
    unconfirmed.rename(out / 'manifest.json')
    return manifest


def confirm(args):
    out = args.out.resolve()
    path = out / 'unconfirmed.json'
    if not path.is_file():
        fail('confirm', f'{out} has no unconfirmed.json: ' + (
            'it is already confirmed.' if (out / 'manifest.json').is_file() else 'no build finished there.'))
    manifest = json.loads(path.read_text())
    if sha256(manifest['file']) != manifest['sha256']:
        fail('confirm', f'{manifest["file"]} changed after it was verified')
    return report([finish(out)])


def report(manifests):
    for manifest in manifests:
        print(json.dumps(manifest, indent=2), flush=True)
    return manifests


def build_all(args):
    """Every build asked for, from one commit: iOS one after the other, Android beside them."""
    if args.production or args.preview:
        require_env(IOS_SECRETS)
    if args.version_code:
        require_env(ANDROID_SECRETS)
    # Production's build number is in the pinned commit, so its push cannot move main under the others.
    commit, version = pin(['ios', 'android'], args.production, args.push)
    builds = []
    if args.production:
        builds.append(('iOS production', build_ios, ('production', args.production, None)))
    if args.preview:
        builds.append(('iOS preview', build_ios, ('preview', args.preview, args.profile.resolve())))
    if args.version_code:
        builds.append(('Android', build_android, (args.version_code,)))
    manifests, failures = [], []
    with ThreadPoolExecutor(len(builds)) as pool:
        futures = [(name, pool.submit(build, *inputs, commit, version, args.clean_build))
                   for name, build, inputs in builds]
        for name, future in futures:
            error = future.exception()
            if error:
                failures.append(f'{name}: {error}')
                say(f'{name} FAILED: {error}')
            else:
                manifests.append(future.result())
                say(f'{name} is ready: {manifests[-1]["file"]}')
    report(manifests)
    if failures:
        raise SystemExit(f'mobile-release: {len(failures)} of {len(builds)} builds failed; the others above are good.\n'
                         + '\n'.join(failures))
    return manifests


def warm(args):
    """Compile clean main into the caches the signed builds read. No secrets; the results are deleted."""
    commit, _ = pin([])
    if args.platform in (None, 'ios'):
        for variant in sorted(IOS_VARIANTS, reverse=True):
            with lane('ios', commit) as checkout:
                command = ['--compile-only', '--commit', commit, *ios_cache_arguments(checkout),
                           *(['--preview'] if variant == 'preview' else [])]
                with warming(f'ios-warm-{variant}', args.keep) as out:
                    code = build_process(['/usr/bin/python3', '-B', EXPORT, *command, '--out', out, '--',
                                          *args.xcodebuild], checkout, ios_environment(), out / 'build.log')
                    warmed(f'iOS {variant}', code, out)
    if args.platform in (None, 'android'):
        with lane('android', commit) as checkout, warming('android-warm', args.keep) as out:
            gradle_home, scratch = AREA / 'gradle-home', out / 'tmp'
            gradle_home.mkdir(exist_ok=True)
            scratch.mkdir()
            env = gradle_env(None, 1, commit, git('show', '-s', '--format=%cI', commit), scratch, gradle_home,
                             root=checkout)
            code = bundle_release(checkout, env, out / 'build.log', signed=False)
            warmed('Android', code, out)
            if args.keep:
                shutil.copyfile(checkout / AAB, out / 'unsigned.aab')


@contextmanager
def warming(name, keep):
    """A folder for unsigned results nobody may ship: gone afterwards unless kept, or its logs are needed."""
    started = time.time()
    out = new_out(name)
    yield out
    say(f'{name} took {round(time.time() - started)} s')
    if not keep:
        shutil.rmtree(out, ignore_errors=True)


def warmed(name, code, out):
    if code:
        fail('warm', f'{name} exited with {code}. Logs in {out}\n{last_lines(out / "build.log")}')


def ignored(paths, keep):
    """Ignored paths under `paths` (never tracked files) whose name is in `keep`."""
    listed = subprocess.run(['git', 'clean', '-ndX', '--', *paths], cwd=ROOT, capture_output=True,
                            text=True, check=True).stdout
    found = [line[len('Would remove '):] for line in listed.splitlines() if line.startswith('Would remove ')]
    return [path for path in found if Path(path.rstrip('/')).name in keep]


def clean(args):
    """Remove finished builds; keep the caches unless --caches. Check that no signing keychain is left."""
    # Folders of earlier versions of this script, and build output left in this checkout.
    doomed = sorted((ROOT / CONTEXT).glob('happy-ios-*')) + sorted((ROOT / CONTEXT).glob('mobile-release-*'))
    doomed += [ROOT / path for path in ignored([str(ANDROID)], {'build', '.gradle', '.kotlin', '.cxx'})]
    doomed += [ROOT / path for path in ignored(['packages/happy-calls-core'], {'target'})]
    for name in LANES:
        with locked(AREA / 'lanes' / name / 'lane.lock', f'waiting for the build in the {name} lane'):
            doomed += [*(AREA / 'lanes' / name).glob('DerivedData'), *(AREA / 'lanes' / name).glob('deleting-*')]
            for out in (AREA / 'out').glob(f'{name}-*'):
                if (out / 'unconfirmed.json').is_file():
                    say(f'kept {out}: its verified build is not confirmed yet. Run `confirm {out}`, or delete it.')
                else:
                    doomed.append(out)
            if args.caches:
                doomed += [AREA / 'lanes' / name / 'happy', AREA / LANES[name]]
            remove(doomed)
            doomed = []
    keychains = subprocess.run(['/usr/bin/security', 'list-keychains', '-d', 'user'],
                               capture_output=True, text=True).stdout.strip()
    if keychains:
        fail('clean', 'the user keychain list is not empty. Another signing session may be running; '
                      'if none is, an interrupted export left it (see packages/happy-ios/scripts/export/README.md).')
    say('clean; the user keychain list is empty')


def remove(paths):
    for path in paths:
        if path.is_dir() and not path.is_symlink():
            shutil.rmtree(path)
        elif path.exists() or path.is_symlink():
            path.unlink()
        else:
            continue
        say(f'removed {path}')


def positive(value):
    if not value.isdigit() or int(value) < 1:
        raise argparse.ArgumentTypeError('a positive whole number')
    return int(value)


def arguments(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest='command', required=True)
    ios_parser = commands.add_parser('ios', help='archive, export and verify an iOS build')
    ios_parser.add_argument('--variant', choices=sorted(IOS_VARIANTS), required=True)
    ios_parser.add_argument('--build', type=positive, required=True,
                            help="the variant's highest build in App Store Connect, plus one")
    ios_parser.add_argument('--profile', type=Path, help="preview: its App Store provisioning profile")
    ios_parser.add_argument('--push', action='store_true',
                            help='production: commit the build number and push it to main')
    android_parser = commands.add_parser('android', help='build and verify the signed release bundle')
    android_parser.add_argument('--version-code', type=positive, required=True,
                                help="Play's highest versionCode, plus one")
    all_parser = commands.add_parser('all', help='several of these builds at once, from one commit')
    all_parser.add_argument('--production', type=positive, metavar='N', help='iOS production, build N')
    all_parser.add_argument('--push', action='store_true', help="commit production's build number and push it to main")
    all_parser.add_argument('--preview', type=positive, metavar='N', help='iOS preview, build N')
    all_parser.add_argument('--profile', type=Path, help="the preview's App Store provisioning profile")
    all_parser.add_argument('--version-code', type=positive, metavar='N', help='Android, version code N')
    for signed in (ios_parser, android_parser, all_parser):
        signed.add_argument('--clean-build', action='store_true',
                            help='use nothing kept from earlier builds: packages, calls core, compiles, Gradle home')
    warm_parser = commands.add_parser('warm', help='compile main into the caches, unsigned and without secrets')
    warm_parser.add_argument('platform', nargs='?', choices=sorted(LANES))
    warm_parser.add_argument('--keep', action='store_true', help='keep the unsigned results in out/, to inspect')
    warm_parser.add_argument('--xcodebuild', nargs=argparse.REMAINDER, default=[], help='more xcodebuild arguments')
    confirm_parser = commands.add_parser('confirm', help="repeat a finished build's check that its commit is on main")
    confirm_parser.add_argument('out', type=Path, help='the folder with unconfirmed.json')
    clean_parser = commands.add_parser('clean', help='remove finished builds, keeping the caches')
    clean_parser.add_argument('--caches', action='store_true', help='also remove the caches and lanes')
    # What `clean` always does now; accepted for callers that still pass it.
    clean_parser.add_argument('--keep-calls-core', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args(argv)
    if args.command == 'ios':
        if args.variant == 'preview' and not args.profile:
            parser.error('a preview needs --profile')
        if args.variant == 'preview' and args.push:
            parser.error('a preview commits nothing: drop --push')
        if args.variant == 'production' and args.profile:
            parser.error('production signs with the secret\'s own profile: drop --profile')
    if args.command == 'all':
        if not (args.production or args.preview or args.version_code):
            parser.error('name at least one of --production, --preview and --version-code')
        if bool(args.preview) != bool(args.profile):
            parser.error('--preview and --profile go together')
        if args.push and not args.production:
            parser.error('--push is for --production')
    if getattr(args, 'profile', None) and not args.profile.is_file():
        parser.error(f'no profile at {args.profile}')
    return args


def terminate(*_):
    for process in list(running):
        process.terminate()
    raise SystemExit('mobile-release: interrupted')


def main(argv=None):
    os.umask(0o077)
    args = arguments(argv)
    signal.signal(signal.SIGTERM, terminate)
    os.chdir(ROOT)
    commands = dict(ios=ios, android=android, all=build_all, warm=warm, confirm=confirm, clean=clean)
    commands[args.command](args)


if __name__ == '__main__':
    main()
