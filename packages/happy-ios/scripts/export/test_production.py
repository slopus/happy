"""Offline production configuration checks. Never archive, sign or upload."""
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import archive
import export
import production
import verify_export


HERE = Path(__file__).resolve().parent
IOS = HERE.parents[1]
INPUTS = dict(ELEVENLABS_AGENT_ID='agent_dummy', REVENUECAT_IOS_KEY='appl_dummy', POSTHOG_KEY='phc_dummy')
FIELDS = dict(HappyCallAgentID='agent_dummy', HappyRevenueCatAppleKey='appl_dummy', HappyPostHogKey='phc_dummy')


class ProductionTests(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)

    def test_wrapper_forwards_inputs_and_withholds_report_on_failure(self):
        def worker(_, inputs):
            self.assertEqual({name: inputs[name] for name in INPUTS}, INPUTS)
            out = Path(inputs['HAPPY_OUTPUT'])
            (out / 'export').mkdir()
            (out / 'export/Happy.ipa').touch()

        inputs = dict.fromkeys(export.SIGNING_INPUTS, 'dummy')
        inputs.update(INPUTS)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(self.root)
        with patch.dict(os.environ, inputs, clear=True), patch.object(export.os, 'umask'), \
                patch.object(export, 'IOS', self.root), patch.object(export, 'preflight', return_value='dummy'), \
                patch.object(subprocess, 'run'), patch.object(export, 'launch', side_effect=worker), \
                patch.object(export, 'verify', side_effect=SystemExit('mismatch')) as verify, \
                patch('builtins.print'), self.assertRaisesRegex(SystemExit, 'mismatch'):
            export.main()
        self.assertEqual(verify.call_args.kwargs['mobile'], INPUTS)
        self.assertFalse(list(self.root.rglob('verified.json')))

    def test_reject_bad_inputs_before_launch(self):
        for name in INPUTS:
            for value in (None, '', ' ', '$(UNSET)', 'other_dummy'):
                inputs = INPUTS.copy()
                if value is None:
                    inputs.pop(name)
                else:
                    inputs[name] = value
                with self.subTest(name=name, value=value), patch.dict(os.environ, inputs, clear=True), \
                        patch.object(export.os, 'umask'), patch.object(export, 'preflight') as preflight, \
                        self.assertRaisesRegex(SystemExit, name):
                    export.main()
                preflight.assert_not_called()

    def test_production_archive_and_ipa_must_match_the_inputs(self):
        xcarchive = self.root / 'Happy.xcarchive'
        original = xcarchive / 'Products/Applications/Happy.app'
        original.mkdir(parents=True)
        ipa = self.root / 'Happy.ipa'
        good = dict(FIELDS, CFBundleIdentifier=production.BUNDLE, CFBundleShortVersionString='1',
                    CFBundleVersion='2', HappyAppVariant='production', GIDClientID='dummy.apps.googleusercontent.com',
                    CFBundleURLTypes=[dict(CFBundleURLSchemes=['com.googleusercontent.apps.dummy'])])

        def check(source, target):
            (original / 'Info.plist').write_bytes(plistlib.dumps(source))
            with ZipFile(ipa, 'w') as package:
                package.writestr('Payload/Happy.app/Info.plist', plistlib.dumps(target, fmt=plistlib.FMT_BINARY))
                package.writestr('Symbols/dummy.symbols', b'x')

            def extract(args, **_):
                with ZipFile(ipa) as package:
                    package.extractall(args[-1])

            with patch.object(verify_export, 'GOOGLE_CLIENT', 'dummy'), \
                    patch.object(subprocess, 'run', side_effect=extract), \
                    patch.object(verify_export, 'verify_app', return_value={'dummy'}):
                return verify_export.verify(xcarchive, ipa, production.BUNDLE, production.TEAM, mobile=INPUTS)

        report = check(good, good)
        for value in INPUTS.values():
            self.assertNotIn(value, json.dumps(report))
        for key in FIELDS:
            for value in (None, '', '  ', '$(UNSET)', FIELDS[key] + '_other'):
                bad = good.copy()
                if value is None:
                    bad.pop(key)
                else:
                    bad[key] = value
                for source, target in ((bad, good), (good, bad), (bad, bad)):
                    with self.subTest(key=key, value=value), self.assertRaisesRegex(SystemExit, key) as failure:
                        check(source, target)
                    self.assertNotIn(FIELDS[key], str(failure.exception))
        for change in (dict(HappyAppVariant='preview'), dict(GIDClientID='other'), dict(CFBundleURLTypes=[])):
            with self.assertRaises(SystemExit):
                check(good, dict(good, **change))

    @unittest.skipUnless(shutil.which('xcodegen') and shutil.which('xcodebuild'), 'requires XcodeGen and Xcode')
    def test_release_settings_ignore_local_overrides(self):
        # Use the real signing overlay on a package-free dummy target. Only ask
        # Xcode for settings, with the environment the worker passes to archive.
        folder = self.root / 'scripts/export'
        folder.mkdir(parents=True)
        shutil.copy(HERE / 'Production.xcconfig', folder)
        shutil.copy(HERE / 'signing.yml', self.root)
        config = self.root / 'Config'
        config.mkdir()
        shutil.copy(IOS / 'Config/Call.xcconfig', config)
        (config / 'Call.local.xcconfig').write_text('HAPPY_REVENUE_CAT_APPLE_KEY = appl_other\n'
                                                  'HAPPY_POSTHOG_API_KEY = phc_other\n'
                                                  'HAPPY_CALL_AGENT_V3_ID = agent_other\nLOCAL_ONLY = YES\n')
        (self.root / 'project.yml').write_text('''name: Dummy
configs: {Debug: debug, Release: release}
configFiles: {Debug: Config/Call.xcconfig, Release: Config/Call.xcconfig}
targets:
  Happy:
    type: application
    platform: iOS
''')
        env = dict(PATH='/usr/bin:/bin', HOME=str(self.root), USER='dummy')
        subprocess.run([shutil.which('xcodegen'), 'generate', '--spec', 'signing.yml'], cwd=self.root,
                       env=env, check=True, stdout=subprocess.DEVNULL)
        with patch.dict(os.environ, dict(env, **INPUTS), clear=True), patch.object(subprocess, 'run') as run:
            archive.build(self.root, 'dummy', 'dummy', production.take_mobile_inputs())
        build, export_call = run.call_args_list
        for value in INPUTS.values():
            self.assertNotIn(value, str(build.args))
            self.assertNotIn(value, str(export_call))
        result = subprocess.run(['xcodebuild', '-project', 'Dummy.xcodeproj', '-target', 'Happy',
                                 '-configuration', 'Release', '-showBuildSettings', '-json', 'CODE_SIGNING_ALLOWED=NO'],
                                cwd=self.root, env=build.kwargs['env'], check=True, capture_output=True)
        settings = json.loads(result.stdout)[0]['buildSettings']
        self.assertNotIn('LOCAL_ONLY', settings)
        template = plistlib.loads((IOS / 'App/Info-Production.plist').read_bytes())
        for field, value in FIELDS.items():
            self.assertEqual(settings[template[field][2:-1]], value)
