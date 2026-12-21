# Happy Cloud onboarding

Keep one flow per signed-in connection, including while another account is open. Apply `step(flow, event) → (flow, optional Complete)` serially. Start away, uncovered, with no gates read, no steps passed, no pending join or deferral, not closed, zero tickets and `other` on top. A cached server answer can seed the gates before opening.

```mermaid
stateDiagram-v2
    [*] --> Away
    Away --> Walking: step available over home or restored walk, unless closed
    Walking --> Walking: continue, skip or read
    Walking --> Away: exit (✕), blocked or not
    Walking --> Finishing: last step left
    Away --> Finishing: joined with no steps
    Away --> Away: quiet completion
    Finishing --> Landing: matching answer names chief
    Finishing --> Away: home, refusal, error or timeout
    Landing --> Away: landed
```

## Events and rules

- `opened(joined, profiled)` records a join on this connection and counts a profile saved during sign-in as passed. Opening clears `closed`, so a step that still blocks shows again, and one resolved elsewhere stays resolved. Platforms also send `opened` when the app returns to the foreground while the flow is `closed`. Cover home on opening for a pending join or a known step to show. Phones also keep a per-connection mark while a walk is under way (iOS `OnboardingCache.walking`, Android `CloudOnboardingMarks.walking`; set while walking or finishing, cleared on landing or once a read leaves nothing to walk) and open with `resumed`: before any gates are read, home is covered from its first frame instead of being glimpsed before the step (Steve, 2026-12-15). Read gates decide over the mark; the cover's bounded wait is 6 seconds while nothing is read.
- `shown(home | walk | other)` reports the top of the stack. Report `other` on detach. Open walks over home, adopt restored walks and remove obsolete ones. Leave other screens undisturbed. Keep Landing until the walk or home is on top, then replace the walk or push the conversation and send `landed`.
- `read(answer)` replaces the gates. Serialize reads and skip responses. Keep the last answer on read failure. Reconcile on open, read and stack changes. Use server order after platform filtering. Phones pass over computer and payment steps, and the mobileApp step, which a phone completes by reporting itself (`PUT /v0/environment`) as it signs in. They pass over the notifications step while it doesn't block once the phone's notification permission is decided (allowed or turned off: there is nothing to ask). Phones add their own Continue on your computer last only while the person has no desktop: `desktopHandoff.desktop` (Happy Desktop signed in to this server), else, from a server that doesn't send it, the computer gate's `data.own`. Ignore retired steps. A blocking gate always counts, including unknown gates. Otherwise offer known open gates with `canComplete`. Provider permissions only choose storage and team-only rows.
- Keep the current gate pinned through reads, even once done. `leave(id)` advances only the current walking gate. Mark it passed and choose the first unpassed available gate, falling back to any blocker. A finished response offers no new steps. There is no way back to an earlier step: no Back button, and a platform's system back acts as `exit`. Ignore taps outside Walking.
- `exit` (the bar's ✕) always closes the walk onto the server's home and never leaves the server: dismiss, drop the pin, clear the join and defer optional steps for this session. When a step blocked at that moment, the flow is also `closed`: nothing shows over home until the next `opened`. Otherwise a later blocker resumes the walk as soon as it is read. On iOS the steps have no ✕ (Steve, 2026-12-14): `exit` comes only from Continue setup on your computer's way past it.
- `settled` drops the cover once the next screen is in place or after a bounded initial wait (3 seconds, or 6 while no gates are read). While finishing a join without a walk, keep the cover until the answer. When finishing a walk, hold its last step.
- A server whose onboarding chat was just completed while this phone showed it, here or on another device, opens with `chatted` (iOS `OnboardingPresenter.chatted`, Android `opened(chatted)`): home stays under the chat's gradient from its first frame until the Chief of Staff's conversation is pushed under it, and the cover then fades (Kirill, 2026-12-19). Only a step takes the cover off before the landing; `settled` doesn't. The chat's end finishes onboarding on the server, so `desktopHandoff.state` reads `complete` and the client has nothing to complete; the server leaves the Chief of Staff's first prompt to the client all the same. Where the Chief of Staff's first prompt is owed, it is sent at once with no intro page between; a failure shows the intro with its Start. The cover goes after 10 seconds whatever happens (Android `unchat`).

## Effect and answer

`Complete(ticket)` sends `POST /v0/onboarding/complete` once and refreshes the gates afterward. Allocate increasing tickets starting at 1. Complete when a walk ends or a join has no steps, even if already finished. With no walk or join and only off-platform steps left, complete quietly once if unfinished and no ticket has been issued. A legacy server without gates never receives Complete.

Answer within 10 seconds with `completed(ticket, agent?)`. Only Finishing with that ticket accepts the answer. Quiet and stale answers do nothing. Use `landingAgentId` only for `landOn: "chief"`. Home, refusal, cancellation, failure and timeout all answer without an agent. Clear the join and pin, then reconcile any new steps on return home.

## Shared tests

Replay each scenario in [vectors.json](onboarding-flow/vectors.json) independently from `start`. Split events and screens on `:`. `opened` defaults both flags to false, `opened:join` sets joined, `opened:profiled` sets both. `read:steps` gives open optional profile then inference, `read:block` gives required blocking profile. Both allow completion. `empty` and `finished` have zero gates and differ in the finished bit. `legacy` has no gates field. Compare screen and cover after each event. Missing `gate` means no pin, missing `complete` means no effect.

From `packages/happy-android`, run `./gradlew :app:testDebugUnitTest --tests '*OnboardingVectorsTest' --rerun` to replay. Set `UPDATE_ONBOARDING_VECTORS=1` to regenerate and review the diff.
