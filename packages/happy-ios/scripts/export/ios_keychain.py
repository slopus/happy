"""Temporary signing identity for a dedicated headless macOS user session."""
from contextlib import contextmanager
import hashlib
from pathlib import Path
import re
import secrets
import subprocess
import tempfile


G3_SHA256 = 'dcf21878c77f4198e4b4614f03d696d89c66c66008d4244e1b99161aac91601f'


def security(command):
    # Passwords must never be command arguments or included in diagnostics.
    result = subprocess.run(['/usr/bin/security', '-i'], input=(command + '\n').encode(),
                            capture_output=True)
    if result.returncode or b'security:' in result.stderr:
        raise RuntimeError(f"security {command.split()[0]} failed")


def state():
    return tuple(subprocess.check_output(['/usr/bin/security', 'list-keychains', *domain])
                 for domain in ([], ['-d', 'user']))


def identities(*paths):
    output = subprocess.check_output(['/usr/bin/security', 'find-identity', '-v', '-p',
                                      'codesigning', *paths], text=True)
    return re.findall(r'^\s*\d+\) ([A-F0-9]{40}) ', output, re.M)


@contextmanager
def signing_identity(p12, password, intermediate):
    """Use only in a serialized Background session with an empty user list."""
    if hashlib.sha256(intermediate).hexdigest() != G3_SHA256:
        raise ValueError('Expected Apple WWDR G3')
    if any(c in password for c in '\0\n\r"\\'):
        raise ValueError('Unsupported security -i passphrase character')
    before = state()
    if before[1].strip():
        raise RuntimeError('Refusing to replace an existing user keychain list')
    with tempfile.TemporaryDirectory(dir='/tmp') as temp:
        keychain = Path(temp) / 'sign.keychain-db'
        gateway = secrets.token_hex(32)
        cert = Path(temp) / 'G3.cer'
        cert.write_bytes(intermediate)
        private = Path(temp) / 'identity.p12'
        private.write_bytes(p12)
        try:
            security(f'create-keychain -p {gateway} {keychain}')
            security(f'unlock-keychain -p {gateway} {keychain}')
            # Without a timeout: the default locks it after five minutes, mid-archive,
            # and codesign then fails with errSecInternalComponent.
            security(f'set-keychain-settings {keychain}')
            security(f'import {private} -k {keychain} -x -T /usr/bin/codesign -P "{password}"')
            private.unlink()
            security(f'set-key-partition-list -S apple-tool:,apple: -s -k {gateway} {keychain}')
            security(f'import {cert} -k {keychain}')
            if state() != before:
                raise RuntimeError('Concurrent change to keychain list')
            security(f'list-keychains -d user -s {keychain}')
            found = identities(keychain)
            if len(found) != 1 or found[0] not in identities():
                raise RuntimeError('Distribution identity missing from default lookup')
            yield found[0]
        finally:
            if keychain.exists():
                subprocess.run(['/usr/bin/security', 'delete-keychain', keychain], check=True)
            if state() != before:
                raise RuntimeError('Keychain list changed during signing')
