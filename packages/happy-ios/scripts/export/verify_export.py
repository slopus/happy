"""Check the locally built Xcode archive and exported IPA before staging anything."""

import argparse
import hashlib
import json
import plistlib
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path


def require(condition, reason):
    if not condition:
        raise SystemExit(reason)


def only(paths, what):
    found = list(paths)
    require(len(found) == 1, f"Expected one {what}, found {len(found)}")
    return found[0]


def uuids(path):
    output = subprocess.check_output(['xcrun', 'dwarfdump', '--uuid', path], text=True)
    ids = set(re.findall(r'^UUID: ([0-9a-fA-F-]{36}) ', output, re.M))
    require(ids, f'No Mach-O UUIDs in {path}')
    return ids


def info(app):
    return plistlib.loads((app / 'Info.plist').read_bytes())


def verify_app(app, dsym_dir, team):
    subprocess.run(['codesign', '--verify', '--deep', '--strict', app], check=True)
    signature = subprocess.check_output(['codesign', '-dv', app], stderr=subprocess.STDOUT, text=True)
    require(f'TeamIdentifier={team}' in signature.splitlines(), f'Wrong signing team for {app.name}')
    plist = info(app)
    if app.suffix == '.app':
        entitlements = plistlib.loads(subprocess.check_output(
            ['codesign', '-d', '--entitlements', '-', '--xml', app], stderr=subprocess.DEVNULL))
        require(entitlements.get('application-identifier') == f"{team}.{plist['CFBundleIdentifier']}",
                'Signed application identifier differs from the expected team and bundle')
        require(entitlements.get('aps-environment') == 'production', 'Expected production push')
        require(entitlements.get('get-task-allow') is False, 'Expected distribution signing')
    exe = plist['CFBundleExecutable']
    symbols = dsym_dir / (app.name + '.dSYM') / 'Contents/Resources/DWARF' / exe
    require(symbols.is_file(), f'Missing {symbols}. Archive with DWARF with dSYM File enabled.')
    ids = uuids(app / exe)
    require(ids <= uuids(symbols), f'Wrong dSYM for {app.name}. Keep the archive from this exact build.')
    return ids


def verify(archive, ipa, bundle, team):
    original = only((archive / 'Products/Applications').glob('*.app'), 'archived app')
    with tempfile.TemporaryDirectory() as scratch:
        # Only use on a trusted local Xcode export. ditto preserves framework symlinks.
        subprocess.run(['ditto', '-x', '-k', ipa, scratch], check=True)
        app = only((Path(scratch) / 'Payload').glob('*.app'), 'exported app')
        source, target = info(original), info(app)
        require(target['CFBundleIdentifier'] == bundle, 'Wrong bundle ID for this upload')
        for key in ('CFBundleIdentifier', 'CFBundleShortVersionString', 'CFBundleVersion'):
            require(source[key] == target[key], f'{key} changed between archive and export')
        dsym_dir = archive / 'dSYMs'
        ids = verify_app(app, dsym_dir, team)
        require(ids <= verify_app(original, dsym_dir, team), 'IPA is from another archive')
        required = set(ids)
        for extension in app.rglob('*.appex'):
            required.update(verify_app(extension, dsym_dir, team))
        for framework in (app / 'Frameworks').glob('*.framework'):
            if framework.name in {'LiveKitWebRTC.framework', 'RustLiveKitUniFFI.framework'}:
                continue
            required.update(verify_app(framework, dsym_dir, team))
        with zipfile.ZipFile(ipa) as package:
            packaged = [i.filename for i in package.infolist()
                        if i.filename.startswith('Symbols/') and i.file_size > 0]
        names = {name.lower() for name in packaged}
        for uuid in required:
            require(f'Symbols/{uuid}.symbols'.lower() in names,
                    f'Missing exported symbols for {uuid}. Check uploadSymbols and export again.')
        digest = hashlib.sha256()
        with ipa.open('rb') as binary:
            for block in iter(lambda: binary.read(1024 * 1024), b''):
                digest.update(block)
        return dict(ipa=str(ipa), sha256=digest.hexdigest(), bundle_id=bundle,
                    marketing_version=target['CFBundleShortVersionString'],
                    build_number=target['CFBundleVersion'], platform='IOS',
                    archive=str(archive), app_uuids=sorted(ids), symbol_files=len(packaged))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('ipa', type=Path)
    parser.add_argument('--bundle', required=True)
    parser.add_argument('--team', required=True)
    print(json.dumps(verify(**vars(parser.parse_args())), indent=2))
