#!/usr/bin/env python3
"""The mutation proof of the connect flow's tests: each break below is made
in the source, the tests built and run, and the source put back.

    cloud-flow-mutations.py DESTINATION [--seeds N] [--only NAME ...] [--derived PATH]

DESTINATION is xcodebuild's (`id=<simulator udid>`). For each mutation the
randomized test (`CloudFlowRandomTests`) runs seeds 1...N (default 40) and
must fail; the named tests it lists must fail too. Prints a Markdown table:
the mutation, the first seed that caught it (or "missed"), and each named
test's outcome. Not part of the normal suite: a full run takes about an hour.
Run it from a clean tree; it restores every file it changed, even when
interrupted.
"""
import argparse
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DRIVER = 'Sources/HappyUI/Screens/CloudFlowDriver.swift'
SCREENS = 'Sources/HappyUI/Screens/CloudServersScreen.swift'
RUNNER = 'Sources/HappyCore/CloudFlow/CloudFlowRunner.swift'
TESTS = 'HappyUIKitTests/CloudFlowDriverTests/'

# name, what it breaks, file, the text, what it becomes, the named tests that must catch it.
MUTATIONS = [
    ('open-deleted', 'the server is never really opened', DRIVER,
     'try await Self.unhurried { try await CloudScreens.open(id, context: context, from: top) }',
     'CloudScreens.finish(from: top, opened: false)', []),
    ('held-answer-dropped', 'an answer held under a cover is dropped as it is released', RUNNER,
     '            held.removeFirst()\n            take(event, why: why)',
     '            held.removeFirst()\n            _ = (event, why)',
     ['testTheSameAccountSigningInAgainKeepsItsScreensAndWhatWasHeld']),
    ('ticket-answered-twice', 'the limit and the work both answer a ticket', RUNNER,
     '            guard !once.done else { return }\n            once.done = true',
     '            once.done = true', []),
    ('keep-written-while-covered', 'a keep or enter stores without waiting for the cover to go', DRIVER,
     '            try await writing(for: ticket)\n            do {\n                return try await store { [weak self] in\n'
     '                    guard let self, try mayAct(for: ticket) else { throw Covered() }',
     '            do {\n                return try await store { [weak self] in\n                    _ = self',
     ['testAKeepWritesNothingOnceItsAnswerIsNoLongerAwaited']),
    ('kept-access-applied-early', "a kept server's access is applied as it is read, before the answer is taken (finding 4)", DRIVER,
     'readAccess(kept)', 'access(kept)', []),
    ('back-for-replaced-step', 'Back is told for a sign-in step a replace took off (finding 1)', DRIVER,
     ',\n                  navigation.viewControllers[(at + 1)...].allSatisfy({ $0 is CloudSignInStep }) {', ' {',
     ['testAnotherEmailSignedInFromAScannedInviteEntersTheServer']),
    ('stale-enter-pushes-profile', 'Create your profile is pushed for an enter no longer awaited (finding 2)', SCREENS,
     'guard try mayAct() else {', 'guard try mayAct() || true else {',
     ['testAnEnterThatRanOutWhileTheNameWasReadPutsUpNoProfile']),
    ('cover-never-released', "the scanner's cover is never let go (finding 3)", SCREENS,
     'CloudScreens.covers -= 1', 'CloudScreens.covers -= 0', []),
    ('store-check-skipped', 'the store is not checked again right before it stores (finding 5)', DRIVER,
     '                    guard let self, try mayAct(for: ticket) else { throw Covered() }', '                    _ = self',
     ['testAKeepWritesNothingOnceItsAnswerIsNoLongerAwaited']),
    ('checking-with-nobody', 'the name form says Checking with nobody to ask (finding 6)', SCREENS,
     '                else {\n                    self?.say("")\n                    return', '                else {\n                    return',
     ['HappyUIKitTests/CloudNameCheckTests/testANameWithNobodyToAskIsNeverLeftChecking']),
    ('made-here-kept', "what one account made counts as made for the next (finding 7)", DRIVER,
     '        // What the last account made here, it made: another\'s tap on it is a join.\n        madeHere = []\n', '',
     ['testAnotherMemberOpeningAServerMadeHereIsAJoin']),
    ('same-account-is-another', 'the same account signing in again starts the flow again', SCREENS,
     'account.isSameAccount(as: oldValue)', 'false',
     ['testTheSameAccountSigningInAgainKeepsItsScreensAndWhatWasHeld']),
    ('old-session-refusal-not-asked-again', "a call the old session was refused answers expired", DRIVER,
     '                guard now !== account else { throw CloudAccountError.signInRequired }',
     '                guard now === nil else { throw CloudAccountError.signInRequired }',
     ['testACallTheOldSessionWasRefusedIsAskedAgainUnderTheNewOne']),
    ('held-expired-given', 'an expired held from before the same sign-in is given to the flow', RUNNER,
     '                guard let effect = asking[ticket], !effect.ranOut, work != nil else {',
     '                guard let effect = asking[ticket], !effect.ranOut, work == nil else {',
     ['testAnExpiredHeldFromBeforeTheSameAccountsSignInIsAskedAgain']),
    ('held-expired-past-limit-given', 'an expired that cannot be asked again is given as expired', RUNNER,
     '                    held.append((.answer(ticket, .failed), why))', '                    held.append((event, why))',
     ['testAHeldExpiredThatCannotBeAskedAgainIsFailedNeverExpired']),
    ('acting-session-kept-old', "the flow keeps acting as the old session after the same account signed in again", DRIVER,
     '        if acting === old { acting = CloudScreens.account }\n', '',
     ['testBackAfterTheSameAccountSignedInAgainSignsItOut']),
    ('another-account-is-same', 'any new session is taken for the same account, before its identity is checked', SCREENS,
     'guard let now = self.account, now !== account, now.isSameAccount(as: account) else { return account }',
     'guard let now = self.account, now !== account else { return account }',
     ['testAnotherAccountsSignInNeverAsksTheOldAccountsCallAgain']),
    ('invite-connecting-not-asked-again', "an invite's Connecting signs out on the old session's refusal", SCREENS,
     'catch CloudAccountError.signInRequired where CloudScreens.session(for: account) !== account {',
     'catch CloudAccountError.signInRequired where false {',
     ['testAnInvitesConnectingAsksAgainUnderTheSameAccountsNewSession']),
]


def xcodebuild(action, destination, derived, extra, env=None):
    command = ['xcodebuild', action, '-project', 'Happy.xcodeproj', '-scheme', 'Happy', '-configuration', 'Debug',
               '-destination', destination, '-derivedDataPath', derived, *extra]
    return subprocess.run(command, cwd=ROOT, capture_output=True, text=True, env=env)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('destination')
    parser.add_argument('--seeds', type=int, default=40)
    parser.add_argument('--only', nargs='*')
    parser.add_argument('--derived', default=str(ROOT / '../../.context/mutations'))
    args = parser.parse_args()
    rows = []
    for name, what, path, old, new, named in MUTATIONS:
        if args.only and name not in args.only:
            continue
        file = ROOT / path
        source = file.read_text()
        if source.count(old) != 1:
            raise SystemExit(f'{name}: the text to break is in {path} {source.count(old)} times, not once')
        try:
            file.write_text(source.replace(old, new))
            built = xcodebuild('build-for-testing', args.destination, args.derived, [])
            if built.returncode != 0:
                errors = sorted(set(re.findall(r'error: .*', built.stdout)))[:3]
                rows.append((name, what, 'did not build: ' + '; '.join(errors), ''))
                print(rows[-1], flush=True)
                continue
            env = dict(os.environ, TEST_RUNNER_CLOUD_FLOW_SEEDS=str(args.seeds))
            run = xcodebuild('test-without-building', args.destination, args.derived,
                             ['-only-testing:HappyUIKitTests/CloudFlowRandomTests'], env)
            caught = re.search(r'^seed (\d+): (.*)$', run.stdout, re.M)
            random = f'seed {caught.group(1)}: {caught.group(2)[:120]}' if caught else (
                'missed' if run.returncode == 0 else 'failed without a seed (see log)')
            outcomes = []
            for test in named:
                target = test if '/' in test else TESTS + test
                one = xcodebuild('test-without-building', args.destination, args.derived, [f'-only-testing:{target}'])
                outcomes.append(f"{test.split('/')[-1]}: {'fails' if one.returncode != 0 else 'PASSES'}")
            rows.append((name, what, random, '; '.join(outcomes)))
            print(rows[-1], flush=True)
        finally:
            file.write_text(source)
    print('\n| mutation | what it breaks | randomized test | named tests |\n| --- | --- | --- | --- |')
    for row in rows:
        print('| ' + ' | '.join(cell.replace('|', '/') for cell in row) + ' |')


if __name__ == '__main__':
    sys.exit(main())
