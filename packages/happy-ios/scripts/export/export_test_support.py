"""Disk-backed fixtures for offline export checks only."""
from contextlib import ExitStack
import os
from pathlib import Path
import tempfile
from unittest.mock import patch


def fixture_folder(case):
    parent = Path(__file__).resolve().parents[2] / '.context'
    parent.mkdir(exist_ok=True)
    folder = tempfile.TemporaryDirectory(dir=parent, prefix='export-test-')
    case.addCleanup(folder.cleanup)
    # tempfile caches the system directory independently of os.environ.
    patches = ExitStack()
    case.addCleanup(patches.close)
    patches.enter_context(patch.object(tempfile, 'tempdir', folder.name))
    patches.enter_context(patch.dict(os.environ, dict.fromkeys(('TMPDIR', 'TMP', 'TEMP'), folder.name)))
    return Path(folder.name)
