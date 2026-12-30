"""Offline checks for mobile_release.py. Never signs, builds or uploads.

    /usr/bin/python3 -B -m unittest discover -s scripts/mobile-release
"""
import contextlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import zipfile

import mobile_release as release


GIT_IDENTITY = dict(GIT_AUTHOR_NAME='Test', GIT_AUTHOR_EMAIL='test@example.com',
                    GIT_COMMITTER_NAME='Test', GIT_COMMITTER_EMAIL='test@example.com',
                    GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM='1')


def scratch(case):
    parent = release.ROOT / '.context'
    parent.mkdir(exist_ok=True)
    folder = tempfile.TemporaryDirectory(dir=parent, prefix='mobile-release-test-')
    case.addCleanup(folder.cleanup)
    patcher = patch.dict(os.environ, dict(GIT_IDENTITY, TMPDIR=folder.name, TMP=folder.name, TEMP=folder.name))
    patcher.start()
    case.addCleanup(patcher.stop)
    return Path(folder.name)


def quiet():
    return contextlib.redirect_stdout(io.StringIO())


def sh(root, *args):
    return subprocess.check_output(['git', *args], cwd=root, text=True, stderr=subprocess.STDOUT).strip()


class Repositories:
    """A bare origin on disk and a clone holding production's four build-number files."""

    def __init__(self, case):
        base = scratch(case)
        self.origin = base / 'origin.git'
        self.clone = base / 'clone'
        sh(base, 'init', '-q', '--bare', '-b', 'main', str(self.origin))
        sh(base, 'clone', '-q', str(self.origin), str(self.clone))
        for path, _ in release.BUILD_NUMBER_FILES:
            (self.clone / path).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(release.ROOT / path, self.clone / path)
        sh(self.clone, 'checkout', '-q', '-b', 'main')
        sh(self.clone, 'add', '.')
        sh(self.clone, 'commit', '-q', '-m', 'start')
        sh(self.clone, 'push', '-q', 'origin', 'main')
        self.base = base

    def head(self):
        return sh(self.clone, 'rev-parse', 'HEAD')

    def commit_elsewhere(self):
        other = self.base / 'other'
        if not other.exists():
            sh(self.base, 'clone', '-q', str(self.origin), str(other))
        sh(other, 'pull', '-q', 'origin', 'main')
        (other / 'other.txt').write_text(sh(other, 'rev-parse', 'HEAD'))
        sh(other, 'add', '.')
        sh(other, 'commit', '-q', '-m', 'someone else')
        sh(other, 'push', '-q', 'origin', 'HEAD:main')


class ArgumentTests(unittest.TestCase):
    def parse(self, *argv):
        with contextlib.redirect_stderr(io.StringIO()):
            return release.arguments(list(argv))

    def test_ios_variants(self):
        args = self.parse('ios', '--variant', 'production', '--build', '205', '--push')
        self.assertEqual((args.variant, args.build, args.push), ('production', 205, True))
        profile = scratch(self) / 'preview.mobileprovision'
        profile.write_bytes(b'profile')
        args = self.parse('ios', '--variant', 'preview', '--build', '12', '--profile', str(profile))
        self.assertEqual(args.profile, profile)

    def test_ios_rejects_mismatched_options(self):
        profile = scratch(self) / 'preview.mobileprovision'
        profile.write_bytes(b'profile')
        for argv in (['ios', '--variant', 'preview', '--build', '3'],
                     ['ios', '--variant', 'preview', '--build', '3', '--profile', str(profile), '--push'],
                     ['ios', '--variant', 'production', '--build', '3', '--profile', str(profile)],
                     ['ios', '--variant', 'preview', '--build', '3', '--profile', str(profile) + '.missing'],
                     ['ios', '--variant', 'production', '--build', '0'],
                     ['ios', '--variant', 'production', '--build', 'x'],
                     ['ios', '--variant', 'dev', '--build', '3'],
                     ['ios', '--variant', 'production']):
            with self.subTest(argv=argv), self.assertRaises(SystemExit):
                self.parse(*argv)

    def test_android_and_clean(self):
        self.assertEqual(self.parse('android', '--version-code', '1234').version_code, 1234)
        with self.assertRaises(SystemExit):
            self.parse('android')
        self.assertFalse(self.parse('clean').keep_calls_core)


class InputTests(unittest.TestCase):
    def test_missing_and_malformed_inputs_are_named_never_shown(self):
        values = dict.fromkeys(release.ANDROID_SECRETS, 'sekret-value')
        values.update(ELEVENLABS_AGENT_ID='agent_x', POSTHOG_KEY='phc_x', REVENUECAT_ANDROID_KEY='nope-sekret')
        values.pop('ANDROID_KEY_PASSWORD')
        with patch.dict(os.environ, values, clear=True), self.assertRaises(SystemExit) as caught:
            release.require_env(release.ANDROID_SECRETS)
        message = str(caught.exception)
        self.assertIn('ANDROID_KEY_PASSWORD is missing', message)
        self.assertIn('REVENUECAT_ANDROID_KEY is malformed', message)
        self.assertNotIn('sekret', message)

    def test_gradle_gets_build_names_only(self):
        base = dict(PATH='/usr/bin', ANDROID_KEYSTORE_BASE64='a2V5', ANDROID_KEYSTORE_PASSWORD='store',
                    ANDROID_KEY_ALIAS='upload', ANDROID_KEY_PASSWORD='key', ELEVENLABS_AGENT_ID='agent_x',
                    POSTHOG_KEY='phc_x', REVENUECAT_ANDROID_KEY='goog_x', APPLE_DISTRIBUTION_P12_PASSWORD='p',
                    HAPPY_RELEASE_WITHOUT_CALL_AGENT='1', HAPPY_VERSION_NAME='9.9.9')
        with patch.object(release, 'android_sdk', return_value='/sdk'):
            env = release.gradle_env(Path('/k/upload.jks'), 205, 'abc', '2026-12-19T00:00:00Z', Path('/s'), base)
        self.assertEqual(env['ANDROID_HOME'], '/sdk')
        self.assertEqual(env['HAPPY_RELEASE_KEYSTORE'], '/k/upload.jks')
        self.assertEqual((env['HAPPY_RELEASE_KEYSTORE_PASSWORD'], env['HAPPY_RELEASE_KEY_ALIAS'],
                          env['HAPPY_RELEASE_KEY_PASSWORD']), ('store', 'upload', 'key'))
        self.assertEqual((env['HAPPY_VERSION_CODE'], env['HAPPY_CALL_AGENT_V3_ID'],
                          env['EXPO_PUBLIC_POSTHOG_API_KEY'], env['EXPO_PUBLIC_REVENUE_CAT_GOOGLE']),
                         ('205', 'agent_x', 'phc_x', 'goog_x'))
        self.assertEqual((env['HAPPY_BUILD_COMMIT_SHA'], env['HAPPY_BUILD_COMMIT_TIMESTAMP']),
                         ('abc', '2026-12-19T00:00:00Z'))
        for name in ('ANDROID_KEYSTORE_BASE64', 'ANDROID_KEYSTORE_PASSWORD', 'APPLE_DISTRIBUTION_P12_PASSWORD',
                     'HAPPY_RELEASE_WITHOUT_CALL_AGENT', 'HAPPY_VERSION_NAME'):
            self.assertNotIn(name, env)
        self.assertEqual(env['TMPDIR'], '/s')
        self.assertTrue(env['GRADLE_USER_HOME'].endswith('.context/mobile-release-gradle'))
        self.assertTrue(env['PATH'].startswith(release.JAVA_HOME + '/bin'))
        self.assertLess(env['PATH'].index('/opt/homebrew/opt/rustup/bin'), env['PATH'].index('/opt/homebrew/bin'))


    def test_sdk_with_the_pinned_ndk_is_chosen(self):
        root = scratch(self)
        pinned = release.re.search(r'^android-ndk = "([^"]+)"', (release.ROOT / release.ANDROID /
                                   'gradle/libs.versions.toml').read_text(), release.re.M)[1]
        bare, full = root / 'bare', root / 'full'
        bare.mkdir()
        (full / 'ndk' / pinned).mkdir(parents=True)
        with patch.object(release, 'ANDROID_SDKS', (str(bare), str(full))):
            self.assertEqual(release.android_sdk({}), str(full))
            with self.assertRaisesRegex(SystemExit, f'no Android SDK with NDK {pinned}'):
                release.android_sdk(dict(ANDROID_HOME=str(bare)))
            self.assertEqual(release.android_sdk(dict(ANDROID_HOME=str(bare), ANDROID_NDK_HOME='/ndk')), str(bare))


class BuildNumberTests(unittest.TestCase):
    def test_checked_in_numbers_agree(self):
        numbers = release.read_build_numbers()
        self.assertEqual(len(numbers), 4)
        self.assertEqual(len(set(numbers.values())), 1)

    def test_bump_changes_exactly_four_lines(self):
        repos = Repositories(self)
        current, = set(release.read_build_numbers(repos.clone).values())
        release.write_build_number(current + 1, repos.clone)
        self.assertEqual(set(release.read_build_numbers(repos.clone).values()), {current + 1})
        changed = [line for line in sh(repos.clone, 'diff', '-U0').splitlines()
                   if line.startswith('+') and not line.startswith('+++')]
        self.assertEqual(len(changed), 4)
        self.assertTrue(all(str(current + 1) in line for line in changed))
        share = (repos.clone / release.IOS / 'Share/FullApp.yml').read_text()
        self.assertIn(f'CURRENT_PROJECT_VERSION: "{current + 1}"', share)
        # The base and other variants' build numbers stay "1".
        self.assertIn('CURRENT_PROJECT_VERSION: "1"', (repos.clone / release.IOS / 'project.yml').read_text())

    def test_bump_commits_and_pushes_to_main(self):
        repos = Repositories(self)
        current, = set(release.read_build_numbers(repos.clone).values())
        with quiet():
            commit = release.clean_main(repos.clone)
            head = release.production_build_number(current + 1, True, '2026.12.6', commit, repos.clone)
        self.assertEqual(sh(repos.clone, 'log', '-1', '--format=%s'),
                         f'iOS: set production build {current + 1} for 2026.12.6')
        self.assertEqual(head, sh(repos.origin, 'rev-parse', 'main'))
        self.assertEqual(sh(repos.clone, 'rev-parse', 'HEAD~1'), commit)
        # Already at the number: nothing to commit.
        with quiet():
            self.assertEqual(release.production_build_number(current + 1, True, '2026.12.6', head, repos.clone), head)
        self.assertEqual(sh(repos.clone, 'rev-parse', 'HEAD'), head)

    def test_bump_refuses_wrong_numbers_and_needs_push(self):
        repos = Repositories(self)
        current, = set(release.read_build_numbers(repos.clone).values())
        commit = repos.head()
        for build, push, reason in ((current + 2, True, f'must be {current + 1}'),
                                    (current - 1, True, f'must be {current + 1}'),
                                    (current + 1, False, 'rerun with --push')):
            with self.subTest(build=build), self.assertRaisesRegex(SystemExit, reason):
                release.production_build_number(build, push, '2026.12.6', commit, repos.clone)
        self.assertEqual(repos.head(), commit)
        self.assertFalse(sh(repos.clone, 'status', '--porcelain'))

    def test_bump_stops_without_rebasing_when_main_moved(self):
        repos = Repositories(self)
        current, = set(release.read_build_numbers(repos.clone).values())
        commit = repos.head()
        repos.commit_elsewhere()
        moved = sh(repos.origin, 'rev-parse', 'main')
        with quiet(), contextlib.redirect_stderr(io.StringIO()), \
                self.assertRaisesRegex(SystemExit, 'Nothing was force-pushed or rebased'):
            release.production_build_number(current + 1, True, '2026.12.6', commit, repos.clone)
        self.assertEqual(repos.head(), commit)
        self.assertEqual(sh(repos.origin, 'rev-parse', 'main'), moved)

    def test_disagreeing_numbers_stop(self):
        repos = Repositories(self)
        path = repos.clone / release.BUILD_NUMBER_FILES[2][0]
        path.write_text(path.read_text().replace('variant == .production ? "', 'variant == .production ? "9'))
        with self.assertRaisesRegex(SystemExit, 'disagree'):
            release.production_build_number(1, True, 'v', repos.head(), repos.clone)


class StepZeroTests(unittest.TestCase):
    def test_moves_a_clean_branch_checkout_to_origin_main(self):
        repos = Repositories(self)
        repos.commit_elsewhere()
        sh(repos.clone, 'checkout', '-q', '-b', 'feature')
        with quiet():
            commit = release.clean_main(repos.clone)
        self.assertEqual(commit, sh(repos.origin, 'rev-parse', 'main'))
        self.assertEqual(sh(repos.clone, 'branch', '--show-current'), 'main')

    def test_refuses_dirty_trees_unpushed_main_and_worktrees(self):
        repos = Repositories(self)
        (repos.clone / 'dirty.txt').write_text('x')
        with self.assertRaisesRegex(SystemExit, 'not clean'):
            release.clean_main(repos.clone)
        sh(repos.clone, 'add', '.')
        sh(repos.clone, 'commit', '-q', '-m', 'unpushed')
        with self.assertRaisesRegex(SystemExit, 'not on origin/main'):
            release.clean_main(repos.clone)
        worktree = repos.base / 'worktree'
        sh(repos.clone, 'worktree', 'add', '-q', str(worktree), 'HEAD~1')
        with self.assertRaisesRegex(SystemExit, 'not the primary checkout'):
            release.clean_main(worktree)

    def test_moved_origin_stops_the_build(self):
        repos = Repositories(self)
        commit = repos.head()
        release.still_at_origin(commit, 'export', repos.clone)
        repos.commit_elsewhere()
        with self.assertRaisesRegex(SystemExit, 'export failed: origin/main moved .*Nothing was rebased'):
            release.still_at_origin(commit, 'export', repos.clone)


EXPECTED = dict(variant='production', bundle='com.ex3ndr.happy', version='2026.12.6', build='205')
SIGNATURE = ('Executable=/x/Happy.app/Happy\nAuthority=iPhone Distribution: Bulka, LLC (466DQWDR8C)\n'
             'Authority=Apple Worldwide Developer Relations Certification Authority\nTeamIdentifier=466DQWDR8C\n')
INFO = dict(CFBundleIdentifier='com.ex3ndr.happy', CFBundleVersion='205', CFBundleShortVersionString='2026.12.6')
ENTITLEMENTS = {'aps-environment': 'production', 'get-task-allow': False}


class IOSVerificationTests(unittest.TestCase):
    def test_good_app_passes(self):
        self.assertEqual(release.check_ios_app(INFO, ENTITLEMENTS, SIGNATURE, EXPECTED), [])

    def test_each_mismatch_is_reported(self):
        cases = [
            (INFO, ENTITLEMENTS, SIGNATURE.replace('iPhone Distribution', 'Apple Development'), 'not signed by'),
            (INFO, dict(ENTITLEMENTS, **{'aps-environment': 'development'}), SIGNATURE, 'aps-environment'),
            (INFO, dict(ENTITLEMENTS, **{'get-task-allow': True}), SIGNATURE, 'get-task-allow'),
            (INFO, {'aps-environment': 'production'}, SIGNATURE, 'get-task-allow'),
            (dict(INFO, CFBundleVersion='204'), ENTITLEMENTS, SIGNATURE, "CFBundleVersion is '204'"),
            (dict(INFO, CFBundleIdentifier='com.slopus.happy.preview'), ENTITLEMENTS, SIGNATURE, 'CFBundleIdentifier'),
            (dict(INFO, CFBundleShortVersionString='2026.12.5'), ENTITLEMENTS, SIGNATURE, 'CFBundleShortVersionString'),
        ]
        for info, entitlements, signature, problem in cases:
            with self.subTest(problem=problem):
                problems = release.check_ios_app(info, entitlements, signature, EXPECTED)
                self.assertEqual(len(problems), 1)
                self.assertIn(problem, problems[0])

    def test_report_must_exist_match_the_commit_and_the_ipa(self):
        out = scratch(self)
        with self.assertRaisesRegex(SystemExit, 'no verified.json'):
            release.verify_ios(out, EXPECTED, 'abc')
        ipa = out / 'Happy.ipa'
        ipa.write_bytes(b'ipa')
        report = dict(ipa=str(ipa), sha256=release.sha256(ipa), commit='other')
        (out / 'verified.json').write_text(json.dumps(report))
        with self.assertRaisesRegex(SystemExit, 'not abc'):
            release.verify_ios(out, EXPECTED, 'abc')
        (out / 'verified.json').write_text(json.dumps(dict(report, commit='abc', sha256='0' * 64)))
        with self.assertRaisesRegex(SystemExit, 'changed after'):
            release.verify_ios(out, EXPECTED, 'abc')


def varint(value):
    out = bytearray()
    while True:
        byte = value & 0x7f
        value >>= 7
        out.append(byte | (0x80 if value else 0))
        if not value:
            return bytes(out)


def field(number, value):
    if isinstance(value, int):
        return varint(number << 3) + varint(value)
    return varint(number << 3 | 2) + varint(len(value)) + value


def attribute(name, value, compiled=b''):
    # aapt2's XmlAttribute: namespace_uri 1, name 2, value 3, resource_id 5, compiled_item 6.
    return (field(1, b'http://schemas.android.com/apk/res/android') + field(2, name.encode())
            + field(3, value.encode()) + field(5, 0x0101021b) + (field(6, compiled) if compiled else b''))


def manifest(**attributes):
    # XmlNode.element 1 > XmlElement: name 3, attribute 4, child 5.
    child = field(1, field(3, b'application') + field(4, attribute('label', 'Happy')))
    element = field(3, b'manifest') + b''.join(field(4, attribute(name, value, field(1, field(2, 205))))
                                               for name, value in attributes.items()) + field(5, child)
    return field(1, element)


JARSIGNER = """
s   12345 Thu Dec 19 10:00:00 UTC 2026 base/dex/classes.dex

      >>> Signer
      X.509, CN=Happy Android Upload, O=Happy, C=US
      [certificate is valid from 1/1/26, 12:00 AM to 1/1/51, 12:00 AM]

jar verified.
"""


class AndroidVerificationTests(unittest.TestCase):
    def test_manifest_attributes_from_proto(self):
        data = manifest(package='com.ex3ndr.happy', versionCode='205', versionName='2026.12.6')
        self.assertEqual(release.manifest_attributes(data),
                         dict(package='com.ex3ndr.happy', versionCode='205', versionName='2026.12.6'))
        self.assertEqual(release.manifest_attributes(b'\xff\xff\xff'), {})

    def test_jarsigner_output(self):
        self.assertEqual(release.check_jarsigner(JARSIGNER), [])
        self.assertIn('not signed by', release.check_jarsigner(JARSIGNER.replace('Happy Android Upload', 'Android Debug'))[0])
        self.assertTrue(release.check_jarsigner('jar is unsigned.\n'))
        # JDK 21 prints the DN most significant part first.
        reversed_dn = JARSIGNER.replace('CN=Happy Android Upload, O=Happy, C=US', 'C=US, O=Happy, CN=Happy Android Upload')
        self.assertEqual(release.check_jarsigner(reversed_dn), [])
        self.assertTrue(release.check_jarsigner(reversed_dn.replace('O=Happy', 'O=Android')))

    def test_verify_android_bundle(self):
        out = scratch(self)
        aab = out / 'happy.aab'

        cores = [f'base/lib/{abi}/libhappy_widget_core.so' for abi in ('arm64-v8a', 'armeabi-v7a', 'x86_64')]

        def bundle(files=cores, **attributes):
            with zipfile.ZipFile(aab, 'w') as package:
                package.writestr('base/manifest/AndroidManifest.xml', manifest(**attributes))
                for name in files:
                    package.writestr(name, '')

        signed = subprocess.CompletedProcess([], 0, JARSIGNER, '')
        env = dict(JAVA_HOME='/jdk')
        bundle(package='com.ex3ndr.happy', versionCode='205', versionName='2026.12.6')
        with patch.object(release.subprocess, 'run', return_value=signed) as run:
            result = release.verify_android(aab, env, '2026.12.6', 205, 'abc')
        self.assertEqual(run.call_args.args[0][:4], ['/jdk/bin/jarsigner', '-verify', '-verbose', '-certs'])
        self.assertEqual((result['version_code'], result['version'], result['sha256']),
                         (205, '2026.12.6', release.sha256(aab)))
        bundle(package='com.ex3ndr.happy', versionCode='204', versionName='2026.12.5')
        with patch.object(release.subprocess, 'run', return_value=signed), \
                self.assertRaisesRegex(SystemExit, "versionCode is '204'.*versionName is '2026.12.5'"):
            release.verify_android(aab, env, '2026.12.6', 205, 'abc')
        # A bundle carries the widget core for every ABI, and never the preamble and page styles servers give the app.
        for files, problem in ((cores[:2], 'the widget core is missing for x86_64'),
                               ([], 'missing for arm64-v8a, armeabi-v7a, x86_64'),
                               (cores + ['base/assets/widgets/preamble.py'], 'holds base/assets/widgets/preamble.py'),
                               (cores + ['base/assets/widgets/page.css'], 'holds base/assets/widgets/page.css')):
            bundle(files, package='com.ex3ndr.happy', versionCode='205', versionName='2026.12.6')
            with self.subTest(files=files), patch.object(release.subprocess, 'run', return_value=signed), \
                    self.assertRaisesRegex(SystemExit, problem):
                release.verify_android(aab, env, '2026.12.6', 205, 'abc')


class CleanTests(unittest.TestCase):
    def test_clean_removes_the_ios_cores_rust_builds_unless_kept(self):
        def looked(*flags):
            root = scratch(self)
            with patch.object(release, 'ROOT', root), patch.object(release, 'stop_gradle'), quiet(), \
                    patch.object(release, 'ignored', return_value=[]) as ignored, \
                    patch.object(release.subprocess, 'run', return_value=subprocess.CompletedProcess([], 0, '')):
                release.clean(release.arguments(['clean', *flags]))
            return [path for call in ignored.call_args_list if call.args[1] == {'target'} for path in call.args[0]]

        self.assertEqual(looked(), ['packages/happy-calls-core', 'packages/happy-widget-core'])
        self.assertEqual(looked('--keep-calls-core'), [])


class ManifestTests(unittest.TestCase):
    def test_manifest_is_written_and_printed_last(self):
        out = scratch(self)
        printed = io.StringIO()
        with contextlib.redirect_stdout(printed):
            release.write_manifest(out, dict(platform='ios', file='x.ipa'))
        self.assertEqual(json.loads((out / 'manifest.json').read_text()), dict(platform='ios', file='x.ipa'))
        self.assertEqual(json.loads(printed.getvalue()), dict(platform='ios', file='x.ipa'))


if __name__ == '__main__':
    unittest.main()
