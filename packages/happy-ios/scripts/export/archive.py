"""Worker for export.py. Invoked only inside the temporary user job."""
from base64 import b64decode
from contextlib import contextmanager
import fcntl
import hashlib
import os
from pathlib import Path
import plistlib
import subprocess
import tempfile
from uuid import UUID

from ios_keychain import signing_identity
from ios_session import stage
from production import BUNDLE, TEAM, VARIANTS, take_mobile_inputs


def export_options(identity, profile, bundle=BUNDLE):
    return dict(destination='export', method='app-store-connect', teamID=TEAM,
                signingStyle='manual', signingCertificate=identity,
                provisioningProfiles={bundle: profile}, uploadSymbols=True,
                manageAppVersionAndBuildNumber=False)


@contextmanager
def install(folder, mobile, uuid):
    # Use a hard link for exclusive creation. Never remove a replacement profile.
    installed = folder / f'{str(UUID(uuid)).upper()}.mobileprovision'
    with tempfile.TemporaryDirectory(dir=folder.parent) as work:
        source = Path(work) / 'input.mobileprovision'
        source.write_bytes(mobile)
        try:
            if not installed.exists():
                os.link(source, installed)
            if installed.read_bytes() != mobile:
                raise RuntimeError('Conflicting provisioning profile')
            yield
        finally:
            if installed.exists() and installed.samefile(source):
                installed.unlink()


def build(out, identity, uuid, mobile_inputs, variant='production', build_number=None):
    settings = VARIANTS[variant]
    options = out / 'ExportOptions.plist'
    options.write_bytes(plistlib.dumps(export_options(identity, uuid, settings['bundle'])))
    # A preview's build number is this upload's; production keeps the checked-in one.
    number = [f'CURRENT_PROJECT_VERSION={build_number}'] if build_number else []
    archive = out / 'Happy.xcarchive'
    stage('archive')
    with (out / 'archive.log').open('wb') as log:
        subprocess.run(['/usr/bin/xcodebuild', 'archive', '-project', 'packages/happy-ios/Happy.xcodeproj',
                        '-scheme', settings['scheme'], '-configuration', settings['configuration'],
                        '-destination', 'generic/platform=iOS',
                        '-derivedDataPath', out / 'DerivedData', '-archivePath', archive,
                        f'HAPPY_DISTRIBUTION_PROFILE={uuid}', *number], env=dict(os.environ, **mobile_inputs),
                       stdout=log, stderr=subprocess.STDOUT, check=True)
    stage('export')
    with (out / 'export.log').open('wb') as log:
        subprocess.run(['/usr/bin/xcodebuild', '-exportArchive', '-archivePath', archive,
                        '-exportOptionsPlist', options, '-exportPath', out / 'export'],
                       stdout=log, stderr=subprocess.STDOUT, check=True)


def main():
    out = Path(os.environ.pop('HAPPY_OUTPUT'))
    variant = os.environ.pop('HAPPY_VARIANT', 'production')
    build_number = os.environ.pop('HAPPY_BUILD_NUMBER', '') or None
    bundle = VARIANTS[variant]['bundle']
    mobile_inputs = take_mobile_inputs()
    stage('profile')
    # Xcode gives this ambient override precedence even over explicit settings.
    os.environ.pop('XCODE_XCCONFIG_FILE', None)
    # The signing secret is production's; another variant brings its own profile.
    if os.environ.pop('APPLE_TEAM_ID') != TEAM or os.environ.pop('APPLE_BUNDLE_ID') != BUNDLE:
        raise ValueError('Expected Happy production signing inputs')
    p12 = b64decode(os.environ.pop('APPLE_DISTRIBUTION_P12_BASE64'))
    password = os.environ.pop('APPLE_DISTRIBUTION_P12_PASSWORD')
    mobile = b64decode(os.environ.pop('APPLE_PROVISIONING_PROFILE_BASE64'))
    variant_profile = os.environ.pop('HAPPY_VARIANT_PROFILE_BASE64', '')
    if variant != 'production':
        mobile = b64decode(variant_profile)
    # Decode the CMS without security cms importing into the default keychain.
    # Xcode validates the profile and the signing chain during manual signing.
    info = plistlib.loads(subprocess.check_output(
        ['/usr/bin/openssl', 'smime', '-verify', '-noverify', '-inform', 'der'], input=mobile))
    if info['Entitlements']['application-identifier'] != f'{TEAM}.{bundle}':
        raise ValueError('Wrong application identifier in profile')
    folder = Path.home() / 'Library/Developer/Xcode/UserData/Provisioning Profiles'
    folder.mkdir(parents=True, exist_ok=True)
    intermediate = subprocess.check_output(['/usr/bin/curl', '-fsS', '--max-time', '30',
                                            'https://www.apple.com/certificateauthority/AppleWWDRCAG3.cer'])
    with (folder.parent / '.happy-ios-signing.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        stage('keychain')
        with signing_identity(p12, password, intermediate) as identity:
            if not any(hashlib.sha1(c).hexdigest().upper() == identity for c in info['DeveloperCertificates']):
                raise ValueError('Certificate does not match provisioning profile')
            with install(folder, mobile, info['UUID']):
                build(out, identity, info['UUID'], mobile_inputs, variant, build_number)
        stage('cleanup')


if __name__ == '__main__':
    main()
