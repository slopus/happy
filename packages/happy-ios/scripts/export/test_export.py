import os
from pathlib import Path
import shutil
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import archive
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
                self.assertRaisesRegex(SystemExit, 'need Rust: brew install rustup'):
            export.rust_environment()
        with patch.object(export.shutil, 'which', return_value='/bin/cargo'), \
                patch.object(export.subprocess, 'check_output', return_value=self.sysroot('aarch64-apple-ios')), \
                self.assertRaisesRegex(SystemExit, 'rustup target add aarch64-apple-ios-sim$'):
            export.rust_environment()
        with patch.object(export, 'rust_environment', side_effect=SystemExit('needs Rust')), \
                patch.object(export.subprocess, 'check_output') as git, self.assertRaises(SystemExit):
            export.preflight()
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

    def preflight(self, status_after_build, missing=None):
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(self.root)
        (self.root / '.git').mkdir(exist_ok=True)
        for _, framework in export.CORES:
            shutil.rmtree(self.root / framework, ignore_errors=True)
        built = []
        statuses = ['', status_after_build]

        def git(args, **_):
            return dict(fetch='', branch='main', status=statuses.pop(0) if args[1] == 'status' else '',
                        **{'rev-parse': 'abc'}).get(args[1], '')

        def run(args, **kwargs):
            if args[0].endswith('build-ios.sh'):
                self.assertEqual(kwargs['env'], dict(RUST='1'))
                script, framework = next(core for core in export.CORES if args[0].endswith(str(core[0])))
                built.append(str(script))
                if framework.name != missing:
                    (self.root / framework).mkdir(parents=True)

        with patch.object(export, 'rust_environment', return_value=dict(RUST='1')), \
                patch.object(export.subprocess, 'check_output', side_effect=git), \
                patch.object(export.subprocess, 'run', side_effect=run):
            commit = export.preflight()
        self.assertEqual(built, ['packages/happy-calls-core/build-ios.sh',
                                 'packages/happy-widget-core/clients/widget-core/build-ios.sh'])
        return commit

    def test_preflight_builds_both_cores_and_keeps_the_tree_clean(self):
        self.assertEqual(self.preflight(''), 'abc')
        with self.assertRaisesRegex(SystemExit, 'differ from the committed ones'):
            self.preflight(' M packages/happy-calls-core/swift/Sources/HappyCallsCore/happy_calls_core.swift')
        for name in ('HappyCallsCoreFFI.xcframework', 'HappyWidgetCoreFFI.xcframework'):
            with self.assertRaisesRegex(SystemExit, f'left no {name}'):
                self.preflight('', missing=name)
