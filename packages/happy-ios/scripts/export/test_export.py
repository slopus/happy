from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import archive
import ios_keychain
import verify_export


class ExportTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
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
                patch.object(ios_keychain, 'security') as security, \
                patch.object(ios_keychain, 'identities', side_effect=[['cert'], []]), \
                patch.object(ios_keychain.subprocess, 'run') as run:
            def fake(command):
                if command.startswith('create-keychain '):
                    Path(command.split()[-1]).touch()
            security.side_effect = fake
            with self.assertRaisesRegex(RuntimeError, 'default lookup'):
                with ios_keychain.signing_identity(b'p12', 'dummy', b'g3'):
                    self.fail('Would sign with missing default identity')
            self.assertEqual(run.call_args.args[0][1], 'delete-keychain')

    def test_temporary_keychain_does_not_auto_lock_during_archive(self):
        # The default 300 s lock-on-sleep timeout expires mid-archive and the
        # final framework codesign fails with errSecInternalComponent.
        with patch.object(ios_keychain, 'G3_SHA256', ios_keychain.hashlib.sha256(b'g3').hexdigest()), \
                patch.object(ios_keychain, 'state', return_value=(b'system', b'')), \
                patch.object(ios_keychain, 'security') as security, \
                patch.object(ios_keychain, 'identities', return_value=['cert']), \
                patch.object(ios_keychain.subprocess, 'run'):
            def fake(command):
                if command.startswith('create-keychain '):
                    Path(command.split()[-1]).touch()
            security.side_effect = fake
            with ios_keychain.signing_identity(b'p12', 'dummy', b'g3'):
                pass
            commands = [call.args[0] for call in security.call_args_list]
            unlock = next(i for i, c in enumerate(commands) if c.startswith('unlock-keychain '))
            keychain = commands[unlock].split()[-1]
            self.assertEqual(commands[unlock + 1], f'set-keychain-settings {keychain}')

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
