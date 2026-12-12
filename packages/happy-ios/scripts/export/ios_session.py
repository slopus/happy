"""Run a reviewed Python signing script in a short-lived macOS user session."""
import json
import os
from pathlib import Path
import plistlib
import re
import runpy
import secrets
import signal
import socket
import subprocess
import sys
import tempfile


def peer_pid(connection):
    # Darwin sys/un.h SOL_LOCAL, LOCAL_PEERPID
    return connection.getsockopt(0, 2)


def terminate(*_):
    raise SystemExit('Signing interrupted')


def launch(script, inputs, timeout=3600):
    domain = f'user/{os.getuid()}'
    label = 'engineering.happy.sign.' + secrets.token_hex(16)
    name = f'{domain}/{label}'
    with tempfile.TemporaryDirectory(dir='/tmp') as work, socket.socket(socket.AF_UNIX) as listener:
        channel = work + '/sign.sock'
        listener.bind(channel)
        listener.listen(1)
        listener.settimeout(15)
        job = Path(work) / 'job.plist'
        job.write_bytes(plistlib.dumps(dict(
            Label=label, LimitLoadToSessionType='Background', RunAtLoad=True, ExitTimeOut=30,
            WorkingDirectory=str(Path.cwd()),
            ProgramArguments=['/usr/bin/python3', '-I', '-B', str(Path(__file__).resolve()),
                              channel, str(os.getpid()), str(Path(script).resolve())],
        )))
        signal.signal(signal.SIGTERM, terminate)
        subprocess.run(['/bin/launchctl', 'bootstrap', domain, job], check=True)
        try:
            with listener.accept()[0] as conn:
                details = subprocess.check_output(['/bin/launchctl', 'print', name], text=True)
                pid = re.search(r'^\s*pid = (\d+)\s*$', details, re.M)
                if not pid or peer_pid(conn) != int(pid[1]):
                    raise RuntimeError('Unexpected signing process')
                conn.settimeout(timeout)
                conn.sendall(json.dumps(inputs).encode())
                conn.shutdown(socket.SHUT_WR)
                # One status byte after the child has exited its cleanup scopes.
                if conn.recv(1) != b'0':
                    raise RuntimeError('User signing job failed')
        finally:
            subprocess.run(['/bin/launchctl', 'bootout', name], check=True)


if __name__ == '__main__':
    _, channel, parent, script = sys.argv
    os.umask(0o077)
    with socket.socket(socket.AF_UNIX) as conn:
        conn.connect(channel)
        if peer_pid(conn) != int(parent):
            raise RuntimeError('Unexpected signing launcher')
        signal.signal(signal.SIGTERM, terminate)
        sys.path.insert(0, str(Path(script).parent))
        sys.argv = [script]
        os.environ.update(json.load(conn.makefile('r')))
        runpy.run_path(script, run_name='__main__')
        conn.sendall(b'0')
