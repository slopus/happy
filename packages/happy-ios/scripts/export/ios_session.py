"""Run a reviewed Python signing script in a short-lived macOS user session.

The launcher and the launchd child talk over one Unix socket. The launcher sends
the inputs as one length-prefixed JSON message; the child answers with lines:
`stage <name>` as it moves on, then `done` once it has left its cleanup scopes.
Every wait has a deadline: seconds for the handoff, the stage's own for the work
(`STAGE_TIMEOUTS`), so a stuck session fails fast and says which side waited in
which stage instead of idling for an hour.
"""
import json
import os
from pathlib import Path
import plistlib
import re
import runpy
import secrets
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import time


CONNECT_TIMEOUT = 15
HANDOFF_TIMEOUT = 30
# How long the child may stay in a stage before the launcher gives up. Only the
# archive and the export run long, and so does waiting for another build's session;
# everything else before them takes seconds.
STAGE_TIMEOUTS = dict(inputs=120, profile=120, waiting=5400, keychain=120, archive=3600, export=1800, cleanup=120)
DEFAULT_STAGE_TIMEOUT = 300
HEADER = struct.Struct('>Q')
MAX_INPUTS = 16 * 1024 * 1024


class SessionError(RuntimeError):
    """The signing session failed; `stage` is the child's last reported stage."""

    def __init__(self, message, stage=None):
        super().__init__(message)
        self.stage = stage


class HandoffError(SessionError):
    """The child never acknowledged its inputs: nothing was signed, so one retry is safe."""


def peer_pid(connection):
    # Darwin sys/un.h SOL_LOCAL, LOCAL_PEERPID
    return connection.getsockopt(0, 2)


def terminate(*_):
    raise SystemExit('Signing interrupted')


def receive_exactly(conn, size):
    data = bytearray()
    while len(data) < size:
        chunk = conn.recv(min(size - len(data), 65536))
        if not chunk:
            raise ConnectionError(f'Signing channel closed after {len(data)} of {size} bytes')
        data.extend(chunk)
    return bytes(data)


def hand_off(conn, inputs, timeout=HANDOFF_TIMEOUT):
    """Launcher side: send the inputs and wait for the child's acknowledgement."""
    payload = json.dumps(inputs).encode()
    conn.settimeout(timeout)
    try:
        conn.sendall(HEADER.pack(len(payload)) + payload)
        line = read_line(conn, time.monotonic() + timeout)
    except (OSError, ValueError) as error:
        raise HandoffError(f'Signing handoff failed: launcher sent {len(payload)} bytes and waited '
                           f'{timeout} s for the child to acknowledge them ({error})', 'handoff') from None
    if line != 'stage inputs':
        raise HandoffError(f'Signing handoff failed: child answered {line!r}', 'handoff')


def take_inputs(conn, timeout=HANDOFF_TIMEOUT):
    """Child side: read the inputs within the handoff deadline and acknowledge them."""
    conn.settimeout(timeout)
    size, = HEADER.unpack(receive_exactly(conn, HEADER.size))
    if size > MAX_INPUTS:
        raise ValueError('Signing inputs too large')
    inputs = json.loads(receive_exactly(conn, size))
    send_stage(conn, 'inputs')
    return inputs


def send_stage(conn, name):
    conn.sendall(f'stage {name}\n'.encode())


def read_line(conn, deadline):
    """One newline-terminated line, or socket.timeout at the deadline."""
    data = bytearray()
    while not data.endswith(b'\n'):
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            raise socket.timeout('timed out')
        conn.settimeout(remaining)
        chunk = conn.recv(1)
        if not chunk:
            raise ConnectionError('Signing channel closed')
        data.extend(chunk)
        if len(data) > 1024:
            raise ValueError('Signing status line too long')
    return data[:-1].decode()


def follow(conn, timeouts=None, report=print):
    """Launcher side: wait for `done`, giving each stage its own deadline."""
    timeouts = dict(STAGE_TIMEOUTS, **(timeouts or {}))
    stage = 'inputs'
    while True:
        limit = timeouts.get(stage, DEFAULT_STAGE_TIMEOUT)
        try:
            line = read_line(conn, time.monotonic() + limit)
        except socket.timeout:
            raise SessionError(f'Signing session stuck: the launcher waited {limit} s for the child, '
                               f'which last reported stage "{stage}"', stage) from None
        except (OSError, ValueError) as error:
            raise SessionError(f'Signing job failed in stage "{stage}" ({error})', stage) from None
        if line == 'done':
            return
        if not line.startswith('stage '):
            raise SessionError(f'Unexpected signing status {line!r}', stage)
        stage = line[len('stage '):]
        report(f'Signing session: {stage}', flush=True)


# The child's channel, so the signing script can report stages (`stage('archive')`).
# Unset outside a session, where stage() does nothing.
_channel = None


def stage(name):
    if _channel is not None:
        send_stage(_channel, name)


def job_state(name):
    """Non-secret launchd facts for a stuck or failed session's diagnostics."""
    result = subprocess.run(['/bin/launchctl', 'print', name], capture_output=True, text=True)
    keep = re.compile(r'^\s*(state|pid|last exit code|runs|last terminating signal) = ', re.M)
    return '; '.join(line.strip() for line in result.stdout.splitlines() if keep.match(line)) or 'not loaded'


def user_keychains():
    return subprocess.check_output(['/usr/bin/security', 'list-keychains', '-d', 'user'], text=True).strip()


def launch(script, inputs, timeout=None, log=None, timeouts=None):
    """Run `script` in a launchd Background job. `log` receives the child's stdout and stderr.

    `timeout` caps the archive stage (the old single deadline); `timeouts` overrides any stage.
    """
    if timeout is not None:
        timeouts = dict(timeouts or {}, archive=timeout)
    domain = f'user/{os.getuid()}'
    label = 'engineering.happy.sign.' + secrets.token_hex(16)
    name = f'{domain}/{label}'
    # /tmp because a Unix socket path must stay under 104 bytes; nothing large lives here.
    with tempfile.TemporaryDirectory(dir='/tmp') as work, socket.socket(socket.AF_UNIX) as listener:
        channel = work + '/sign.sock'
        listener.bind(channel)
        listener.listen(1)
        listener.settimeout(CONNECT_TIMEOUT)
        job = Path(work) / 'job.plist'
        settings = dict(
            Label=label, LimitLoadToSessionType='Background', RunAtLoad=True, ExitTimeOut=30,
            WorkingDirectory=str(Path.cwd()),
            ProgramArguments=['/usr/bin/python3', '-I', '-B', str(Path(__file__).resolve()),
                              channel, str(os.getpid()), str(Path(script).resolve())],
        )
        if log:
            settings.update(StandardOutPath=str(log), StandardErrorPath=str(log))
        job.write_bytes(plistlib.dumps(settings))
        signal.signal(signal.SIGTERM, terminate)
        subprocess.run(['/bin/launchctl', 'bootstrap', domain, job], check=True)
        where = f' (child log: {log})' if log else ''
        try:
            try:
                conn = listener.accept()[0]
            except socket.timeout:
                raise HandoffError(f'Signing job never connected within {CONNECT_TIMEOUT} s: '
                                   f'{job_state(name)}{where}', 'connect') from None
            with conn:
                details = subprocess.check_output(['/bin/launchctl', 'print', name], text=True)
                pid = re.search(r'^\s*pid = (\d+)\s*$', details, re.M)
                if not pid or peer_pid(conn) != int(pid[1]):
                    raise HandoffError('Unexpected signing process', 'connect')
                hand_off(conn, inputs)
                follow(conn, timeouts)
        except SessionError as error:
            raise type(error)(f'{error}. Job: {job_state(name)}{where}', error.stage) from None
        finally:
            # launchd sends SIGTERM, and the child's cleanup scopes delete the keychain
            # and the installed profile; SIGKILL follows after ExitTimeOut.
            subprocess.run(['/bin/launchctl', 'bootout', name], check=False)
            if user_keychains():
                print('Warning: the user keychain list is not empty after the signing job. If no other '
                      'signing session is running, inspect `security list-keychains -d user` before '
                      'another export.', file=sys.stderr)


def child(channel, parent, script):
    global _channel
    os.umask(0o077)
    with socket.socket(socket.AF_UNIX) as conn:
        conn.settimeout(CONNECT_TIMEOUT)
        conn.connect(channel)
        if peer_pid(conn) != int(parent):
            raise RuntimeError('Unexpected signing launcher')
        signal.signal(signal.SIGTERM, terminate)
        os.environ.update(take_inputs(conn))
        # Stage reports and `done` are small writes; never block on them for long.
        conn.settimeout(HANDOFF_TIMEOUT)
        _channel = conn
        # The script imports this module by name; give it this instance, with the channel.
        sys.modules['ios_session'] = sys.modules[__name__]
        sys.path.insert(0, str(Path(script).parent))
        sys.argv = [script]
        runpy.run_path(script, run_name='__main__')
        conn.sendall(b'done\n')


if __name__ == '__main__':
    child(*sys.argv[1:])
