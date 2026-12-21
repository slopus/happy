"""The Happy variants the export builds and the shared mobile inputs they require."""
import os
import re


TEAM = '466DQWDR8C'
BUNDLE = 'com.ex3ndr.happy'
MOBILE = {
    'ELEVENLABS_AGENT_ID': ('HappyCallAgentID', r'agent_[A-Za-z0-9_]+'),
    'REVENUECAT_IOS_KEY': ('HappyRevenueCatAppleKey', r'appl_[A-Za-z0-9_-]+'),
    'POSTHOG_KEY': ('HappyPostHogKey', r'phc_[A-Za-z0-9_-]+'),
}
# Each variant's bundle and public Google iOS client, as project.yml and
# AppConfigurationTests have them. Production keeps the checked-in build number;
# a preview's is chosen per upload.
VARIANTS = {
    'production': dict(bundle=BUNDLE, google='902947412706-3a9fl74rsj3566r0a9i2310mgeu1qd09'),
    'preview': dict(bundle='com.slopus.happy.preview', google='902947412706-0s9bb1000luv6d9vkdbau31h2i69gad0'),
}
# Both variants archive this scheme and configuration. project.yml's Preview and Release compile
# with the same settings, but the scheme's and configuration's names are in the build's paths, and
# so in the Swift compiler's cache keys: under their own names neither reuses the other's compiles.
SCHEME, CONFIGURATION = 'Happy', 'Release'


def app_settings(project, configuration):
    """The Happy app target's own settings for `configuration`, as project.yml's text has them."""
    app = re.search(r'^  Happy:\n(.*?)(?=^  \S)', project, re.M | re.S)
    found = app and re.findall(rf'^        {configuration}:\n((?: {{10}}[A-Z_]+: [^\n]*\n)+)', app[1], re.M)
    if not found or len(found) != 1:
        raise SystemExit(f'project.yml: expected one block of {configuration} settings in the Happy target')
    return dict(line.strip().split(': ', 1) for line in found[0].splitlines())


def project_overlay(variant, signing, project):
    """signing.yml's text; for a preview, its Release also takes project.yml's Preview app settings."""
    if variant == 'production':
        return signing
    preview, release = app_settings(project, 'Preview'), app_settings(project, CONFIGURATION)
    # A setting only Release has would stay in the preview. The build number is passed to xcodebuild.
    left = set(release) - set(preview) - {'CURRENT_PROJECT_VERSION'}
    if left:
        raise SystemExit(f'project.yml sets {", ".join(sorted(left))} for Release only: give Preview its own value')
    marker = f'        {CONFIGURATION}:\n'
    if signing.count(marker) != 1:
        raise SystemExit('signing.yml: expected one block of Release settings')
    return signing.replace(marker, marker + ''.join(f'          {key}: {value}\n' for key, value in preview.items()))


def variant_for(bundle):
    found = [name for name, variant in VARIANTS.items() if variant['bundle'] == bundle]
    return found[0] if found else None


def take_mobile_inputs():
    inputs = {name: os.environ.pop(name, '') for name in MOBILE}
    for name, (_, pattern) in MOBILE.items():
        if not re.fullmatch(pattern, inputs[name]):
            raise SystemExit(f'Missing or invalid production input: {name}')
    return inputs
