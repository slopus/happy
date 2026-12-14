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
# Each variant's scheme, configuration, bundle and public Google iOS client,
# as project.yml and AppConfigurationTests have them. Production keeps the
# checked-in build number; a preview's is chosen per upload.
VARIANTS = {
    'production': dict(scheme='Happy', configuration='Release', bundle=BUNDLE,
                       google='902947412706-3a9fl74rsj3566r0a9i2310mgeu1qd09'),
    'preview': dict(scheme='Happy (preview)', configuration='Preview', bundle='com.slopus.happy.preview',
                    google='902947412706-0s9bb1000luv6d9vkdbau31h2i69gad0'),
}


def variant_for(bundle):
    found = [name for name, variant in VARIANTS.items() if variant['bundle'] == bundle]
    return found[0] if found else None


def take_mobile_inputs():
    inputs = {name: os.environ.pop(name, '') for name in MOBILE}
    for name, (_, pattern) in MOBILE.items():
        if not re.fullmatch(pattern, inputs[name]):
            raise SystemExit(f'Missing or invalid production input: {name}')
    return inputs
