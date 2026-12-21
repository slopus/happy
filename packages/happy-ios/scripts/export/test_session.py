"""The signing session's handoff and stage protocol, over loopback TCP. Never launches a job."""
import socket
import threading
import time
import unittest
from unittest.mock import patch

import export
import ios_session


def connected_pair(case):
    with socket.socket() as listener:
        listener.bind(('127.0.0.1', 0))
        listener.listen(1)
        child = socket.create_connection(listener.getsockname())
        launcher = listener.accept()[0]
    for end in (child, launcher):
        case.addCleanup(end.close)
    return launcher, child


def run_child(case, work):
    thread = threading.Thread(target=work, daemon=True)
    thread.start()
    case.addCleanup(thread.join, 5)
    return thread


class HandoffTests(unittest.TestCase):
    def test_stuck_child_fails_the_handoff_in_seconds(self):
        # The Dec 19 hang: the child never took its inputs and the launcher waited
        # for an hour. Now the launcher gives up after the handoff deadline.
        launcher, _child = connected_pair(self)
        started = time.monotonic()
        with self.assertRaisesRegex(ios_session.HandoffError, 'waited 0.2 s for the child') as caught:
            ios_session.hand_off(launcher, dict(SECRET='value'), timeout=0.2)
        self.assertLess(time.monotonic() - started, 2)
        self.assertEqual(caught.exception.stage, 'handoff')
        self.assertNotIn('value', str(caught.exception))

    def test_child_that_stops_reading_mid_inputs_fails_fast(self):
        launcher, child = connected_pair(self)
        child.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4096)
        started = time.monotonic()
        with self.assertRaises(ios_session.HandoffError):
            ios_session.hand_off(launcher, dict(BLOB='x' * 8 * 1024 * 1024), timeout=0.3)
        self.assertLess(time.monotonic() - started, 3)

    def test_child_waiting_for_inputs_that_never_come_fails_fast(self):
        _launcher, child = connected_pair(self)
        started = time.monotonic()
        with self.assertRaises(socket.timeout):
            ios_session.take_inputs(child, timeout=0.2)
        self.assertLess(time.monotonic() - started, 2)

    def test_inputs_need_no_end_of_stream(self):
        # The old handoff waited for EOF after shutdown(SHUT_WR); a framed message doesn't.
        launcher, child = connected_pair(self)
        received = {}
        run_child(self, lambda: received.update(ios_session.take_inputs(child, timeout=2)))
        ios_session.hand_off(launcher, dict(A='1', B='2'), timeout=2)
        time.sleep(0.05)
        self.assertEqual(received, dict(A='1', B='2'))

    def test_closed_child_is_a_handoff_error(self):
        launcher, child = connected_pair(self)
        child.close()
        with self.assertRaises(ios_session.HandoffError):
            ios_session.hand_off(launcher, dict(A='1'), timeout=1)


class StageTests(unittest.TestCase):
    def session(self, child_work, timeouts):
        launcher, child = connected_pair(self)

        def work():
            ios_session.take_inputs(child, timeout=2)
            child_work(child)
        run_child(self, work)
        ios_session.hand_off(launcher, {}, timeout=2)
        reports = []
        ios_session.follow(launcher, timeouts, report=lambda text, **_: reports.append(text))
        return reports

    def test_stages_reach_done(self):
        def work(child):
            for name in ('profile', 'keychain', 'archive', 'export', 'cleanup'):
                ios_session.send_stage(child, name)
            child.sendall(b'done\n')
        reports = self.session(work, None)
        self.assertEqual(reports[-1], 'Signing session: cleanup')

    def test_stuck_stage_fails_after_its_own_deadline(self):
        def work(child):
            ios_session.send_stage(child, 'keychain')
            time.sleep(1)
        started = time.monotonic()
        with self.assertRaisesRegex(ios_session.SessionError, 'waited 0.2 s .* stage "keychain"') as caught:
            self.session(work, dict(keychain=0.2))
        self.assertLess(time.monotonic() - started, 1)
        self.assertEqual(caught.exception.stage, 'keychain')
        self.assertNotIsInstance(caught.exception, ios_session.HandoffError)

    def test_only_the_archive_gets_the_long_deadline(self):
        self.assertEqual(ios_session.STAGE_TIMEOUTS['archive'], 3600)
        # Another build's archive and export may have to finish first.
        self.assertGreaterEqual(ios_session.STAGE_TIMEOUTS['waiting'], 5400)
        for name in ('inputs', 'profile', 'keychain', 'cleanup'):
            self.assertLessEqual(ios_session.STAGE_TIMEOUTS[name], 120)
        self.assertLessEqual(ios_session.HANDOFF_TIMEOUT, 30)

    def test_child_exit_without_done_names_its_last_stage(self):
        def work(child):
            ios_session.send_stage(child, 'archive')
            child.close()
        with self.assertRaisesRegex(ios_session.SessionError, 'failed in stage "archive"'):
            self.session(work, None)

    def test_stage_outside_a_session_does_nothing(self):
        ios_session.stage('archive')


class RetryTests(unittest.TestCase):
    def test_handoff_failure_retries_once(self):
        with patch.object(export, 'launch', side_effect=[ios_session.HandoffError('stuck', 'handoff'), None]) as launch, \
                patch.object(export, 'user_keychains', return_value=''), patch('builtins.print'):
            export.sign({}, 'log')
        self.assertEqual(launch.call_count, 2)

    def test_no_retry_after_the_child_started_or_with_a_keychain_left(self):
        with patch.object(export, 'launch', side_effect=ios_session.SessionError('stuck', 'archive')) as launch, \
                self.assertRaises(ios_session.SessionError):
            export.sign({}, 'log')
        self.assertEqual(launch.call_count, 1)
        with patch.object(export, 'launch', side_effect=ios_session.HandoffError('stuck', 'handoff')) as launch, \
                patch.object(export, 'user_keychains', return_value='"/tmp/x/sign.keychain-db"'), \
                self.assertRaises(ios_session.HandoffError):
            export.sign({}, 'log')
        self.assertEqual(launch.call_count, 1)
