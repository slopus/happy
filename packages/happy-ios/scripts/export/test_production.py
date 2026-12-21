"""Offline production configuration checks. Never archive, sign or upload."""
from contextlib import ExitStack, nullcontext
import json
import os
from pathlib import Path
import plistlib
import shutil
import subprocess
import unittest
from unittest.mock import patch
from zipfile import ZipFile

import archive
from export_test_support import fixture_folder
import export
import production
import verify_export


HERE = Path(__file__).resolve().parent
IOS = HERE.parents[1]
INPUTS = dict(ELEVENLABS_AGENT_ID='agent_dummy', REVENUECAT_IOS_KEY='appl_dummy', POSTHOG_KEY='phc_dummy')
FIELDS = dict(HappyCallAgentID='agent_dummy', HappyRevenueCatAppleKey='appl_dummy', HappyPostHogKey='phc_dummy')


def offline(**worker):
    """export.main with everything that needs a Mac, a remote or a build stubbed."""
    stubs = dict(rust_environment=dict(return_value={}), preflight=dict(return_value='dummy'), unmodified={},
                 build_calls_core={}, generated_project=dict(return_value=nullcontext()), launch=worker)
    stack = ExitStack()
    stack.enter_context(patch.object(export.os, 'umask'))
    stack.enter_context(patch.object(export.kept, 'packages', return_value=Path('/packages/key')))
    stack.enter_context(patch('builtins.print'))
    for name, options in stubs.items():
        stack.enter_context(patch.object(export, name, **options))
    return stack


class ProductionTests(unittest.TestCase):
    def setUp(self):
        self.root = fixture_folder(self)

    def test_wrapper_forwards_inputs_and_withholds_report_on_failure(self):
        def worker(_, inputs, **_kwargs):
            self.assertEqual({name: inputs[name] for name in INPUTS}, INPUTS)
            out = Path(inputs['HAPPY_OUTPUT'])
            (out / 'export').mkdir()
            (out / 'export/Happy.ipa').touch()

        inputs = dict.fromkeys(export.SIGNING_INPUTS, 'dummy')
        inputs.update(INPUTS)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(self.root)
        with patch.dict(os.environ, inputs, clear=True), offline(side_effect=worker), \
                patch.object(export, 'verify', side_effect=SystemExit('mismatch')) as verify, \
                self.assertRaisesRegex(SystemExit, 'mismatch'):
            export.main([])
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
                    export.main([])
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

            with patch.dict(production.VARIANTS['production'], google='dummy'), \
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
configs: {Debug: debug, Preview: release, Release: release}
configFiles: {Debug: Config/Call.xcconfig, Preview: Config/Call.xcconfig, Release: Config/Call.xcconfig}
targets:
  Happy:
    type: application
    platform: iOS
''')
        env = dict(PATH='/usr/bin:/bin', HOME=str(self.root), USER='dummy',
                   **dict.fromkeys(('TMPDIR', 'TMP', 'TEMP'), str(self.root)))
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


class PreviewTests(unittest.TestCase):
    def setUp(self):
        self.root = fixture_folder(self)

    def test_preview_needs_its_build_number_and_profile(self):
        for argv in (['--preview'], ['--preview', '--build', '2'], ['--preview', '--profile', 'p'], ['--build', '2'],
                     ['--profile', 'p'], ['--preview', '--build', 'two', '--profile', 'p']):
            with self.subTest(argv=argv), patch('sys.stderr'), self.assertRaises(SystemExit):
                export.arguments(argv)
        args = export.arguments(['--preview', '--build', '2', '--profile', 'p'])
        self.assertEqual((args.preview, args.build, str(args.profile)), (True, '2', 'p'))
        self.assertFalse(export.arguments([]).preview)

    def test_compile_only_and_cache_options(self):
        cached = ['--cache', 'c', '--derived-data', 'd']
        for argv in (['--compile-only'], ['--cache', 'c'], ['--derived-data', 'd'], ['--', 'SWIFT_VERSION=4'],
                     ['--compile-only', *cached, '--build', '2']):
            with self.subTest(argv=argv), patch('sys.stderr'), self.assertRaises(SystemExit):
                export.arguments(argv)
        self.assertEqual(export.arguments(['--compile-only', *cached, '--', '-flag', 'A=1']).xcodebuild, ['-flag', 'A=1'])

    def test_cache_settings_reach_the_archive_only_when_asked_for(self):
        for cached in (False, True):
            seen = {}

            def worker(_, inputs, **_kwargs):
                seen.update(inputs, arguments=json.loads(inputs['HAPPY_XCODEBUILD_ARGUMENTS']))
                out = Path(inputs['HAPPY_OUTPUT'])
                (out / 'export').mkdir()
                (out / 'export/Happy.ipa').touch()
            inputs = dict(dict.fromkeys(export.SIGNING_INPUTS, 'dummy'), **INPUTS)
            out, derived = self.root / f'out-{cached}', self.root / 'lane/DerivedData'
            argv = ['--commit', 'dummy', '--out', str(out)]
            argv += ['--cache', str(self.root / 'cache'), '--derived-data', str(derived)] if cached else []
            with self.subTest(cached=cached), patch.dict(os.environ, inputs, clear=True), \
                    offline(side_effect=worker), patch.object(export.kept, 'calls_core') as calls_core, \
                    patch.object(export, 'verify', return_value={}):
                export.main(argv)
                self.assertEqual(calls_core.called, cached)
                self.assertEqual(any(item.startswith('COMPILATION_CACHE_CAS_PATH=') for item in seen['arguments']), cached)
                self.assertEqual(seen['HAPPY_DERIVED_DATA'], str(derived if cached else out / 'DerivedData'))
                self.assertFalse(derived.exists())
                self.assertEqual(json.loads((out / 'verified.json').read_text())['reused'] == 'nothing', not cached)

    def test_variants_archive_alike_but_for_the_profile_and_build_number(self):
        with patch.dict(os.environ, INPUTS, clear=True), patch.object(subprocess, 'run') as run:
            archive.build(self.root, 'cert', 'uuid', production.take_mobile_inputs(), 'preview', '2')
        build = run.call_args_list[0].args[0]
        preview = build
        self.assertIn('CURRENT_PROJECT_VERSION=2', build)
        options = plistlib.loads((self.root / 'ExportOptions.plist').read_bytes())
        self.assertEqual(options['provisioningProfiles'], {'com.slopus.happy.preview': 'uuid'})
        with patch.dict(os.environ, INPUTS, clear=True), patch.object(subprocess, 'run') as run:
            archive.build(self.root, 'cert', 'uuid', production.take_mobile_inputs())
        build = run.call_args_list[0].args[0]
        self.assertEqual(build[build.index('-scheme') + 1], 'Happy')
        self.assertEqual(build[build.index('-configuration') + 1], 'Release')
        self.assertEqual([arg for arg in preview if arg != 'CURRENT_PROJECT_VERSION=2'], build)

    def test_overlay_gives_release_every_preview_app_setting(self):
        signing, project = (HERE / 'signing.yml').read_text(), (IOS / 'project.yml').read_text()
        self.assertEqual(production.project_overlay('production', signing, project), signing)
        overlay = production.project_overlay('preview', signing, project)
        block = overlay.split('        Release:\n')[1]
        expected = production.app_settings(project, 'Preview')
        self.assertEqual(expected['PRODUCT_BUNDLE_IDENTIFIER'], 'com.slopus.happy.preview')
        for key, value in expected.items():
            self.assertIn(f'          {key}: {value}\n', block)
        self.assertIn('PROVISIONING_PROFILE_SPECIFIER: $(HAPPY_DISTRIBUTION_PROFILE)', block)
        # Whatever production sets and a preview does not would leak into the preview.
        ours = project.replace('PRODUCT_BUNDLE_IDENTIFIER: com.ex3ndr.happy\n',
                               'PRODUCT_BUNDLE_IDENTIFIER: com.ex3ndr.happy\n          PRODUCTION_ONLY: "YES"\n')
        self.assertNotEqual(ours, project)
        with self.assertRaisesRegex(SystemExit, 'PRODUCTION_ONLY for Release only'):
            production.project_overlay('preview', signing, ours)

    def test_wrapper_sends_the_preview_its_profile_and_build(self):
        profile = self.root / 'preview.mobileprovision'
        profile.write_bytes(b'profile')

        def worker(_, inputs, **_kwargs):
            self.assertEqual(inputs['HAPPY_VARIANT'], 'preview')
            self.assertEqual(inputs['HAPPY_BUILD_NUMBER'], '2')
            self.assertEqual(inputs['HAPPY_VARIANT_PROFILE_BASE64'], 'cHJvZmlsZQ==')
            out = Path(inputs['HAPPY_OUTPUT'])
            (out / 'export').mkdir()
            (out / 'export/Happy.ipa').touch()

        inputs = dict.fromkeys(export.SIGNING_INPUTS, 'dummy')
        inputs.update(INPUTS)
        self.addCleanup(os.chdir, Path.cwd())
        os.chdir(self.root)
        with patch.dict(os.environ, inputs, clear=True), offline(side_effect=worker), \
                patch.object(export, 'verify', side_effect=SystemExit('stop')) as verify, \
                self.assertRaisesRegex(SystemExit, 'stop'):
            export.main(['--preview', '--build', '2', '--profile', str(profile)])
        self.assertEqual(verify.call_args.args[2], 'com.slopus.happy.preview')
        self.assertEqual(verify.call_args.kwargs['build_number'], '2')

    def test_preview_ipa_must_be_the_preview_with_that_build(self):
        xcarchive = self.root / 'Happy.xcarchive'
        original = xcarchive / 'Products/Applications/Happy.app'
        original.mkdir(parents=True)
        ipa = self.root / 'Happy.ipa'
        good = dict(FIELDS, CFBundleIdentifier='com.slopus.happy.preview', CFBundleShortVersionString='1',
                    CFBundleVersion='2', HappyAppVariant='preview', GIDClientID='dummy.apps.googleusercontent.com',
                    CFBundleURLTypes=[dict(CFBundleURLSchemes=['com.googleusercontent.apps.dummy'])])

        def check(plist, build_number='2'):
            (original / 'Info.plist').write_bytes(plistlib.dumps(plist))
            with ZipFile(ipa, 'w') as package:
                package.writestr('Payload/Happy.app/Info.plist', plistlib.dumps(plist))
                package.writestr('Symbols/dummy.symbols', b'x')

            def extract(args, **_):
                with ZipFile(ipa) as package:
                    package.extractall(args[-1])

            with patch.dict(production.VARIANTS['preview'], google='dummy'), \
                    patch.object(subprocess, 'run', side_effect=extract), \
                    patch.object(verify_export, 'verify_app', return_value={'dummy'}):
                return verify_export.verify(xcarchive, ipa, 'com.slopus.happy.preview', production.TEAM,
                                            mobile=INPUTS, build_number=build_number)

        self.assertEqual(check(good)['build_number'], '2')
        with self.assertRaisesRegex(SystemExit, 'Expected build 3'):
            check(good, '3')
        with self.assertRaisesRegex(SystemExit, 'HappyAppVariant'):
            check(dict(good, HappyAppVariant='production'))
        with self.assertRaisesRegex(SystemExit, 'HappyCallAgentID'):
            check(dict(good, HappyCallAgentID=''))
