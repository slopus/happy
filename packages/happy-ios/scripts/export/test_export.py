import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import archive
import cache
from export_test_support import fixture_folder
import export
import ios_keychain
import verify_export


class ExportTests(unittest.TestCase):
    def setUp(self):
        self.root = fixture_folder(self)
        self.uuid = '00000000-0000-0000-0000-000000000001'

    def test_export_is_local_with_symbols_and_explicit_version(self):
        opts = archive.export_options('cert', self.uuid)
        self.assertEqual(opts['destination'], 'export')
        self.assertEqual(opts['signingStyle'], 'manual')
        self.assertEqual(opts['provisioningProfiles'], {'com.ex3ndr.happy': self.uuid})
        self.assertTrue(opts['uploadSymbols'])
        self.assertFalse(opts['manageAppVersionAndBuildNumber'])

    def test_profile_removed_on_error_and_preexisting_profiles_preserved(self):
        profile = self.root / f'{self.uuid}.mobileprovision'
        with self.assertRaisesRegex(RuntimeError, 'interrupted'):
            with archive.install(self.root, b'input', self.uuid):
                self.assertEqual(profile.read_bytes(), b'input')
                raise RuntimeError('interrupted')
        self.assertFalse(profile.exists())
        profile.write_bytes(b'input')
        with archive.install(self.root, b'input', self.uuid):
            pass
        with self.assertRaisesRegex(RuntimeError, 'Conflicting'):
            with archive.install(self.root, b'different', self.uuid):
                self.fail('Replaced another profile')
        self.assertEqual(profile.read_bytes(), b'input')

    def test_default_identity_lookup_required_and_cleanup_on_failure(self):
        with patch.object(ios_keychain, 'G3_SHA256', ios_keychain.hashlib.sha256(b'g3').hexdigest()), \
                patch.object(ios_keychain, 'state', return_value=(b'system', b'')), \
                patch.object(ios_keychain, 'tempfile') as files, \
                patch.object(ios_keychain, 'security') as security, \
                patch.object(ios_keychain, 'identities', side_effect=[['cert'], []]), \
                patch.object(ios_keychain.subprocess, 'run') as run:
            files.TemporaryDirectory.side_effect = lambda **_: tempfile.TemporaryDirectory(dir=self.root)

            def fake(command):
                if command.startswith('create-keychain '):
                    Path(command.split()[-1]).touch()
            security.side_effect = fake
            with self.assertRaisesRegex(RuntimeError, 'default lookup'):
                with ios_keychain.signing_identity(b'p12', 'dummy', b'g3'):
                    self.fail('Would sign with missing default identity')
            # It never locks itself mid-archive.
            commands = [call.args[0].split()[0] for call in security.call_args_list]
            self.assertIn('set-keychain-settings', commands)
            self.assertLess(commands.index('unlock-keychain'), commands.index('set-keychain-settings'))
            self.assertEqual(run.call_args.args[0][1], 'delete-keychain')

    def test_export_requires_nonempty_matching_symbols(self):
        xcarchive = self.root / 'Happy.xcarchive'
        (xcarchive / 'Products/Applications/Happy.app').mkdir(parents=True)
        ipa = self.root / 'Happy.ipa'
        def extract(args, **_):
            (Path(args[-1]) / 'Payload/Happy.app').mkdir(parents=True)
        info = dict(CFBundleIdentifier='org.example.symbols', CFBundleShortVersionString='1', CFBundleVersion='2')
        with patch.object(verify_export.subprocess, 'run', side_effect=extract), \
                patch.object(verify_export, 'info', return_value=info), \
                patch.object(verify_export, 'verify_app', return_value={self.uuid}):
            for name, payload in [('wrong', b'x'), (self.uuid, b''), (self.uuid, b'x')]:
                with ZipFile(ipa, 'w') as z:
                    z.writestr(f'Symbols/{name}.symbols', payload)
                if name == self.uuid and payload:
                    self.assertEqual(verify_export.verify(xcarchive, ipa, 'org.example.symbols', archive.TEAM)['symbol_files'], 1)
                else:
                    with self.assertRaisesRegex(SystemExit, 'Missing exported symbols'):
                        verify_export.verify(xcarchive, ipa, 'org.example.symbols', archive.TEAM)


class CallsCoreTests(unittest.TestCase):
    def setUp(self):
        self.root = fixture_folder(self)

    def sysroot(self, *targets):
        for target in targets:
            (self.root / 'sysroot/lib/rustlib' / target).mkdir(parents=True)
        return str(self.root / 'sysroot') + '\n'

    def test_missing_rust_or_targets_fail_before_anything_runs(self):
        with patch.object(export.shutil, 'which', return_value=None), \
                self.assertRaisesRegex(SystemExit, 'needs Rust: brew install rustup'):
            export.rust_environment()
        with patch.object(export.shutil, 'which', return_value='/bin/cargo'), \
                patch.object(export.subprocess, 'check_output', return_value=self.sysroot('aarch64-apple-ios')), \
                self.assertRaisesRegex(SystemExit, 'rustup target add aarch64-apple-ios-sim$'):
            export.rust_environment()
        with patch.object(export, 'rust_environment', side_effect=SystemExit('needs Rust')), \
                patch.object(export.subprocess, 'check_output') as git, self.assertRaises(SystemExit):
            export.main(['--compile-only', '--cache', 'c', '--derived-data', 'd'])
        git.assert_not_called()

    def test_rust_environment_finds_homebrew_rustup_and_resolves_cargo_home(self):
        (self.root / 'private').mkdir()
        (self.root / 'link').symlink_to(self.root / 'private')
        with patch.dict(os.environ, dict(PATH='/usr/bin', CARGO_HOME=str(self.root / 'link'))), \
                patch.object(export.shutil, 'which', return_value='/bin/cargo'), \
                patch.object(export.subprocess, 'check_output',
                             return_value=self.sysroot(*export.RUST_TARGETS)) as rustc:
            env = export.rust_environment()
        self.assertEqual(env['CARGO_HOME'], str((self.root / 'private').resolve()))
        self.assertIn('/opt/homebrew/opt/rustup/bin', env['PATH'].split(os.pathsep))
        self.assertEqual(rustc.call_args.kwargs['env'], env)

    def build(self, status, builds=True):
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(self.root)

        def run(args, **kwargs):
            self.assertTrue(args[0].endswith('packages/happy-calls-core/build-ios.sh'))
            self.assertEqual(kwargs['env'], dict(RUST='1'))
            if builds:
                cache.FRAMEWORK.mkdir(parents=True, exist_ok=True)

        with patch.object(export, 'git', return_value=status), patch.object(export.subprocess, 'run', side_effect=run):
            export.build_calls_core(dict(RUST='1'))

    def test_calls_core_must_exist_and_leave_the_tree_clean(self):
        with self.assertRaisesRegex(SystemExit, 'left no HappyCallsCoreFFI.xcframework'):
            self.build('', builds=False)
        self.build('')
        with self.assertRaisesRegex(SystemExit, 'differ from the committed ones'):
            self.build(' M packages/happy-calls-core/swift/Sources/HappyCallsCore/happy_calls_core.swift')


def sh(root, *args):
    identity = {f'GIT_{who}_{what}': 'test@example.com' for who in ('AUTHOR', 'COMMITTER') for what in ('NAME', 'EMAIL')}
    env = dict(os.environ, **identity, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM='1')
    return subprocess.check_output(['git', *args], cwd=root, text=True, stderr=subprocess.STDOUT, env=env).strip()


class PinnedCommitTests(unittest.TestCase):
    def setUp(self):
        self.root = fixture_folder(self) / 'happy'
        self.root.mkdir()
        sh(self.root, 'init', '-q', '-b', 'main')
        (self.root / 'file').write_text('1')
        sh(self.root, 'add', '.')
        sh(self.root, 'commit', '-q', '-m', 'start')
        self.commit = sh(self.root, 'rev-parse', 'HEAD')
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(self.root)

    def test_a_pinned_commit_needs_no_remote_and_nothing_else_will_do(self):
        self.assertEqual(export.preflight(self.commit), self.commit)
        with self.assertRaisesRegex(SystemExit, 'pinned commit'):
            export.preflight('0' * 40)
        (self.root / 'file').write_text('2')
        with self.assertRaisesRegex(SystemExit, 'pinned commit'):
            export.preflight(self.commit)

    def test_a_checkout_changed_during_the_build_is_refused(self):
        export.unmodified(self.commit)
        (self.root / 'new').write_text('x')
        with self.assertRaisesRegex(SystemExit, 'no longer exactly'):
            export.unmodified(self.commit)
        sh(self.root, 'add', '.')
        sh(self.root, 'commit', '-q', '-m', 'moved')
        with self.assertRaisesRegex(SystemExit, 'no longer exactly'):
            export.unmodified(self.commit)


class CacheTests(unittest.TestCase):
    def setUp(self):
        self.root = fixture_folder(self)
        self.cache = self.root / 'cache'
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(self.root)
        self.built = 0
        silent = patch('builtins.print')
        silent.start()
        self.addCleanup(silent.stop)

    def calls_core(self, key='tree-tools', error=None):
        def build(env):
            self.assertEqual(env['CARGO_TARGET_DIR'], str(self.cache / 'cargo'))
            self.built += 1
            if error:
                raise error
            cache.FRAMEWORK.mkdir(parents=True)
            (cache.FRAMEWORK / 'lib.a').write_text(key)
        with patch.object(cache, 'calls_core_key', return_value=key):
            cache.calls_core(self.cache, {}, build)
        return (cache.FRAMEWORK / 'lib.a').read_text()

    def test_calls_core_is_built_once_per_key(self):
        self.assertEqual([self.calls_core('a'), self.calls_core('a'), self.calls_core('b'), self.calls_core('a')],
                         ['a', 'a', 'b', 'a'])
        self.assertEqual(self.built, 2)

    def test_a_changed_or_unfinished_calls_core_is_built_again(self):
        self.calls_core()
        kept = self.cache / 'calls-core/tree-tools' / cache.FRAMEWORK.name / 'lib.a'
        kept.write_text('tampered')
        self.assertEqual(self.calls_core(), 'tree-tools')
        self.assertEqual(self.built, 2)
        (self.cache / 'calls-core/tree-tools/digest').unlink()
        self.calls_core()
        self.assertEqual(self.built, 3)

    def test_a_failed_build_is_not_kept_and_leaves_no_older_core_in_place(self):
        self.calls_core('a')
        with self.assertRaises(SystemExit):
            self.calls_core('b', SystemExit('bindings differ'))
        self.assertFalse(cache.FRAMEWORK.exists())
        self.assertFalse((self.cache / 'calls-core/b').exists())

    def test_only_recent_entries_stay(self):
        for age, key in enumerate(('a', 'b', 'c')):
            self.calls_core(key)
            os.utime(self.cache / 'calls-core' / key / 'digest', (age, age))
        self.assertEqual({path.name for path in (self.cache / 'calls-core').iterdir()}, {'b', 'c'})

    def test_digest_sees_content_names_modes_and_links_but_not_git_state(self):
        folder = self.root / 'folder'
        (folder / 'sub/.git').mkdir(parents=True)
        (folder / 'sub/file').write_text('1')
        seen = {cache.digest(folder)}
        (folder / 'sub/.git/index').write_text('changes on every status')
        self.assertIn(cache.digest(folder), seen)
        for change in (lambda: (folder / 'sub/file').write_text('2'), lambda: (folder / 'sub/file').chmod(0o755),
                       lambda: (folder / 'sub/file').rename(folder / 'sub/other'),
                       lambda: (folder / 'link').symlink_to('sub'), lambda: (folder / 'new').write_text('')):
            change()
            seen.add(cache.digest(folder))
        self.assertEqual(len(seen), 6)

    def test_packages_are_resolved_once_and_again_when_changed(self):
        cache.IOS.mkdir(parents=True)
        (cache.IOS / 'Package.resolved').write_text('{}')

        def resolve(args, **_):
            self.built += 1
            source = Path(args[args.index('-clonedSourcePackagesDirPath') + 1])
            for part in ('checkouts', 'artifacts'):
                (source / part).mkdir(parents=True)
                (source / part / 'file').write_text('x')
        with patch.object(cache.subprocess, 'run', side_effect=resolve):
            first = cache.packages(self.cache, self.root / 'log')
            self.assertEqual(cache.packages(self.cache, self.root / 'log'), first)
            self.assertEqual(self.built, 1)
            (first / 'src/checkouts/file').write_text('edited')
            self.assertEqual(cache.packages(self.cache, self.root / 'log'), first)
            self.assertEqual(self.built, 2)
            (cache.IOS / 'Package.resolved').write_text('{"new": 1}')
            self.assertNotEqual(cache.packages(self.cache, self.root / 'log'), first)
        pinned = cache.IOS / 'Happy.xcodeproj/project.xcworkspace/xcshareddata/swiftpm/Package.resolved'
        self.assertEqual(pinned.read_text(), '{"new": 1}')

    def test_derived_data_starts_empty_and_is_gone_even_after_a_failure(self):
        derived = self.root / 'lane/DerivedData'
        derived.mkdir(parents=True)
        (derived / 'stale').touch()
        with self.assertRaisesRegex(RuntimeError, 'archive'), cache.empty_folder(derived) as path:
            self.assertEqual(list(path.iterdir()), [])
            (path / 'embedded.mobileprovision').touch()
            raise RuntimeError('archive')
        self.assertEqual(list(derived.parent.iterdir()), [])

    def test_no_compiler_setting_beyond_the_cache_itself(self):
        self.assertTrue(all(item.startswith('COMPILATION_CACHE_') for item in cache.compiler_settings(self.cache)))


if __name__ == '__main__':
    unittest.main()
