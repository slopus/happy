"""What a store build may take from an earlier one, for export.py --cache.

Three things outlive a build, each addressed by what it was made from:

    packages/<key>/     SwiftPM checkouts and binary artifacts for one Package.resolved
    calls-core/<key>/   HappyCallsCoreFFI.xcframework for one happy-calls-core tree and toolchain
    cas/                Xcode's compilation cache: compiler outputs keyed by the compiler's inputs
    cargo/              CARGO_TARGET_DIR, so a changed calls core rebuilds only what changed

DerivedData is not one of them: signing writes the profile and entitlements there, so export.py
starts each build with an empty one and deletes it afterwards. Nothing here is given a signing
input. Packages and calls cores carry a digest of their files, checked at every use; Xcode
validates the compilation cache itself.
"""
from contextlib import contextmanager
import fcntl
import hashlib
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


IOS = Path('packages/happy-ios')
CALLS_CORE = Path('packages/happy-calls-core')
FRAMEWORK = CALLS_CORE / 'dist/HappyCallsCoreFFI.xcframework'
# Older entries than these are deleted: the current one, and one to go back to.
KEEP = 2
# Xcode deletes the least recently used compiler outputs beyond this.
COMPILES_LIMIT = '20G'


def digest(folder):
    """One hash of every file's path, mode and content below `folder`, except git's own state."""
    total = hashlib.sha256()
    for parent, folders, files in os.walk(folder):
        folders[:] = sorted(name for name in folders if name != '.git')
        links = [name for name in folders if (Path(parent) / name).is_symlink()]
        for name in sorted(files + links):
            path = Path(parent) / name
            if name == '.git':
                continue
            total.update(f'\0{path.relative_to(folder)}\0'.encode())
            if path.is_symlink():
                total.update(b'link ' + os.readlink(path).encode())
                continue
            total.update(b'exec ' if path.stat().st_mode & 0o100 else b'file ')
            content = hashlib.sha256()
            with path.open('rb') as file:
                for block in iter(lambda: file.read(1024 * 1024), b''):
                    content.update(block)
            total.update(content.digest())
    return total.hexdigest()


@contextmanager
def locked(cache):
    """One build at a time fills or reads packages and calls cores; the next then finds them."""
    cache.mkdir(parents=True, exist_ok=True)
    with (cache / 'cache.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        yield


def intact(entry, parts):
    """Whether `entry` was finished and its `parts` still have the digest they were kept with."""
    kept = entry / 'digest'
    if not kept.is_file():
        return False
    if kept.read_text() == digests(entry, parts):
        os.utime(kept)
        return True
    print(f'{entry.name[:12]} in {entry.parent.name} changed since it was kept: making it again.', flush=True)
    return False


def digests(entry, parts):
    return ' '.join(digest(entry / part) for part in parts)


def forget_old(folder):
    kept = sorted(folder.glob('*/digest'), key=lambda path: path.stat().st_mtime, reverse=True)
    for old in kept[KEEP:]:
        shutil.rmtree(old.parent, ignore_errors=True)


def tool_version(*command, env=None):
    return subprocess.check_output(command, text=True, env=env)


def calls_core_key(env):
    """The committed tree (sources, Cargo.lock, build-ios.sh) and the toolchain that compiles it."""
    tree = subprocess.check_output(['git', 'rev-parse', f'HEAD:{CALLS_CORE}'], text=True).strip()
    toolchain = (subprocess.check_output(['rustc', '-vV'], cwd=CALLS_CORE, env=env, text=True)
                 + tool_version('/usr/bin/xcodebuild', '-version'))
    return f'{tree}-{hashlib.sha256(toolchain.encode()).hexdigest()[:12]}'


def calls_core(cache, env, build):
    """Put this commit's calls core in dist/, from the cache or by running `build(env)`.

    `build` also fails when the bindings it regenerates differ from the committed ones, so a
    kept core has passed that check for the very tree its key names.
    """
    with locked(cache):
        entry = cache / 'calls-core' / calls_core_key(env)
        shutil.rmtree(FRAMEWORK, ignore_errors=True)
        if intact(entry, [FRAMEWORK.name]):
            print(f'Calls core: kept build {entry.name[:12]}', flush=True)
            FRAMEWORK.parent.mkdir(exist_ok=True)
            shutil.copytree(entry / FRAMEWORK.name, FRAMEWORK, symlinks=True)
            return
        print('Calls core: building', flush=True)
        build(dict(env, CARGO_TARGET_DIR=str(cache / 'cargo')))
        shutil.rmtree(entry, ignore_errors=True)
        entry.mkdir(parents=True)
        shutil.copytree(FRAMEWORK, entry / FRAMEWORK.name, symlinks=True)
        (entry / 'digest').write_text(digests(entry, [FRAMEWORK.name]))
        forget_old(entry.parent)


def pin_packages():
    """Give the generated project the committed Package.resolved, which XcodeGen does not write."""
    target = IOS / 'Happy.xcodeproj/project.xcworkspace/xcshareddata/swiftpm'
    target.mkdir(parents=True, exist_ok=True)
    shutil.copyfile(IOS / 'Package.resolved', target / 'Package.resolved')


def package_arguments(folder):
    return ['-clonedSourcePackagesDirPath', str(folder / 'src'), '-packageCachePath', str(folder.parent / 'cache'),
            '-onlyUsePackageVersionsFromResolvedFile']


def packages(parent, log, extra=()):
    """The committed Package.resolved's packages in `parent`, resolved there once. Returns their folder.

    They are resolved at the path they stay at: SwiftPM records absolute paths to its artifacts.
    """
    pin_packages()
    with locked(parent):
        entry = parent / hashlib.sha256((IOS / 'Package.resolved').read_bytes()).hexdigest()[:16]
        parts = ['src/checkouts', 'src/artifacts']
        if intact(entry, parts):
            print(f'Packages: kept {entry.name[:12]}', flush=True)
            return entry
        print('Packages: resolving', flush=True)
        shutil.rmtree(entry, ignore_errors=True)
        entry.mkdir(parents=True)
        with log.open('wb') as file:
            subprocess.run(['/usr/bin/xcodebuild', '-resolvePackageDependencies', '-project', str(IOS / 'Happy.xcodeproj'),
                            '-scheme', 'Happy', *package_arguments(entry), *extra],
                           stdout=file, stderr=subprocess.STDOUT, check=True)
        (entry / 'digest').write_text(digests(entry, parts))
        forget_old(parent)
        return entry


def compiler_settings(cache):
    """Replay unchanged compiles. No optimization, linking or debug-information setting changes."""
    return ['COMPILATION_CACHE_ENABLE_CACHING=YES', f'COMPILATION_CACHE_CAS_PATH={cache / "cas"}',
            f'COMPILATION_CACHE_LIMIT_SIZE={COMPILES_LIMIT}']


@contextmanager
def empty_folder(path):
    """A fixed path, which the Swift compiler's cache keys name, empty before and gone after."""
    shutil.rmtree(path, ignore_errors=True)
    path.mkdir(parents=True)
    try:
        yield path
    finally:
        # Renamed first, so an interrupted delete leaves nothing at the path.
        doomed = Path(tempfile.mkdtemp(dir=path.parent, prefix='deleting-'))
        path.rename(doomed / path.name)
        shutil.rmtree(doomed, ignore_errors=True)
