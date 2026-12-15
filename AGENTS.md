# Agent Workflow

## Scratch files and test connections

- Never write to `/tmp`. It is often memory-backed and can exhaust shared
  memory. Create a fresh directory per run on disk under the workspace's
  ignored `.context/`, export `TMPDIR`, `TEMP` and `TMP` to it for children,
  and remove it on exit, including failures. Node tests can load
  `scripts/test-scratch.mjs` before importing fixtures or starting workers.
- Use loopback TCP for local test connections. Avoid Unix-domain sockets in
  tests and helpers, including implicit database, Docker and tool defaults.
  Bind `127.0.0.1` on port `0` where possible, pass the assigned address to
  clients, wait for readiness and shut down only this run's services.
  Keep production defaults and security controls intact.

## Releasing anything

Every release goes through the `release` skill: `.agents/skills/release/SKILL.md`.
Read it in full before native release builds, store submissions, CLI
publishes, or dispatching a release workflow. The former Expo/EAS app and
OTA scripts have been removed; mobile clients are native iOS and Android.

The rule the skill opens with is the one that is never skipped: **release from
a local `main` that is exactly `origin/main`, checked against a fetch made right
then, with a clean tree.** Not from a worktree. Not from a branch. Not from a
`main` that is ahead or behind. Perform these checks before every release.

The only exception is one the user asks for by name in the current
conversation. A standing instruction from an earlier session is not that, and
neither is your own judgement that it is probably fine. When they do ask, the
skill says how: show what `main` commits the release will lack, get a yes,
and say it was off-main in the report.

Why: an OTA channel serves whatever was published last, not whatever is on
`main`. On 2026-09-20 a preview OTA from a stale worktree silently rolled four
shipped fixes off every preview phone for hours. Git looked fine the whole time.

## GitHub Actions

Never create or add GitHub Actions workflows, or add automatic triggers
(`push`, `pull_request`, `schedule`) to existing ones, without an explicit user
instruction. Actions minutes cost real money.

## Sync To Main

When the user says `sync to main` or `synt to main`, they mean:

1. Fetch `origin/main`.
2. Rebase the current branch on `origin/main`.
3. Push the current HEAD directly to `main` with a normal push, for example:
   `git push origin HEAD:main`

Do not force push for this workflow.
