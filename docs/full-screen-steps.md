# Full-screen steps: layout rules (all platforms)

A full-screen step is a screen drawn on the Grain Gradient with no app chrome but its bar: the first screen, install desktop, Happy Cloud's welcome and sign-in steps, the waitlist, Your servers, Create your server and profile, Connecting, invite and server-access screens, onboarding's steps, and desktop migration. These rules apply to iOS, Android and desktop alike. Each platform's mapping from these rules to its code lives with that platform:

- iOS: [packages/happy-ios/docs/FULL-SCREEN-STEPS.md](../packages/happy-ios/docs/FULL-SCREEN-STEPS.md)
- Android: `packages/happy-android` (`CloudFrame` in `ui/connection/CloudScreens.kt`, `StartScreen`); mapping doc to come
- Desktop: to come

The goal is that a person going through the flow never sees a control jump. Moving between two adjacent steps of the same template, the back button, ⋯, the title's top and the primary button stay where they were.

## 1. Four templates, no others

Every full-screen step is one of these. A new screen picks a template; it doesn't add a per-screen flag.

| Template | Use for | Layout |
|---|---|---|
| **Hero** | First screen, Cloud welcome, install desktop, migration | Art and title on the hero line, the button stack on the bottom line, the words between |
| **Form** | Email, code, create server, profile, waitlist (its Letter variant), test sign-in | Header on the form top line, then fields, the status line, and the primary button directly under the last field or status line, with secondary text actions under the primary |
| **List** | Your servers, Connect your AI, Plugins, Invite your team, Add a card, Add credit | Compact header at the top; the list scrolls alone; the button stack pinned on the bottom line |
| **Status** | Connecting, the emoji match, waitlisted or banned, invite errors, the notifications ask, done | Art and title on the status line, the body under them; the button stack on the bottom line |

**Letter** is a variant of Form, not a template: a centred title over left-aligned prose with a sign-off row, for a step where a person speaks (the waitlist's note from Kirill).

- **On phones** its art and title are on the hero line and, the Letter's one exception to a Form's button, its primary is on the bottom line while the keyboard is down, and 16 above the keyboard while it is up (Kirill, 2026-12-06). Joined, the ways to reach him (Email me, X, Discord) stand between the field and the primary, at least 24 above it. Their room is kept in both states, so joining moves nothing.
- **On desktop** the primary stays right under the field's status line, with that group under the primary. Joining moves nothing there either.

## 2. Anchor lines, not centring

Positions come from fixed lines measured from the safe area, never from centring whatever a step holds. Centring on content is what makes adjacent screens shift.

- **Hero line:** the art's top, the same y on every Hero screen. The first screen, the Cloud welcome and install desktop share it.
  - A Hero whose words end 16 or more above its buttons stays exactly on it.
  - One whose words don't fit rises only as far as it needs to keep that 16, never past the bar, and only then scrolls.
- **Form top line:** the form title's top, the same on every Form step: one value with the keyboard down and one with it up.
- **Status line:** the art's top on every Status screen. On phones it is the hero line: the same art top and title top as a Hero, rising the same way when it doesn't fit. Desktop has its own, 40% down the window.
- **Bottom line:** where the last control ends, the same on every template. On phones it is 16 above the safe area (iOS counts at least 16 of safe area, so a phone with a home button ends 32 above the edge).
- Content that doesn't fit **scrolls**; the anchors stay.

## 3. Spacing

One table, read by every template on every platform. Change it here first, then in each platform's tokens.

| Gap | Value |
|---|---|
| Side padding / column max width | 24 / 440 |
| Art → title | 24; 16 in a short window on a phone (section 9) |
| Caption or button under a picture → title | 24 from the foot of its words, not of its touch box. The title stays on its line; the picture reaches up |
| Title → body | 12 |
| Body room kept | 2 lines, so short and long copy put the next thing in the same place |
| Body → first field or list | 32 (Form), 24 (List) |
| Field → field | 12 |
| Field → status line | 8 |
| Status line room | 1 line, always kept, empty or not |
| Status line or field → primary (Form) | 24 |
| Primary → secondary filled button | 12 |
| Primary → text action | 4 |
| End of a list, scrolled all the way → button stack | 16 |
| Last action → safe area | 16 on phones (the bottom line, section 2) |

## 4. Forms and the keyboard

1. The primary button sits directly under the field, or under its status line. It isn't pinned to the keyboard or to the bottom of the screen, so the gap never depends on the keyboard or on how many actions the step has.
2. Focus a field on arrival only when it's the step's one task (email, code). Don't focus it where people should read first (waitlist).
3. When the keyboard comes up, the form block moves **once**, on the keyboard's own duration and curve, until the field, its status line and the primary sit above the keyboard. The words and the button move together, in the same frames. Nothing else moves. Reserve room for the QuickType/AutoFill bar up front, so it appearing doesn't cause a second move.
4. The art never goes with the keyboard: it is part of the block and moves up with the title and words. When the block doesn't fit above the keyboard, the step scrolls so the field, its status line and the primary sit above it, and the art and title tuck under the bar. Hiding or fading the art made the title jump when the keyboard came or went (Kirill, 2026-12-15).
5. Anything that scrolls tucks under the top bar's glass, as chat detail's messages do: the bar's own material covers it. Never fade or mask the text itself (Kirill, 2026-12-06).
6. A List runs on under its pinned buttons and fades at the foot.
   - On phones the fade starts above the button and is 90% gone at the screen's foot, so faint words beside the button are by design (Kirill, 2026-12-15). Where a text action stands under the pill, what scrolls is gone before it (Kirill, 2026-12-24).
   - Desktop scrolls between the words and the actions, fading through 16.
   - At the end of the scroll the last row rests 16 above the button stack.
7. The return key runs the primary action when it's enabled.
8. Dragging the keyboard down follows the finger, and on release the block settles back where it rests.

## 5. Chrome

- Every step except the first of a flow has **Back** at the top left. Where Back does more than go back (Your servers and the waitlist sign out), the step's doc says so.
- Every step has **⋯ with Get help** at the top right, unless the step owns that slot (Your servers' + and ⋯ group). Onboarding's steps have no ✕: they are finished or skipped, never closed (Steve, 2026-12-14).
- Back, ⋯ and ✕ (where a flow has one) are the same glass circle, at the same size and inset, on every step, the first screen included. Extra bar actions go in the same glass group as ⋯.

## 6. Buttons

- A filled pill is 50 tall and `max(280, its label's width)` wide, centred in the column, never wider than the column. One rule on every step; no full-column variant.
- Disabled is the same pill, greyed. Loading swaps the label for a spinner. Neither changes the pill's size or place.
- A button's room is kept for the longest label it will show, so a new label never resizes it or moves what is beside or under it.
- Text actions (Skip for now, Change email, Resend) are centred under the primary.
- The emoji match's two answers stand side by side at equal widths, Don't match first and Match last, on the bottom line on phones.
- A footnote under the actions (the waitlist's "I'll email you…") belongs to the button stack and moves with it.

## 7. Fields

- One field component: 58 tall, one corner radius on every platform, the same fill on the gradient. It can have a fixed prefix (`@`) in the secondary colour, with the cursor after the prefix.
- The placeholder is the secondary colour at 50%.
- Input problems the person can fix by typing (format, taken name) go in the status line under the field. Toasts are for actions that failed (no network, the server refused).

## 8. Text

- Title and body use the slide styles (`startSlideTitle`, `startSlideBody` on iOS), centred; in the Letter variant only the body is left-aligned, the title stays centred.
- Server names: the display title in prose ("Acme"); the `@handle` in fields and status lines.

## 9. Art

- On phones and tablets one art size on every template: 96 on phones, 128 on tablets. On desktop 160 on a Hero, 96 on a Form and a Status. The mark never moves or changes size between the first screens (Kirill, 2026-12-13).
- In a short window on a phone (under 600 tall) every Hero's art is 56, 16 over its title.
- One scene per meaning: ticket = waitlist, robot = connecting, snail = waitlisted, lock = banned, llama = AI, owl = notifications.
- A scene plays once on arrival. Replaying it never moves anything.

## 10. Cards on a step

- Every card on a step has corners of 20, the onboarding chat's cards' own: an account, a provider or plugin row, the perks.

## 11. Toasts

- A toast appears under the bar, over the content, and moves nothing. It may cover art, never the title or a field.

## 12. Common mistakes

1. **Centring on content.** Two adjacent steps with different content heights put their titles in different places. Use the anchor lines.
2. **Bottom-anchoring a Form's primary** (the Letter on phones aside, section 1). The gap to the field then depends on the keyboard and on how many actions there are; the email step had ~135 pt where the code step had ~37 pt.
3. **Adjacent steps with different numbers of actions in a bottom-anchored stack.** The primary moves.
4. **Status lines without kept room.** The first "Checking…" pushes the button down.
5. **Scrolling into a bare status bar.** Text shows through the status bar or the Dynamic Island with no bar material over it (chat detail's is the reference). Fading the text is not the fix.
6. **Art that fades out with the keyboard** and gives up its room, so the title jumps as the keyboard comes and goes. Keep it in the block and scroll instead.
7. **Per-screen layout flags** whose combinations nobody has seen together. Prefer a template.
8. **Rebuilding a shared control inside one screen** (⋯, pill, field) instead of using the shared one.
9. **Checking one phone.** Most of these break on the smallest phone or with large text.
10. **Two keyboard animations** (the keyboard's frame, then the accessory bar) instead of one.

## 13. Review checklist

Attach to any change that touches a full-screen step:

- [ ] The step uses one of the four templates (or the Letter variant), with no new layout flag.
- [ ] Screenshots of the step and its neighbours, with the keyboard down and up, on the largest current phone and on the smallest supported one (iPhone SE / a 360 dp Android phone), light and dark. Adjacent steps line up: back, ⋯, title top, primary.
- [ ] With large text, nothing is clipped. What doesn't fit scrolls, and tucks under the bar as in chat detail.
- [ ] With the keyboard up, the field, its status line and the primary are visible together, and it took one animation to get there.
- [ ] The pill follows the width rule; the field is the shared component; ⋯ / Back are the shared glass controls.
- [ ] The same step on the other platforms says the same words in the same places, or the difference is written down.
