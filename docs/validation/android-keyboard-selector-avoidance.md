# Android selector keyboard avoidance

## Reproduction and cause

With the Android composer keyboard visible, opening a model or permission
selector could make the sheet move up and down indefinitely. Opening the same
selector after hiding the keyboard remained stable.

The fullscreen translucent native Modal and the activity keyboard events used
different coordinate spaces. React Native's height-based KeyboardAvoidingView
continued to compute overlap from a keyboard-hide event with zero height. Its
own layout changes then alternated between two heights, producing a feedback
loop even though the keyboard was already hidden.

## Change

NativeComposerSelectorSheet now uses an ordinary flex root on Android and
reuses useKeyboardHeight to set bottom padding from keyboard show/hide events.
Hiding the keyboard explicitly clears that padding. This keeps the selector's
search and results above the keyboard without feeding layout measurements
back into the avoidance calculation. iOS retains its existing padding-based
KeyboardAvoidingView.

Simply removing Android keyboard avoidance was rejected: it stopped the
oscillation but allowed the keyboard to cover search results. BaseModal did
not reproduce the persistent loop in the control case and was not changed.

## Verification before publication

| Case | Result |
| --- | --- |
| Composer keyboard open, then model selector, observe about 20 seconds | Stable |
| Composer keyboard open, then permission selector, observe about 20 seconds | Stable |
| Focus selector search and filter the last model | Search and result above keyboard |
| Select result, return to settings, explicitly close | Selection retained |
| Reopen unfiltered, scroll to last row, select another model | Passed |
| Explicitly close and return to composer | Draft retained |

The original defect was reproduced in the complete production App on an
Android API 36 emulator. Candidate interaction checks used the real selectors
in a runtime-24 development shell with a synthetic 28-model catalog. The
candidate did not send model requests or use an account. A comparison video
was delivered privately in the task conversation; mobile playback has not
been confirmed.

Automated validation: 97 relevant tests, all 674 App test files / 6629 tests,
TypeScript, and 7 OTA runtime-contract tests passed. Independent code and
interaction-evidence reviews passed for the exact candidate diff.

Formal OTA loading, complete production-App candidate verification, and the
user's physical phone require separate post-publication evidence. These
pre-publication checks do not establish those results. iOS, rotation, enlarged
fonts, and other Android configurations were not exercised.
