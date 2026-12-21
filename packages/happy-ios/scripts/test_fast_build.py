"""Exercise the iOS build scripts with fixture tools and empty, isolated caches."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


SCRIPTS = Path(__file__).resolve().parent
CALLS = SCRIPTS.parents[1] / 'happy-calls-core'
NODE = shutil.which('node')


class BuildFixture(unittest.TestCase):
    def setUp(self):
        scratch = SCRIPTS.parent / '.context'
        scratch.mkdir(exist_ok=True)
        directory = tempfile.TemporaryDirectory(dir=scratch)
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.bin = self.root / '.cargo/bin'
        self.bin.mkdir(parents=True)
        self.env = dict(os.environ, HOME=str(self.root), PATH=f'{self.bin}:/usr/bin:/bin',
                        TMPDIR=str(self.root), TMP=str(self.root), TEMP=str(self.root),
                        HAPPY_IOS_WARM=str(self.root / 'warm'))
        self.env.pop('HAPPY_IOS_DERIVED', None)

    def tool(self, name, body):
        path = self.bin / name
        path.write_text('#!/bin/bash\nset -eu\n' + body)
        path.chmod(0o700)


@unittest.skipUnless(NODE, 'catalog generation requires Node')
class CatalogBuildTests(BuildFixture):
    def test_one_translation_only_touches_its_generated_swift_file(self):
        ios = self.root / 'happy-ios'
        shared = self.root / 'happy-i18n'
        catalogs = SCRIPTS.parents[1] / shared.name
        shutil.copytree(catalogs / 'translations', shared / 'translations')
        shutil.copy(catalogs / 'catalogs.mjs', shared)
        shutil.copytree(SCRIPTS.parent / 'Localization', ios / 'Localization')
        script = ios / 'scripts/generate-translations.mjs'
        script.parent.mkdir()
        shutil.copy(SCRIPTS / script.name, script)
        (ios / 'Sources/HappyGuestUI').mkdir(parents=True)
        (ios / 'Tests/HappyCoreTests/Fixtures').mkdir(parents=True)

        def generate():
            subprocess.run([NODE, script], env=self.env, check=True, stdout=subprocess.PIPE)

        def timestamps():
            outputs = list((ios / 'Sources').rglob('*.swift')) + list((ios / 'Tests').rglob('*.json'))
            return {p: p.stat().st_mtime_ns for p in outputs}

        generate()
        # Backdate the outputs so this also detects identical rewrites on a coarse clock.
        for path in timestamps():
            os.utime(path, (1000, 1000))
        before = timestamps()
        generate()
        self.assertEqual(timestamps(), before)

        source = ios / 'Localization/ru.json'
        words = json.loads(source.read_text(encoding='utf-8'))
        key = next(k for k, v in words.items()
                   if isinstance(v, str) and '${' not in v and not k.startswith('native.guest.'))
        words[key] += ' CATALOG_EDIT_MARKER'
        source.write_text(json.dumps(words), encoding='utf-8')
        check = subprocess.run([NODE, script, '--check'], env=self.env, capture_output=True, text=True)
        self.assertNotEqual(check.returncode, 0)
        self.assertEqual(timestamps(), before)

        generate()
        after = timestamps()
        self.assertEqual(after.keys(), before.keys())
        changed = [p for p in after if after[p] != before[p]]
        self.assertEqual(len(changed), 1, changed)
        self.assertEqual(changed[0].suffix, '.swift')
        self.assertIn(changed[0].name, check.stderr)
        self.assertIn('CATALOG_EDIT_MARKER', changed[0].read_text(encoding='utf-8'))


@unittest.skipUnless(Path('/usr/bin/lockf').exists(), 'fast-build.sh uses the Mac lockf command')
class FastBuildTests(BuildFixture):
    def setUp(self):
        super().setUp()
        self.repo = self.root / 'test checkout'
        ios = self.repo / 'packages/happy-ios'
        ios.mkdir(parents=True)
        (ios / 'Package.resolved').write_text('{}')
        (ios / 'project.yml').touch()
        self.core = self.repo / 'packages/happy-calls-core'
        self.core.mkdir()
        # Keep this untracked so builds never look up a shared calls cache.
        self.tool('build-ios.sh', 'mkdir -p "$(dirname "$0")/dist/HappyCallsCoreFFI.xcframework"')
        shutil.copy(self.bin / 'build-ios.sh', self.core)
        subprocess.run(['git', 'init', '-q', self.repo], env=self.env, check=True)
        self.tool('xcodegen', 'test "$1" = generate')
        self.tool('xcodebuild', '''
            [[ $1 == -resolvePackageDependencies ]] && exit 0
            [[ "$TMPDIR" == "$TMP" && "$TMPDIR" == "$TEMP" && -d "$TMPDIR" ]]
            [[ ! -e $TMPDIR/previous ]]
            touch "$TMPDIR/previous"
            printf '%s\\n' "$TMPDIR" "$HAPPY_IOS_CALLS_CORE_PRESENT" "$@" > "$HOME/observed"
            exit "${BUILD_STATUS:-0}"
        ''')

    def build(self, kind, status=0):
        result = subprocess.run([SCRIPTS / 'fast-build.sh', kind, self.repo], capture_output=True,
                                text=True, env=dict(self.env, BUILD_STATUS=str(status)))
        self.assertEqual(result.returncode, status, result.stderr)
        path, calls, *args = (self.root / 'observed').read_text().splitlines()
        self.assertFalse(Path(path).exists())
        self.assertIn('-onlyUsePackageVersionsFromResolvedFile', args)
        self.assertIn('-disableAutomaticPackageResolution', args)
        self.derived = Path(args[args.index('-derivedDataPath') + 1])
        return Path(path).resolve(), calls

    def test_stable_empty_scratch_and_manifest_input(self):
        path, calls = self.build('debug')
        self.assertEqual(calls, 'no')
        self.assertEqual(self.build('debug'), (path, 'no'))
        self.assertEqual(self.build('archive'), (path, 'yes'))
        self.assertEqual(self.build('debug'), (path, 'yes'))
        shutil.rmtree(self.core / 'dist')
        self.assertEqual(self.build('debug'), (path, 'no'))

    def test_xcode_keeps_separate_graphs_for_optional_calls(self):
        self.build('debug')
        no_calls = self.derived
        self.build('archive')
        with_calls = self.derived
        self.assertNotEqual(no_calls, with_calls)
        self.build('debug')
        self.assertEqual(self.derived, with_calls)
        shutil.rmtree(self.core / 'dist')
        self.build('debug')
        self.assertEqual(self.derived, no_calls)

    def test_busy_scratch_survives_another_build_failing(self):
        path, _ = self.build('debug')
        path.mkdir()
        (path / 'previous').touch()
        other, _ = self.build('debug', status=42)
        self.assertNotEqual(path, other)
        self.assertTrue((path / 'previous').exists())

    def test_refresh_reuses_an_empty_scratch_path(self):
        warm = Path(self.env['HAPPY_IOS_WARM'])
        warm.mkdir()
        self.repo.rename(warm / 'main')
        # Keep refresh local and let Git report the untracked native fixture.
        self.tool('git', '''
            case "$3" in fetch|checkout|log) exit 0 ;; esac
            exec /usr/bin/git "$@"
        ''')
        self.tool('xcodebuild', '''
            if [[ $1 == -resolvePackageDependencies ]]; then exit 0; fi
            [[ -d $TMPDIR && ! -e $TMPDIR/$1 ]]
            touch "$TMPDIR/$1"
            echo "$TMPDIR" >> "$HOME/refreshes"
        ''')
        for _ in range(2):
            subprocess.run([SCRIPTS / 'fast-build.sh', 'refresh'], env=self.env,
                           check=True, capture_output=True)
        paths = (self.root / 'refreshes').read_text().splitlines()
        self.assertEqual(len(paths), 4)
        self.assertEqual(len(set(paths)), 1)
        self.assertFalse(Path(paths[0]).exists())

    def test_repairs_incomplete_framework_from_cache_before_rebuilding(self):
        self.tool('rustc', 'echo rustc-fixture')
        self.tool('build-ios.sh', '''
            echo build >> "$HOME/rust-builds"
            framework="$(dirname "$0")/dist/HappyCallsCoreFFI.xcframework"
            mkdir -p "$framework"
            echo plist > "$framework/Info.plist"
            for slice in ios-arm64 ios-arm64-simulator; do
                headers="$framework/$slice/Headers/happy_calls_coreFFI"
                mkdir -p "$headers"
                echo library > "$framework/$slice/libhappy_calls_core.a"
                echo header > "$headers/happy_calls_coreFFI.h"
                echo module > "$headers/module.modulemap"
            done
        ''')
        shutil.copy(self.bin / 'build-ios.sh', self.core)
        (self.core / '.gitignore').write_text('/dist/\n')
        subprocess.run(['git', 'add', '.'], cwd=self.core, env=self.env, check=True)
        subprocess.run(['git', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
                        'commit', '-qm', 'fixture'], cwd=self.core, env=self.env, check=True)
        self.build('archive')
        builds = self.root / 'rust-builds'
        current = self.core / 'dist/HappyCallsCoreFFI.xcframework'
        cached, = (self.root / 'warm/calls-core').glob('*/HappyCallsCoreFFI.xcframework')
        for part in ['Info.plist', 'ios-arm64/libhappy_calls_core.a',
                     'ios-arm64-simulator/Headers/happy_calls_coreFFI/module.modulemap']:
            with self.subTest(part=part):
                (current / part).unlink()
                self.build('debug')
                self.assertEqual((current / part).read_bytes(), (cached / part).read_bytes())
        self.assertEqual(builds.read_text(), 'build\n')
        # A partial cache cannot safely supply another checkout.
        (current / 'ios-arm64/Headers/happy_calls_coreFFI/happy_calls_coreFFI.h').unlink()
        (cached / 'ios-arm64/libhappy_calls_core.a').write_bytes(b'')
        self.assertEqual(self.build('debug')[1], 'no')
        self.assertEqual(builds.read_text(), 'build\n')
        self.build('archive')
        self.assertEqual(builds.read_text(), 'build\nbuild\n')
        self.assertEqual((current / 'ios-arm64/libhappy_calls_core.a').read_text(), 'library\n')


class CallsBuildTests(BuildFixture):
    def setUp(self):
        super().setUp()
        self.script = self.root / 'build-ios.sh'
        shutil.copy(CALLS / self.script.name, self.script)
        self.targets = self.root / 'cargo output'
        self.env['CARGO_TARGET_DIR'] = str(self.targets)
        self.tool('cargo', '''
            printf '%s\\n' "$*" >> "$HOME/cargo-commands"
            if [[ $1 == build ]]; then
                for target in aarch64-apple-ios aarch64-apple-ios-sim; do
                    dest="$CARGO_TARGET_DIR/$target/$PROFILE"
                    mkdir -p "$dest"
                    echo "$target" > "$dest/libhappy_calls_core.a"
                done
            else
                [[ $1 == run && $CARGO_PROFILE_DEV_DEBUG == 0 ]]
                [[ "$*" == *"--library $CARGO_TARGET_DIR/aarch64-apple-ios/$PROFILE/libhappy_calls_core.a "* ]]
                mkdir -p "${!#}"
                echo bindings > "${!#}/happy_calls_core.swift"
                echo header > "${!#}/happy_calls_coreFFI.h"
            fi
        ''')
        self.tool('xcodebuild', '''
            [[ $1 == -create-xcframework ]]
            [[ $(cat "$3") == aarch64-apple-ios && $(cat "$7") == aarch64-apple-ios-sim ]]
            [[ -f $5/happy_calls_coreFFI/module.modulemap && -f $9/happy_calls_coreFFI/happy_calls_coreFFI.h ]]
            mkdir -p "${!#}"
        ''')

    def test_builds_both_slices_together_and_uses_device_metadata(self):
        for profile, flags in [('release', []), ('debug', ['--debug'])]:
            with self.subTest(profile=profile):
                subprocess.run([self.script, *flags], env=dict(self.env, PROFILE=profile),
                               check=True, stdout=subprocess.PIPE)
                log = self.root / 'cargo-commands'
                build, generate = log.read_text().splitlines()
                log.unlink()
                self.assertIn('--locked', build)
                self.assertIn('--locked', generate)
                self.assertEqual('--release' in build, profile == 'release')
                self.assertIn('--target aarch64-apple-ios --target aarch64-apple-ios-sim', build)
                self.assertNotIn('--release', generate)
                self.assertIn('-p ios-bindgen', generate)
                self.assertIn('--no-format', generate)
                self.assertTrue((self.root / 'dist/HappyCallsCoreFFI.xcframework').is_dir())
                self.assertFalse((self.root / 'dist/.build').exists())
                swift = self.root / 'swift/Sources/HappyCallsCore/happy_calls_core.swift'
                self.assertEqual(swift.read_text(), 'bindings\n')

    def test_preserves_only_unchanged_bindings_and_clears_placement_marker(self):
        swift = self.root / 'swift/Sources/HappyCallsCore/happy_calls_core.swift'
        swift.parent.mkdir(parents=True)
        marker = self.root / 'dist/.fast-build-key'
        marker.parent.mkdir()
        for text in ['bindings\n', 'stale\n']:
            marker.write_text('previous')
            swift.write_text(text)
            os.utime(swift, (1000, 1000))
            subprocess.run([self.script], env=dict(self.env, PROFILE='release'),
                           check=True, stdout=subprocess.PIPE)
            self.assertFalse(marker.exists())
            self.assertEqual(swift.read_text(), 'bindings\n')
            self.assertEqual(swift.stat().st_mtime == 1000, text == 'bindings\n')


if __name__ == '__main__':
    unittest.main()
