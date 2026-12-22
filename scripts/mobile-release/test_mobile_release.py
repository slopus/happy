"""Offline checks for mobile_release.py. Never signs, builds or uploads.

    /usr/bin/python3 -B -m unittest discover -s scripts/mobile-release
"""
import contextlib
import gzip
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import threading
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
    """A bare origin on disk and a clone holding production's three build-number files."""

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
        self.assertFalse(self.parse('clean').caches)
        self.assertFalse(self.parse('clean', '--keep-calls-core').caches)
        self.assertEqual(self.parse('warm', 'ios', '--keep', '--xcodebuild', '-flag', 'A=1').xcodebuild, ['-flag', 'A=1'])

    def test_all_needs_builds_and_consistent_options(self):
        profile = scratch(self) / 'preview.mobileprovision'
        profile.write_bytes(b'profile')
        args = self.parse('all', '--production', '3', '--push', '--preview', '4', '--profile', str(profile),
                          '--version-code', '5')
        self.assertEqual((args.production, args.preview, args.version_code, args.clean_build), (3, 4, 5, False))
        for argv in (['all'], ['all', '--preview', '4'], ['all', '--version-code', '5', '--push'],
                     ['all', '--production', '3', '--profile', str(profile)]):
            with self.subTest(argv=argv), self.assertRaises(SystemExit):
                self.parse(*argv)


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
            env = release.gradle_env(Path('/k/upload.jks'), 205, 'abc', '2026-12-19T00:00:00Z', Path('/s'), Path('/g'), base)
            unsigned = release.gradle_env(None, 1, 'abc', 'then', Path('/s'), Path('/g'), base)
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
        self.assertEqual(env['GRADLE_USER_HOME'], '/g')
        self.assertEqual(unsigned['HAPPY_RELEASE_WITHOUT_CALL_AGENT'], '1')
        self.assertFalse({'store', 'key', 'agent_x', 'phc_x', 'goog_x', 'a2V5', 'p'} & set(unsigned.values()))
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
        self.assertEqual(len(numbers), 3)
        self.assertEqual(len(set(numbers.values())), 1)

    def test_bump_changes_exactly_three_lines(self):
        repos = Repositories(self)
        current, = set(release.read_build_numbers(repos.clone).values())
        release.write_build_number(current + 1, repos.clone)
        self.assertEqual(set(release.read_build_numbers(repos.clone).values()), {current + 1})
        changed = [line for line in sh(repos.clone, 'diff', '-U0').splitlines()
                   if line.startswith('+') and not line.startswith('+++')]
        self.assertEqual(len(changed), 3)
        self.assertTrue(all(str(current + 1) in line for line in changed))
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
                self.assertRaisesRegex(release.MainMoved, 'Nothing was force-pushed or rebased'):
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

    def test_a_build_survives_main_moving_on_but_not_losing_its_commit(self):
        repos = Repositories(self)
        commit = repos.head()
        repos.commit_elsewhere()
        with quiet():
            release.still_on_main(commit, 'main check', repos.clone)
        sh(repos.clone, 'checkout', '-q', '--orphan', 'rewritten')
        sh(repos.clone, 'commit', '-q', '-m', 'rewritten')
        sh(repos.clone, 'push', '-q', '-f', 'origin', 'HEAD:main')
        with quiet(), self.assertRaisesRegex(SystemExit, 'not on origin/main any more'):
            release.still_on_main(commit, 'main check', repos.clone)


BAD_GATEWAY = "fatal: unable to access 'http://relay/': The requested URL returned error: 502"


class NetworkTests(unittest.TestCase):
    """The remote is a script that fails as told, then answers."""

    def answer(self, failures, error=BAD_GATEWAY):
        folder = scratch(self)
        (folder / 'left').write_text(str(failures))
        script = folder / 'remote.py'
        script.write_text('import pathlib, sys\nleft = pathlib.Path(__file__).with_name("left")\n'
                          'count = int(left.read_text())\n'
                          f'if count: left.write_text(str(count - 1)); sys.exit({error!r})\nprint("answered")\n')
        with patch.object(release.time, 'sleep') as sleep, quiet():
            try:
                return release.over_network('main check', sys.executable, script, root=folder), sleep.call_count
            except SystemExit as failure:
                return failure, sleep.call_count

    def test_transient_errors_are_retried_with_pauses(self):
        self.assertEqual(self.answer(0), ('answered', 0))
        self.assertEqual(self.answer(3), ('answered', 3))
        for error in ('fatal: the remote end hung up unexpectedly', 'Could not resolve host: relay',
                      'error: cannot lock ref refs/remotes/origin/main', 'Connection reset by peer'):
            with self.subTest(error=error):
                self.assertEqual(self.answer(1, error), ('answered', 1))

    def test_a_dead_remote_and_a_refusal_differ(self):
        failure, pauses = self.answer(99)
        self.assertIsInstance(failure, release.Unreachable)
        self.assertEqual(pauses, len(release.RETRY_DELAYS))
        failure, pauses = self.answer(99, 'remote: Permission denied')
        self.assertNotIsInstance(failure, release.Unreachable)
        self.assertIn('Permission denied', str(failure))
        self.assertEqual(pauses, 0)


class Release:
    """The release script on a clone of its own, with stubbed compilers."""

    def __init__(self, case):
        self.repos = repos = Repositories(case)
        (repos.clone / '.gitignore').write_text('/.context/\n/build/\n')
        sh(repos.clone, 'add', '.')
        sh(repos.clone, 'commit', '-q', '-m', 'ignore')
        sh(repos.clone, 'push', '-q', 'origin', 'main')
        self.area = repos.clone / '.context/mobile-release'
        self.compiled = []
        self.during = lambda: None
        self.failing = ()
        for name, value in dict(ROOT=repos.clone, AREA=self.area, RETRY_DELAYS=(), build_process=self.compile,
                                native_version=lambda platform: '2026.12.6', verify_ios=self.verify,
                                verify_android=self.verify, android_sdk=lambda *_: '/sdk',
                                require_env=lambda names: None).items():
            patcher = patch.object(release, name, value)
            patcher.start()
            case.addCleanup(patcher.stop)
        secrets = patch.dict(os.environ, ANDROID_KEYSTORE_BASE64='a2V5', ANDROID_KEYSTORE_PASSWORD='storepass',
                             ANDROID_KEY_ALIAS='upload', ANDROID_KEY_PASSWORD='keypass', ELEVENLABS_AGENT_ID='agent_x',
                             POSTHOG_KEY='phc_x', REVENUECAT_ANDROID_KEY='goog_x')
        secrets.start()
        case.addCleanup(secrets.stop)
        self.profile = repos.base / 'preview.mobileprovision'
        self.profile.write_bytes(b'profile')

    def compile(self, command, cwd, env, log):
        log.write_text('compiler says no')
        kind = 'android' if './gradlew' in command else 'preview' if '--preview' in command else 'production'
        self.compiled.append((kind, sh(cwd, 'rev-parse', 'HEAD') if kind != 'android' else sh(cwd / '../..', 'rev-parse', 'HEAD'),
                              [str(part) for part in command]))
        if kind == 'android':
            (cwd / 'app/build/outputs/bundle/release').mkdir(parents=True)
            (cwd / 'app/build/outputs/bundle/release/app-release.aab').write_text('aab')
        else:
            (Path(command[command.index('--out') + 1]) / 'Happy.ipa').write_text('ipa')
        self.during()
        return 1 if kind in self.failing else 0

    def verify(self, first, *rest):
        path = first / 'Happy.ipa' if first.is_dir() else first
        return dict(file=str(path), sha256=release.sha256(path), commit=rest[-1])

    def run(self, *argv):
        printed = io.StringIO()
        with contextlib.redirect_stdout(printed):
            args = release.arguments(list(argv))
            result = dict(ios=release.ios, android=release.android, all=release.build_all, clean=release.clean,
                          confirm=release.confirm)[args.command](args)
        self.printed = printed.getvalue()
        return result

    def outs(self, name):
        return sorted((self.area / 'out').glob(f'*/{name}'))


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.release = Release(self)
        self.repos = self.release.repos
        # Android's folder must exist in the commit for Gradle to run in it.
        folder = self.repos.clone / release.ANDROID
        folder.mkdir(parents=True, exist_ok=True)
        (folder / 'gradlew').write_text('')
        (folder / '.gitignore').write_text('build/\n')
        sh(self.repos.clone, 'add', '.')
        sh(self.repos.clone, 'commit', '-q', '-m', 'android')
        sh(self.repos.clone, 'push', '-q', 'origin', 'main')

    def build_numbers(self):
        current, = set(release.read_build_numbers(self.repos.clone).values())
        return current

    def everything(self, *more):
        return ['all', '--production', str(self.build_numbers() + 1), '--push', '--preview', '7', '--profile',
                str(self.release.profile), '--version-code', '9', *more]

    def test_main_moving_during_a_build_does_not_lose_it(self):
        commit = self.repos.head()
        self.release.during = self.repos.commit_elsewhere
        manifest, = self.release.run('android', '--version-code', '9')
        self.assertEqual(manifest['commit'], commit)
        self.assertNotEqual(sh(self.repos.origin, 'rev-parse', 'main'), commit)
        self.assertEqual(json.loads(self.release.outs('manifest.json')[0].read_text()), manifest)
        self.assertIn(json.dumps(manifest, indent=2), self.release.printed)

    def test_a_finished_build_survives_an_outage_and_clean_until_confirmed(self):
        def outage():
            self.repos.origin.rename(self.repos.base / 'gone')
        self.release.during = outage
        with self.assertRaisesRegex(SystemExit, 'finished and verified.*confirm'):
            self.release.run('android', '--version-code', '9')
        self.assertFalse(self.release.outs('manifest.json'))
        unconfirmed, = self.release.outs('unconfirmed.json')
        with patch.object(release.subprocess, 'run', wraps=subprocess.run) as run:
            run.side_effect = lambda args, **options: (
                subprocess.CompletedProcess(args, 0, '', '') if args[0] == '/usr/bin/security'
                else unittest.mock.DEFAULT)
            self.release.run('clean')
        self.assertTrue(unconfirmed.is_file())
        with self.assertRaises(SystemExit):
            self.release.run('confirm', str(unconfirmed.parent))
        (self.repos.base / 'gone').rename(self.repos.origin)
        manifest, = self.release.run('confirm', str(unconfirmed.parent))
        self.assertEqual(len(self.release.compiled), 1)
        self.assertEqual(json.loads((unconfirmed.parent / 'manifest.json').read_text()), manifest)
        with self.assertRaisesRegex(SystemExit, 'already confirmed'):
            self.release.run('confirm', str(unconfirmed.parent))

    def test_confirm_refuses_a_changed_artifact(self):
        self.release.during = lambda: self.repos.origin.rename(self.repos.base / 'gone')
        with self.assertRaises(SystemExit):
            self.release.run('android', '--version-code', '9')
        (self.repos.base / 'gone').rename(self.repos.origin)
        unconfirmed, = self.release.outs('unconfirmed.json')
        Path(json.loads(unconfirmed.read_text())['file']).write_text('other')
        with self.assertRaisesRegex(SystemExit, 'changed after it was verified'):
            self.release.run('confirm', str(unconfirmed.parent))

    def test_all_builds_one_commit_in_separate_checkouts(self):
        both = threading.Barrier(2, timeout=20)
        meet = iter([True, True])

        def overlap():
            # The first iOS build and Android are inside their compilers at the same time.
            if next(meet, False):
                both.wait()
        self.release.during = overlap
        manifests = self.release.run(*self.everything())
        head = sh(self.repos.origin, 'rev-parse', 'main')
        self.assertEqual({manifest['commit'] for manifest in manifests}, {head})
        self.assertEqual({commit for _, commit, _ in self.release.compiled}, {head})
        self.assertEqual(sorted(kind for kind, _, _ in self.release.compiled), ['android', 'preview', 'production'])
        self.assertIn('set production build', sh(self.repos.origin, 'log', '-1', '--format=%s', 'main'))

    def test_one_failure_keeps_the_other_builds(self):
        self.release.failing = ('preview',)
        with self.assertRaisesRegex(SystemExit, '(?s)1 of 3 builds failed.*iOS preview: .*compiler says no'):
            self.release.run(*self.everything())
        self.assertEqual(len(self.release.outs('manifest.json')), 2)

    def test_an_edited_or_moved_checkout_is_refused(self):
        lane = self.release.area / 'lanes/android/happy'
        self.release.during = lambda: (lane / 'stray.kt').write_text('x')
        with self.assertRaisesRegex(SystemExit, 'the checkout changed'):
            self.release.run('android', '--version-code', '9')
        self.release.during = lambda: sh(lane, 'commit', '-q', '--allow-empty', '-m', 'x')
        with self.assertRaisesRegex(SystemExit, 'the checkout moved'):
            self.release.run('android', '--version-code', '9')
        self.assertFalse(self.release.outs('*confirmed.json') + self.release.outs('manifest.json'))
        # The next build starts from the pinned commit again.
        self.release.during = lambda: None
        self.release.run('android', '--version-code', '9')

    def test_a_clean_build_uses_no_cache(self):
        with patch.object(release, 'gradle_env', wraps=release.gradle_env) as env:
            self.release.run(*self.everything('--clean-build'))
            self.assertNotEqual(env.call_args.args[5], self.release.area / 'gradle-home')
        for kind, _, command in self.release.compiled:
            self.assertFalse({'--cache', '--derived-data'} & set(command), kind)
        self.assertFalse((self.release.area / 'gradle-home').exists())
        self.release.run('android', '--version-code', '9')
        self.assertTrue((self.release.area / 'gradle-home').is_dir())

    def test_no_signing_input_is_left_behind(self):
        def leak():
            home = self.release.area / 'gradle-home/caches'
            home.mkdir(parents=True)
            (home / 'plain').write_bytes(b'x' * (1024 * 1024 - 4) + b'storepass')
            (home / 'packed').write_bytes(gzip.compress(b'a keypass b'))
            (home / 'fine').write_bytes(gzip.compress(b'nothing'))
            (home / 'not-gzip').write_bytes(b'\x1f\x8bnope')
            (home / 'odd').write_bytes(b'\x1f\x8b keypass')
        self.release.during = leak
        self.release.run('android', '--version-code', '9')
        self.assertIn('WARNING', self.release.printed)
        self.assertNotIn('storepass', self.release.printed)
        self.assertEqual({path.name for path in (self.release.area / 'gradle-home/caches').iterdir()}, {'fine', 'not-gzip'})
        self.assertFalse(list(self.release.area.rglob('upload.jks')))
        self.assertFalse((self.release.area / 'lanes/android/happy' / release.ANDROID / 'app/build').exists())

    def test_main_moving_before_the_bump_starts_over(self):
        build = self.build_numbers() + 1
        races = [self.repos.commit_elsewhere]
        with patch.object(release, 'native_version', lambda _: races and races.pop()() or '2026.12.6'):
            with quiet():
                commit, _ = release.pin(['ios'], build, True)
        self.assertEqual(commit, sh(self.repos.origin, 'rev-parse', 'main'))
        self.assertEqual(self.build_numbers(), build)
        self.assertEqual(sh(self.repos.origin, 'log', '-1', '--skip=1', '--format=%s', 'main'), 'someone else')

    def test_a_push_whose_answer_was_lost_counts(self):
        real = release.over_network

        def lossy(stage, *args, **options):
            done = real(stage, *args, **options)
            if args[1] == 'push':
                raise release.Unreachable(stage, BAD_GATEWAY)
            return done
        build = self.build_numbers() + 1
        with patch.object(release, 'over_network', lossy), quiet():
            commit, _ = release.pin(['ios'], build, True)
        self.assertEqual(commit, sh(self.repos.origin, 'rev-parse', 'main'))

    def test_lanes_work_from_a_shallow_checkout_that_moved_on(self):
        pinned = self.repos.head()
        shallow = self.repos.base / 'shallow'
        sh(self.repos.base, 'clone', '-q', '--depth', '1', self.repos.origin.as_uri(), str(shallow))
        self.repos.commit_elsewhere()
        with patch.object(release, 'ROOT', shallow), quiet():
            release.clean_main()
            release.still_on_main(pinned, 'main check')
            for _ in range(2):
                with release.lane('ios', pinned) as checkout:
                    self.assertEqual(sh(checkout, 'rev-parse', 'HEAD'), pinned)
                    (checkout / 'build').mkdir()
                    (checkout / 'build/output').touch()

    def test_fetches_in_one_checkout_do_not_collide(self):
        failures = []

        def fetch():
            try:
                release.fetch_main('main check')
            except SystemExit as error:
                failures.append(error)
        with quiet():
            threads = [threading.Thread(target=fetch) for _ in range(8)]
            for number in range(3):
                self.repos.commit_elsewhere()
            for thread in threads:
                thread.start()
            for thread in threads:
                thread.join()
        self.assertEqual(failures, [])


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

        def bundle(**attributes):
            with zipfile.ZipFile(aab, 'w') as package:
                package.writestr('base/manifest/AndroidManifest.xml', manifest(**attributes))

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


if __name__ == '__main__':
    unittest.main()
