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
| **Form** | Email, code, create server, profile, waitlist, test sign-in | Header on the form top line, then fields, the status line, and the primary button directly under the last field or status line, with secondary text actions under the primary |
| **List** | Your servers, Connect your AI, Plugins | Compact header at the top; the list scrolls alone; the button stack pinned on the bottom line |
| **Status** | Connecting, waitlisted or banned, invite errors, the notifications ask, done | Art, title and body centred on the status line; the button stack on the bottom line |

**Letter** is a variant of Form, not a template: a centred title over left-aligned prose with a sign-off row, for a step where a person speaks (the waitlist's note from Kirill).

## 2. Anchor lines, not centring

Positions come from fixed lines measured from the safe area, never from centring whatever a step holds. Centring on content is what makes adjacent screens shift.

- **Hero line:** the art's top, the same y on every Hero screen. The first screen, the Cloud welcome and install desktop share it.
- **Form top line:** the form title's top, the same on every Form step: one value with the keyboard down and one with it up.
- **Status line:** the art's top on every Status screen.
- **Bottom line:** the bottom of the last control is the safe area's bottom plus one constant, the same on every template.
- Content that doesn't fit **scrolls**; the anchors stay.

## 3. Spacing

One table, read by every template on every platform. Change it here first, then in each platform's tokens.

| Gap | Value |
|---|---|
| Side padding / column max width | 24 / 440 |
| Art → title | 24 |
| Title → body | 12 |
| Body room kept | 2 lines, so short and long copy put the next thing in the same place |
| Body → first field or list | 32 (Form), 24 (List) |
| Field → field | 12 |
| Field → status line | 8 |
| Status line room | 1 line, always kept, empty or not |
| Status line or field → primary (Form) | 24 |
| Primary → secondary filled button | 12 |
| Primary → text action | 4 |
| Last action → bottom line | one constant for all templates |

## 4. Forms and the keyboard

1. The primary button sits directly under the field, or under its status line. It isn't pinned to the keyboard or to the bottom of the screen, so the gap never depends on the keyboard or on how many actions the step has.
2. Focus a field on arrival only when it's the step's one task (email, code). Don't focus it where people should read first (waitlist).
3. When the keyboard comes up, the form block moves **once**, on the keyboard's own duration and curve, until the field, its status line and the primary sit above the keyboard. Nothing else moves. Reserve room for the QuickType/AutoFill bar up front, so it appearing doesn't cause a second move.
4. The art never goes with the keyboard: it is part of the block and moves up with the title and words. When the block doesn't fit above the keyboard, the step scrolls so the field, its status line and the primary sit above it, and the art and title tuck under the bar. Hiding or fading the art made the title jump when the keyboard came or went (Kirill, 2026-12-15).
5. Anything that scrolls tucks under the top bar's glass, as chat detail's messages do: the bar's own material covers it. Never fade or mask the text itself (Kirill, 2026-12-06).
6. The return key runs the primary action when it's enabled.
7. Dragging the keyboard down follows the finger, and on release the block settles back where it rests.

## 5. Chrome

- Every step except the first of a flow has **Back** at the top left. Where Back does more than go back (Your servers and the waitlist sign out), the step's doc says so.
- Every step has **⋯ with Get help** at the top right, unless the step owns that slot (Your servers' + and ⋯ group). Onboarding's steps have no ✕: they are finished or skipped, never closed (Steve, 2026-12-14).
- Back, ⋯ and ✕ (where a flow has one) are the same glass circle, at the same size and inset, on every step, the first screen included. Extra bar actions go in the same glass group as ⋯.

## 6. Buttons

- A filled pill is 50 tall and `max(280, its label's width)` wide, centred in the column, never wider than the column. One rule on every step; no full-column variant.
- Disabled is the same pill, greyed. Loading swaps the label for a spinner. Neither changes the pill's size or place.
- Text actions (Skip for now, Change email, Resend) are centred under the primary.
- A footnote under the actions (the waitlist's "I'll email you…") belongs to the button stack and moves with it.

## 7. Fields

- One field component: 58 tall, one corner radius on every platform, the same fill on the gradient. It can have a fixed prefix (`@`) in the secondary colour, with the cursor after the prefix.
- The placeholder is the secondary colour at 50%.
- Input problems the person can fix by typing (format, taken name) go in the status line under the field. Toasts are for actions that failed (no network, the server refused).

## 8. Text

- Title and body use the slide styles (`startSlideTitle`, `startSlideBody` on iOS), centred; in the Letter variant only the body is left-aligned, the title stays centred.
- Server names: the display title in prose ("Acme"); the `@handle` in fields and status lines.

## 9. Art

- One art size per template: Hero 128 in a 136 slot; Form and Status 96.
- One scene per meaning: ticket = waitlist, robot = connecting, snail = waitlisted, lock = banned, llama = AI, owl = notifications.
- A scene plays once on arrival. Replaying it never moves anything.

## 10. Toasts

- A toast appears under the bar, over the content, and moves nothing. It may cover art, never the title or a field.

## 11. Common mistakes

1. **Centring on content.** Two adjacent steps with different content heights put their titles in different places. Use the anchor lines.
2. **Bottom-anchoring a Form's primary.** The gap to the field then depends on the keyboard and on how many actions there are; the email step had ~135 pt where the code step had ~37 pt.
3. **Adjacent steps with different numbers of actions in a bottom-anchored stack.** The primary moves.
4. **Status lines without kept room.** The first "Checking…" pushes the button down.
5. **Scrolling into a bare status bar.** Text shows through the status bar or the Dynamic Island with no bar material over it (chat detail's is the reference). Fading the text is not the fix.
6. **Art that fades out with the keyboard** and gives up its room, so the title jumps as the keyboard comes and goes. Keep it in the block and scroll instead.
7. **Per-screen layout flags** whose combinations nobody has seen together. Prefer a template.
8. **Rebuilding a shared control inside one screen** (⋯, pill, field) instead of using the shared one.
9. **Checking one phone.** Most of these break on the smallest phone or with large text.
10. **Two keyboard animations** (the keyboard's frame, then the accessory bar) instead of one.

## 12. Review checklist

Attach to any change that touches a full-screen step:

- [ ] The step uses one of the four templates (or the Letter variant), with no new layout flag.
- [ ] Screenshots of the step and its neighbours, with the keyboard down and up, on the largest current phone and on the smallest supported one (iPhone SE / a 360 dp Android phone), light and dark. Adjacent steps line up: back, ⋯, title top, primary.
- [ ] With large text, nothing is clipped. What doesn't fit scrolls, and tucks under the bar as in chat detail.
- [ ] With the keyboard up, the field, its status line and the primary are visible together, and it took one animation to get there.
- [ ] The pill follows the width rule; the field is the shared component; ⋯ / Back are the shared glass controls.
- [ ] The same step on the other platforms says the same words in the same places, or the difference is written down.
