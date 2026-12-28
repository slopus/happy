"""fast-build.sh against stand-ins for Xcode, XcodeGen and Rust. macOS only; seconds, no network.

    /usr/bin/python3 -B -m unittest discover -s packages/happy-ios/scripts -p 'test_fast_build.py'

The stand-in xcodebuild keeps the two caches that once hid the calls core from an archive, keyed as
the real ones are: SwiftPM's manifests by folder and environment, Xcode's package descriptions (PIFs)
in DerivedData by nothing the framework changes.
"""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = Path(__file__).resolve().parent
CONTEXT = HERE.parents[2] / '.context'

XCODEBUILD = r'''#!/bin/bash
set -euo pipefail
kind=$1
while (( $# )); do
    case $1 in -derivedDataPath) dd=$2 ;; -archivePath) archive=$2 ;; esac
    shift
done
manifest=$HOME/manifests/$(printf '%s' "$PWD $TMPDIR" | shasum | cut -c1-12)
if [[ ! -e $manifest ]]; then
    mkdir -p "$HOME/manifests"
    if [[ -d ../happy-calls-core/dist/HappyCallsCoreFFI.xcframework ]]; then echo calls; else echo none; fi >"$manifest"
fi
pif=$dd/Build/Intermediates.noindex/XCBuildData/PIFCache/project/HappyIOS
[[ -e $pif ]] || { mkdir -p "${pif%/*}"; cp "$manifest" "$pif"; }
echo "$kind $(cat "$pif")" >>"$HOME/builds"
[[ $kind == build || $(cat "$pif") == calls ]] || { echo "error: A non-Debug build needs Happy Calls' media"; exit 65; }
[[ $kind == build ]] || mkdir -p "$archive"
'''
BUILD_IOS = '''#!/bin/bash
cd "$(dirname "$0")" && mkdir -p dist/HappyCallsCoreFFI.xcframework && echo built >>"$HOME/cores"
'''


@unittest.skipUnless(sys.platform == 'darwin', 'fast-build.sh needs macOS')
class FastBuildTests(unittest.TestCase):
    def setUp(self):
        CONTEXT.mkdir(exist_ok=True)
        root = Path(tempfile.mkdtemp(dir=CONTEXT, prefix='fast-build-test-')).resolve()
        self.addCleanup(shutil.rmtree, root)
        self.home, self.repo = root / 'home', root / 'repo'
        # The script puts ~/.cargo/bin first on PATH.
        tools = self.home / '.cargo/bin'
        self.script(tools / 'xcodebuild', XCODEBUILD)
        self.script(tools / 'xcodegen', '#!/bin/bash\n')
        self.script(tools / 'rustc', '#!/bin/bash\necho rustc 1\n')
        self.script(self.repo / 'packages/happy-calls-core/build-ios.sh', BUILD_IOS)
        ios = self.repo / 'packages/happy-ios'
        ios.mkdir()
        for name in ('project.yml', 'Package.resolved'):
            (ios / name).write_text('{}')
        (self.repo / '.gitignore').write_text('.context/\ndist/\n*.xcodeproj/\n')
        self.env = dict(os.environ, HOME=str(self.home), HAPPY_IOS_WARM=str(root / 'warm'),
                        GIT_CONFIG_GLOBAL='/dev/null', GIT_CONFIG_NOSYSTEM='1',
                        **dict.fromkeys(('TMPDIR', 'TMP', 'TEMP'), str(root)))
        for name in ('HAPPY_IOS_DERIVED', 'CARGO_HOME'):
            self.env.pop(name, None)
        for command in (['init', '-q'], ['add', '-A'],
                        ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-qm', 'fixture']):
            subprocess.run(['git', *command], cwd=self.repo, env=self.env, check=True)

    def script(self, path, text):
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        path.chmod(0o755)

    def run_build(self, kind):
        return subprocess.run(['/bin/bash', str(HERE / 'fast-build.sh'), kind, str(self.repo)],
                              env=self.env, capture_output=True, text=True)

    def build(self, kind):
        result = self.run_build(kind)
        self.assertEqual(result.returncode, 0, result.stderr)

    def builds(self):
        return (self.home / 'builds').read_text().splitlines()

    def remove_framework(self):
        shutil.rmtree(self.repo / 'packages/happy-calls-core/dist')
        shutil.rmtree(Path(self.env['HAPPY_IOS_WARM']) / 'calls-core')

    def test_first_archive_after_a_debug_build_without_the_calls_core(self):
        self.build('debug')
        self.build('archive')
        self.assertEqual(self.builds(), ['build none', 'archive calls'])
        self.assertTrue((self.repo / '.context/fast-build/Happy.xcarchive').is_dir())

    def test_framework_lost_and_rebuilt_between_archives(self):
        self.build('archive')
        self.remove_framework()
        self.build('debug')
        self.build('archive')
        self.assertEqual(self.builds(), ['archive calls', 'build none', 'archive calls'])

    def test_debug_links_the_calls_core_once_an_archive_built_it(self):
        self.build('debug')
        self.build('archive')
        self.build('debug')
        self.assertEqual(self.builds()[-1], 'build calls')
        self.assertEqual((self.home / 'cores').read_text(), 'built\n')

    def test_a_failed_build_fails_the_script(self):
        self.script(self.home / '.cargo/bin/xcodebuild', '#!/bin/bash\n'
                    '[[ $1 == archive ]] || exit 0\necho "error: broken"\nexit 65\n')
        result = self.run_build('archive')
        self.assertEqual(result.returncode, 65)
        self.assertIn('error: broken', result.stderr)


if __name__ == '__main__':
    unittest.main()
