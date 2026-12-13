"""The shared mobile inputs required by the Happy production export."""
import os
import re


TEAM = '466DQWDR8C'
BUNDLE = 'com.ex3ndr.happy'
MOBILE = {
    'ELEVENLABS_AGENT_ID': ('HappyCallAgentID', r'agent_[A-Za-z0-9_]+'),
    'REVENUECAT_IOS_KEY': ('HappyRevenueCatAppleKey', r'appl_[A-Za-z0-9_-]+'),
    'POSTHOG_KEY': ('HappyPostHogKey', r'phc_[A-Za-z0-9_-]+'),
}


def take_mobile_inputs():
    inputs = {name: os.environ.pop(name, '') for name in MOBILE}
    for name, (_, pattern) in MOBILE.items():
        if not re.fullmatch(pattern, inputs[name]):
            raise SystemExit(f'Missing or invalid production input: {name}')
    return inputs
