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

## Building mobile releases

On a Happy Mac (Kirills-Mini, happy-mac-1, happy-mac-2), from the primary
checkout, use `scripts/mobile-release/mobile_release.py`. It does Step 0
(clean `main` at a fresh `origin/main`), the native version check, the build
and every verification, then prints `manifest.json` (file, sha256, version,
build, commit). Uploads stay with the App Store Connect / Google Play plugins.
How it works, what it reuses and the hotfix path: `docs/mobile-releases.md`.

```sh
# N = the store's highest build for that app (App Store Connect / Play) + 1
/usr/bin/python3 -B scripts/mobile-release/mobile_release.py ios --variant production --build N --push
/usr/bin/python3 -B scripts/mobile-release/mobile_release.py ios --variant preview --build N --profile <preview.mobileprovision>
/usr/bin/python3 -B scripts/mobile-release/mobile_release.py android --version-code N
# Several of them at once, from one commit:
/usr/bin/python3 -B scripts/mobile-release/mobile_release.py all --production N --push --preview N --profile <preview.mobileprovision> --version-code N
/usr/bin/python3 -B scripts/mobile-release/mobile_release.py clean
```

- iOS needs the **iOS signing** and **Mobile build config (shared)** secrets;
  Android needs **Android signing (Play upload key)** and **Mobile build config
  (shared)**. Secrets are never printed.
- Production commits `iOS: set production build N for <version>` and
  fast-forward pushes it (`--push`); it refuses unless main holds N-1 (or
  already N). A preview commits nothing.
- The commit is pinned at the start and each platform builds in its own
  checkout, so `origin/main` may move meanwhile; the pinned commit must still
  be on it at the end. The script never rebases or force-pushes.
- If the last check can't reach the remote, the finished build is kept: run
  `mobile_release.py confirm <folder>`. Never upload a build without a
  `manifest.json`.
- The two iOS variants run one after another (one signing session per
  account); Android builds beside them.
- Builds reuse `.context/mobile-release` from earlier releases. `--clean-build`
  uses nothing kept; `clean` keeps the caches, `clean --caches` deletes them.
- Then upload the manifest's `file` with the store plugin, watch processing,
  and run `clean`.
- Tests: `/usr/bin/python3 -B -m unittest discover -s scripts/mobile-release`
  and `... -s packages/happy-ios/scripts/export`.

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
