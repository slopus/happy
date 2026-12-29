"""Build Happy's signed store artifacts on a Happy Mac, from clean main. Nothing uploads.

    mobile_release.py ios --variant production --build N --push
    mobile_release.py ios --variant preview --build N --profile <preview.mobileprovision>
    mobile_release.py android --version-code N
    mobile_release.py clean

Run with /usr/bin/python3 -B from the primary checkout of the Happy repository, with
the signing secrets attached (see AGENTS.md, "Building mobile releases"). Each build
puts the checkout on main at a freshly fetched origin/main, checks the native version,
builds, verifies the artifact, writes manifest.json next to it and prints that last.
Upload the manifest's file with the App Store Connect or Google Play plugin.
"""
import argparse
import base64
import binascii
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
import zipfile


ROOT = Path(__file__).resolve().parents[2]
IOS = Path('packages/happy-ios')
ANDROID = Path('packages/happy-android')
EXPORT = IOS / 'scripts/export/export.py'
CONTEXT = Path('.context')
GRADLE_HOME = CONTEXT / 'mobile-release-gradle'
# Homebrew's rustup before rustup's own installs (Homebrew's plain rust has no iOS
# targets), then Homebrew for node, xcodegen and the JDK.
TOOL_PATHS = ('/opt/homebrew/opt/rustup/bin', str(Path.home() / '.cargo/bin'), '/opt/homebrew/bin')
JAVA_HOME = '/opt/homebrew/opt/openjdk@21/libexec/openjdk.jdk/Contents/Home'
# Android SDKs on the Happy Macs; the build takes the first with the NDK libs.versions.toml pins.
ANDROID_SDKS = (str(Path.home() / 'android-sdk'), '/opt/homebrew/share/android-commandlinetools')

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
ANDROID_ABIS = ('arm64-v8a', 'armeabi-v7a', 'x86_64')

# Production's checked-in build number, in the four places that must agree.
BUILD_NUMBER_FILES = (
    (IOS / 'App/Info-Production.plist',
     r'(<key>CFBundleVersion</key>\s*<string>)(\d+)(</string>)'),
    (IOS / 'project.yml',
     r'(PRODUCT_BUNDLE_IDENTIFIER: com\.ex3ndr\.happy\n(?: {10}[A-Z_]+: [^\n]*\n)*? {10}'
     r'CURRENT_PROJECT_VERSION: ")(\d+)(")'),
    (IOS / 'Tests/HappyCoreTests/AppConfigurationTests.swift',
     r'(variant == \.production \? ")(\d+)(" : "1")'),
    (IOS / 'Share/FullApp.yml',
     r'(PRODUCT_BUNDLE_IDENTIFIER: com\.ex3ndr\.happy\.Share\n(?: {10}[A-Z_]+: [^\n]*\n)*? {10}'
     r'CURRENT_PROJECT_VERSION: ")(\d+)(")'),
)


def fail(stage, message):
    raise SystemExit(f'mobile-release: {stage} failed: {message}')


def say(message):
    print(f'mobile-release: {message}', flush=True)


def run(*args, root=None, **kwargs):
    return subprocess.run([str(a) for a in args], cwd=root or ROOT, check=True, **kwargs)


def output(*args, root=None, env=None):
    return subprocess.check_output([str(a) for a in args], cwd=root or ROOT, text=True, env=env).strip()


def git(*args, root=None):
    return output('git', *args, root=root)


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
    git('fetch', '-q', 'origin', 'main', root=root)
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


def still_at_origin(commit, stage, root=None):
    """Stop, without rebasing, when origin/main moved past the commit being built."""
    git('fetch', '-q', 'origin', 'main', root=root)
    upstream = git('rev-parse', 'origin/main', root=root)
    if upstream != commit or git('rev-parse', 'HEAD', root=root) != commit:
        fail(stage, f'origin/main moved to {upstream[:12]} while building {commit[:12]}. '
                    'Nothing was rebased; run the command again.')


def native_version(platform):
    """`check` the platform, and require both platforms to carry the same version."""
    env = tool_env()
    try:
        version = output('node', 'scripts/native-version.cjs', 'check', platform, env=env)
    except subprocess.CalledProcessError:
        fail('version check', f'native-version.cjs check {platform} failed (output above). '
                              'Run `set ios` and `set android`, land both on main, then rerun.')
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
        fail('build number', 'the bump did not reach all four files')
    git('add', *(str(path) for path, _ in BUILD_NUMBER_FILES), root=root)
    git('commit', '-q', '-m', f'iOS: set production build {build} for {version}', root=root)
    pushed = subprocess.run(['git', 'push', '-q', 'origin', 'HEAD:main'], cwd=root or ROOT)
    if pushed.returncode:
        git('reset', '-q', '--hard', commit, root=root)
        fail('push', 'origin/main moved (or the push was refused); the bump commit was dropped locally. '
                     'Nothing was force-pushed or rebased; run the command again.')
    head = git('rev-parse', 'HEAD', root=root)
    still_at_origin(head, 'push', root)
    say(f'pushed production build {build} to main as {head[:12]}')
    return head


def stream(command, env, marker=None):
    """Run `command`, echoing its output; return the first group `marker` matched."""
    found = None
    with subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                          text=True, bufsize=1) as process:
        for line in process.stdout:
            sys.stdout.write(line)
            sys.stdout.flush()
            match = marker and re.search(marker, line)
            if match and not found:
                found = match[1]
    return process.returncode, found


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


def ios(args):
    require_env(IOS_SECRETS)
    expected_bundle = IOS_VARIANTS[args.variant]['bundle']
    commit = clean_main()
    version = native_version('ios')
    command = ['/usr/bin/python3', '-B', str(EXPORT)]
    if args.variant == 'production':
        commit = production_build_number(args.build, args.push, version, commit)
    else:
        command += ['--preview', '--build', str(args.build), '--profile', str(args.profile.resolve())]
    still_at_origin(commit, 'export')
    say(f'exporting iOS {args.variant} {version} ({args.build}) from {commit[:12]}')
    code, out = stream(command, tool_env(), r'Output and private build logs in (\S+)')
    if code:
        where = f' Logs: {out} (archive.log, export.log, session.log).' if out else ''
        fail('export', f'export.py exited with {code}.{where}')
    out = Path(out)
    manifest = verify_ios(out, dict(variant=args.variant, bundle=expected_bundle, version=version,
                                    build=str(args.build)), commit)
    return write_manifest(out, manifest)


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


def android_sdk(base=None):
    """ANDROID_HOME if set, else the first known SDK that has the pinned NDK."""
    source = os.environ if base is None else base
    pinned = re.search(r'^android-ndk = "([^"]+)"', (ROOT / ANDROID / 'gradle/libs.versions.toml').read_text(), re.M)[1]
    candidates = [source['ANDROID_HOME']] if source.get('ANDROID_HOME') else list(ANDROID_SDKS)
    for sdk in candidates:
        if (Path(sdk) / 'ndk' / pinned).is_dir() or source.get('ANDROID_NDK_HOME'):
            return sdk
    fail('android sdk', f'no Android SDK with NDK {pinned} in {", ".join(candidates)}: '
                        f'sdkmanager "ndk;{pinned}", or set ANDROID_HOME / ANDROID_NDK_HOME')


def gradle_env(keystore, version_code, commit, timestamp, scratch, base=None):
    """Gradle's environment: the build's inputs under the names build.gradle.kts reads, nothing else secret."""
    source = dict(os.environ if base is None else base)
    env = {key: value for key, value in source.items()
           if key not in ANDROID_SECRETS and key not in IOS_SECRETS
           and not key.startswith(('HAPPY_', 'EXPO_PUBLIC_'))}
    env = tool_env(env)
    env.update(
        JAVA_HOME=source.get('JAVA_HOME') or JAVA_HOME,
        ANDROID_HOME=android_sdk(source),
        GRADLE_USER_HOME=str((ROOT / GRADLE_HOME).resolve()),
        TMPDIR=str(scratch), TMP=str(scratch), TEMP=str(scratch),
        HAPPY_RELEASE_KEYSTORE=str(keystore),
        HAPPY_RELEASE_KEYSTORE_PASSWORD=source['ANDROID_KEYSTORE_PASSWORD'],
        HAPPY_RELEASE_KEY_ALIAS=source['ANDROID_KEY_ALIAS'],
        HAPPY_RELEASE_KEY_PASSWORD=source['ANDROID_KEY_PASSWORD'],
        HAPPY_VERSION_CODE=str(version_code),
        HAPPY_CALL_AGENT_V3_ID=source['ELEVENLABS_AGENT_ID'],
        EXPO_PUBLIC_POSTHOG_API_KEY=source['POSTHOG_KEY'],
        EXPO_PUBLIC_REVENUE_CAT_GOOGLE=source['REVENUECAT_ANDROID_KEY'],
        HAPPY_BUILD_COMMIT_SHA=commit,
        HAPPY_BUILD_COMMIT_TIMESTAMP=timestamp,
    )
    env['PATH'] = os.pathsep.join([str(Path(env['JAVA_HOME']) / 'bin'), env['PATH']])
    return env


def stop_gradle(env):
    if (ROOT / GRADLE_HOME).is_dir():
        subprocess.run(['./gradlew', '--stop', '-q'], cwd=ROOT / ANDROID, env=env, check=False)


def android(args):
    require_env(ANDROID_SECRETS)
    try:
        keystore_bytes = base64.b64decode(os.environ['ANDROID_KEYSTORE_BASE64'], validate=True)
    except (binascii.Error, ValueError):
        fail('inputs', 'ANDROID_KEYSTORE_BASE64 is not base64')
    commit = clean_main()
    version = native_version('android')
    timestamp = git('show', '-s', '--format=%cI', commit)
    (ROOT / CONTEXT).mkdir(exist_ok=True)
    out = Path(tempfile.mkdtemp(dir=ROOT / CONTEXT, prefix='mobile-release-android-')).resolve()
    scratch = out / 'tmp'
    scratch.mkdir()
    # The keystore lives only in this private folder, for the length of the Gradle run.
    secret = Path(tempfile.mkdtemp(dir=out, prefix='keystore-'))
    keystore = secret / 'upload.jks'
    with keystore.open('wb') as file:
        os.chmod(keystore, 0o600)
        file.write(keystore_bytes)
    env = gradle_env(keystore, args.version_code, commit, timestamp, scratch)
    say(f'building Android release {version} ({args.version_code}) from {commit[:12]}; output in {out}')
    try:
        # No configuration cache: it would store the signing inputs on disk.
        built = subprocess.run(['./gradlew', '--console=plain', '--no-configuration-cache', ':app:bundleRelease'],
                               cwd=ROOT / ANDROID, env=env)
    finally:
        shutil.rmtree(secret, ignore_errors=True)
        quiet = {key: value for key, value in env.items() if not key.startswith('HAPPY_RELEASE_')}
        stop_gradle(quiet)
    if built.returncode:
        fail('gradle', f':app:bundleRelease exited with {built.returncode} (output above)')
    still_at_origin(commit, 'gradle')
    aab = out / f'happy-{version}-{args.version_code}.aab'
    shutil.copyfile(ROOT / AAB, aab)
    manifest = verify_android(aab, env, version, args.version_code, commit)
    shutil.rmtree(scratch, ignore_errors=True)
    return write_manifest(out, manifest)


def verify_android(aab, env, version, version_code, commit):
    jarsigner = Path(env['JAVA_HOME']) / 'bin/jarsigner'
    checked = subprocess.run([str(jarsigner), '-verify', '-verbose', '-certs', str(aab)],
                             capture_output=True, text=True, env=env)
    problems = check_jarsigner(checked.stdout + checked.stderr)
    with zipfile.ZipFile(aab) as bundle:
        attributes = manifest_attributes(bundle.read('base/manifest/AndroidManifest.xml'))
        files = set(bundle.namelist())
    if attributes.get('package') != 'com.ex3ndr.happy':
        problems.append(f'package is {attributes.get("package")!r}, expected com.ex3ndr.happy')
    if attributes.get('versionCode') != str(version_code):
        problems.append(f'versionCode is {attributes.get("versionCode")!r}, expected {version_code}')
    if attributes.get('versionName') != version:
        problems.append(f'versionName is {attributes.get("versionName")!r}, expected {version}')
    # Widget scripts run in the widget core; the Python before them, and the styles of their web
    # pages, come from each server, never in the app.
    missing = [abi for abi in ANDROID_ABIS if f'base/lib/{abi}/libhappy_widget_core.so' not in files]
    if missing:
        problems.append(f'the widget core is missing for {", ".join(missing)}')
    served = sorted(name for name in files if name.endswith('.py') or name.startswith('base/assets/widgets/'))
    if served:
        problems.append(f'the bundle holds {", ".join(served)}, which only debug builds may')
    if problems:
        fail('verify', '; '.join(problems))
    return dict(platform='android', variant='release', file=str(aab), sha256=sha256(aab),
                package='com.ex3ndr.happy', version=version, version_code=int(version_code), commit=commit)


# Shared ------------------------------------------------------------------------------

def write_manifest(out, manifest):
    (out / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
    print(json.dumps(manifest, indent=2), flush=True)
    return manifest


def ignored(paths, keep):
    """Ignored paths under `paths` (never tracked files) whose name is in `keep`."""
    listed = subprocess.run(['git', 'clean', '-ndX', '--', *paths], cwd=ROOT, capture_output=True,
                            text=True, check=True).stdout
    found = [line[len('Would remove '):] for line in listed.splitlines() if line.startswith('Would remove ')]
    return [path for path in found if Path(path.rstrip('/')).name in keep]


def clean(args):
    """Remove this checkout's release outputs; check that no signing keychain is left."""
    env = tool_env(dict(os.environ, JAVA_HOME=os.environ.get('JAVA_HOME') or JAVA_HOME,
                        GRADLE_USER_HOME=str((ROOT / GRADLE_HOME).resolve())))
    stop_gradle(env)
    removed = [str(path.relative_to(ROOT)) for path in sorted((ROOT / CONTEXT).glob('happy-ios-*'))
               + sorted((ROOT / CONTEXT).glob('mobile-release-*'))]
    removed += ignored([str(ANDROID)], {'build', '.gradle', '.kotlin', '.cxx'})
    if not args.keep_calls_core:
        removed += ignored(['packages/happy-calls-core', 'packages/happy-widget-core'], {'target'})
    for path in removed:
        target = ROOT / path
        if target.is_dir() and not target.is_symlink():
            shutil.rmtree(target)
        elif target.exists() or target.is_symlink():
            target.unlink()
    for path in removed:
        say(f'removed {path}')
    keychains = subprocess.run(['/usr/bin/security', 'list-keychains', '-d', 'user'],
                               capture_output=True, text=True).stdout.strip()
    if keychains:
        fail('clean', 'the user keychain list is not empty. Another signing session may be running; '
                      'if none is, an interrupted export left it (see packages/happy-ios/scripts/export/README.md).')
    say('clean; the user keychain list is empty')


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
    clean_parser = commands.add_parser('clean', help="remove this checkout's build outputs")
    clean_parser.add_argument('--keep-calls-core', action='store_true',
                              help="keep the calls and widget cores' Rust target/ for a later build in this checkout")
    args = parser.parse_args(argv)
    if args.command == 'ios':
        if args.variant == 'preview' and not args.profile:
            parser.error('a preview needs --profile')
        if args.variant == 'preview' and args.push:
            parser.error('a preview commits nothing: drop --push')
        if args.variant == 'production' and args.profile:
            parser.error('production signs with the secret\'s own profile: drop --profile')
        if args.profile and not args.profile.is_file():
            parser.error(f'no profile at {args.profile}')
    return args


def terminate(*_):
    raise SystemExit('mobile-release: interrupted')


def main(argv=None):
    os.umask(0o077)
    args = arguments(argv)
    signal.signal(signal.SIGTERM, terminate)
    os.chdir(ROOT)
    dict(ios=ios, android=android, clean=clean)[args.command](args)


if __name__ == '__main__':
    main()
