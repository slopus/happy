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
- `read(answer)` replaces the gates. Serialize reads and skip responses. Keep the last answer on read failure. Reconcile on open, read and stack changes. Use server order after platform filtering. Phones pass over computer and payment steps, and the mobileApp step while it doesn't block once the phone's notification permission is decided (allowed or turned off: there is nothing to ask). Phones add their own Continue on your computer last only while the person has no desktop: `desktopHandoff.desktop` (Happy Desktop signed in to this server), else, from a server that doesn't send it, the computer gate's `data.own`. Ignore retired steps. A blocking gate always counts, including unknown gates. Otherwise offer known open gates with `canComplete`. Provider permissions only choose storage and team-only rows.
- Keep the current gate pinned through reads, even once done. `leave(id)` advances only the current walking gate. Mark it passed and choose the first unpassed available gate, falling back to any blocker. A finished response offers no new steps. There is no way back to an earlier step: no Back button, and a platform's system back acts as `exit`. Ignore taps outside Walking.
- `exit` (the bar's ✕) always closes the walk onto the server's home and never leaves the server: dismiss, drop the pin, clear the join and defer optional steps for this session. When a step blocked at that moment, the flow is also `closed`: nothing shows over home until the next `opened`. Otherwise a later blocker resumes the walk as soon as it is read. On iOS the steps have no ✕ (Steve, 2026-12-14): `exit` comes only from Continue setup on your computer's way past it.
- `settled` drops the cover once the next screen is in place or after a bounded initial wait (3 seconds, or 6 while no gates are read). While finishing a join without a walk, keep the cover until the answer. When finishing a walk, hold its last step.

## Effect and answer

`Complete(ticket)` sends `POST /v0/onboarding/complete` once and refreshes the gates afterward. Allocate increasing tickets starting at 1. Complete when a walk ends or a join has no steps, even if already finished. With no walk or join and only off-platform steps left, complete quietly once if unfinished and no ticket has been issued. A legacy server without gates never receives Complete.

Answer within 10 seconds with `completed(ticket, agent?)`. Only Finishing with that ticket accepts the answer. Quiet and stale answers do nothing. Use `landingAgentId` only for `landOn: "chief"`. Home, refusal, cancellation, failure and timeout all answer without an agent. Clear the join and pin, then reconcile any new steps on return home.

## First-owner Cloud chat

The [connect flow](../packages/happy-cloud-flow/README.md) can provision a first server after an ordinary Cloud sign-in. Invitations, existing sessions, adding a server from the list and waitlist reservations retain their original flows. The server saves the profile and chooses the assignment.

A recognized top-level `chatFirst` on a gate-free read has a positive integer `version`, `model` in `fable`, `deepseek`, `astra_6_3` and `prompt` in `ask`, `show`. Top-level `finished` can be true while `person.finished` is false. For an unblocked owner with no handoff or an idle handoff, cover home, finish once with the current `sessionBinding` when present, and open the returned Chief. Omit `chiefIntro`, model and prompt from the request. No phone pairing step or intro is needed. A finished owner with a started Chief has nothing to replay. If the first turn is still owed (`steps.chiefOfStaff.started` is false), recover through the idempotent completion even with a completed handoff. A pending, waiting, required or transferred handoff keeps its existing rules.

When a reply is lost, reread under the same sign-in before retrying. Only a successful completion response supplies the optional analytics properties. Session replacement invalidates pending work and stale tickets cannot land a conversation.

## Shared tests

Replay each scenario in [vectors.json](onboarding-flow/vectors.json) independently from `start`. Split events and screens on `:`. `opened` defaults both flags to false, `opened:join` sets joined, `opened:profiled` sets both. `read:steps` gives open optional profile then inference, `read:block` gives required blocking profile. Both allow completion. `empty` and `finished` have zero gates and differ in the finished bit. `legacy` has no gates field. `chat` is a first owner with no gates, an idle handoff and an unfinished person. `started` is the same owner after completion. Compare screen and cover after each event. Missing `gate` means no pin, missing `complete` means no effect.

From `packages/happy-android`, run `./gradlew :app:testDebugUnitTest --tests '*OnboardingVectorsTest' --rerun` to replay. Set `UPDATE_ONBOARDING_VECTORS=1` to regenerate and review the diff.
