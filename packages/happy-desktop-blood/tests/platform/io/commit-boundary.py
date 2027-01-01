"""Crash only a child launched by this test against a new synthetic profile."""
import os
from pathlib import Path
import signal
import subprocess
import sys
import time


def exercise(binary, phase):
    root = Path(os.environ['TMPDIR']) / ('boundary-' + phase)
    root.mkdir(mode=0o700)
    env = dict(os.environ, HAPPY_BLOOD_PROFILE=str(root))
    env.pop('HAPPY_BLOOD_QA_FAIL_COMMIT', None)
    env.pop('HAPPY_BLOOD_QA_ACTION_BOUNDARY', None)
    subprocess.run([binary, 'boundary-seed'], env=env, check=True)
    io = root / 'io'
    arm = io / 'qa-action-arm'
    before = io / 'qa-action-before'
    after = io / 'qa-action-after'
    arm.touch(mode=0o600, exist_ok=False)
    marker = before if phase == 'before' else after
    with subprocess.Popen([binary, 'boundary-edit'], env=dict(env, HAPPY_BLOOD_QA_ACTION_BOUNDARY=phase)) as child:
        try:
            deadline = time.monotonic() + 5
            while not marker.exists():
                if child.poll() is not None or time.monotonic() >= deadline:
                    raise RuntimeError('Expected fresh commit boundary was not observed')
                time.sleep(0.005)
            child.kill()
            assert child.wait(timeout=3) == -signal.SIGKILL
        finally:
            if child.poll() is None:
                child.kill()
                child.wait(timeout=3)
    assert not arm.exists() and before.stat().st_size == 0
    assert after.exists() == (phase == 'after')
    if after.exists():
        assert after.stat().st_size == 0
    subprocess.run([binary, 'boundary-' + phase], env=env, check=True)
    print('SQLite abrupt exit', phase, 'commit recovered the expected action, cursor and generation')


for selected in ('before', 'after'):
    exercise(sys.argv[1], selected)
