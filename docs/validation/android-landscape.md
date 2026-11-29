# Android phone landscape layout

Base: `93fe60e59e3e4e21e902c397b6e63cd8fec378e5`.

The native phone drawer used the portrait card stack in landscape: opening it
translated and scaled the conversation outside the display. Its separate title
and new-session row also consumed much of the short viewport. Device detection
was already orientation independent; this was not a phone/tablet misclassification.

Landscape now overlays the drawer, clears the conversation transform, and puts
the existing new-session action beside the sidebar title. The native host stays
mounted through rotation. The button label can truncate at larger font sizes;
the close action retains its touch target. Drawer width accounts for horizontal
safe areas and preserves an outside dismiss edge. Landscape shares bottom safe
area padding across the rail and list once.

Native orientation checks both window and screen dimensions. A portrait window
shortened by the keyboard must not switch the home/conversation into landscape.
Web continues to use viewport dimensions.

| Case | Acceptance | Evidence |
| --- | --- | --- |
| LAND-01 | Landscape drawer overlays; existing new-session and close remain usable; more list height | API36 native components; first row moves from y596 to y421 at 2.625 DPR, gaining 66.7dp; close/new targets at least 44dp |
| LAND-02 | Open drawer survives portrait/landscape rotation; edited draft and nonzero conversation scroll survive | Native fixture with actual drawer, CardStackScene and MessageComposer; unique edited draft and identical message bounds before/after |
| LAND-03 | List end, rail and footer remain reachable; narrow landscape keeps close inside safe bounds | Native scrolling to conversation 20; 320×240dp/fontScale2 new and close actions fit and close responds |
| LAND-04 | Portrait keyboard does not trigger landscape; desktop and tablet drawer contracts remain | Orientation, navigator and existing sidebar regression tests |

129 targeted tests pass, including the seven machine-readable OTA runtime checks.
New orientation, overlay and horizontal-inset regressions failed before the fixes.
Full TypeScript checking passes after restoring the normal Expo entry and generated
router declarations. Independent code and native evidence reviews are recorded in
the task's private delivery receipt.

Native evidence uses an independent, disposable API36 emulator and the existing
development shell. SidebarNavigator, SidebarView, CardStackScene, session rows,
themes, MessageComposer and keyboard are real; sessions and route callbacks are
synthetic. No production account, server, model submission or user attachment is
part of the fixture. English labels also exercise longer text than the supplied
Chinese screenshot. An initial missed tap and an unsuccessful swipe over the
input are excluded from passing evidence.

Screenshots and the continuous native MP4 are delivered privately in the task
conversation. They are not published as PR attachments. These checks do not claim
full authenticated App, physical-phone, iOS or deployed-update acceptance. OTA
publication and actual device loading are separate results; no native dependency,
permission or runtime change is required.
