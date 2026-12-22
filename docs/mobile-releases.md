# Building mobile store releases

`scripts/mobile-release/mobile_release.py` builds and verifies the signed iOS and
Android store artifacts on a Happy Mac. It never uploads. The commands are in the
root [AGENTS.md](../AGENTS.md), "Building mobile releases"; this page says how it
works, what it keeps between builds and what to do when something fails.

## One commit, separate checkouts

1. **Pin.** Step 0 puts the primary checkout on clean `main` at a freshly fetched
   `origin/main` and checks the native version. For production it then commits and
   pushes the build number. If `main` moves before that push lands, Step 0 starts
   over from the new `main`, up to three times in all. Nothing is rebased or
   force-pushed. The resulting commit is the pinned one.
2. **Build.** Each platform builds in its own clone of that commit, a *lane*. Other
   builds, and new commits on `main`, don't touch it.
3. **Check.** Afterwards the lane must still be exactly the pinned commit with no
   changes, the artifact must pass every signature, version and symbol check, and
   the pinned commit must be in a freshly fetched `origin/main`. It need not be the
   newest commit there: the release holds what `main` was when it was pinned.
4. **Manifest.** Only then is `manifest.json` written. Upload nothing without one.

Git commands that fail on the network (5xx, timeouts, resets) are tried six times
over about two minutes. If the last check still can't reach the remote, the finished
build stays on disk as `unconfirmed.json`, and `clean` leaves it alone. Run
`mobile_release.py confirm <folder>` to repeat that check only; don't build again.

Separate Macs each pin their own `origin/main`. To release several builds from one
commit, use `all` on one Mac.

## What runs at once

`all` builds iOS and Android at the same time. The two iOS variants run one after the
other: macOS allows this account one signing session at a time, and the second build
replays the first one's compiles. One failed build does not stop the others.

## What is kept between builds

Everything is in `.context/mobile-release` of the primary checkout (`HAPPY_RELEASE_AREA`
moves it). Don't point development builds at it, or releases at a build farm slot.

| Kept | Reused when |
| --- | --- |
| `ios-cache/packages/` | `Package.resolved` is the same and the files' digest still matches |
| `ios-cache/calls-core/` | `happy-calls-core`, `rustc` and Xcode are the same and the digest still matches |
| `ios-cache/cas/` | Xcode's compilation cache: every input of a compile is the same (at most 20 GB) |
| `ios-cache/cargo/` | Rust's incremental output, for a changed calls core |
| `gradle-home/` | Gradle's downloads and build cache |
| `lanes/` | the checkouts; emptied of build output before every build |

Signing inputs are kept nowhere. Xcode writes the profile and entitlements to
DerivedData, so that is deleted after each build. Gradle runs without the
configuration cache, which would store the keystore's passwords, and without a daemon.
The script then searches what Gradle wrote for those passwords, deletes any file that
holds one and prints a warning. Report that warning: it should never appear.

The Release optimization settings are unchanged; the build only adds
`COMPILATION_CACHE_*` settings. A preview archives the same scheme and configuration
as production, with `project.yml`'s Preview app settings laid over Release
(`export/production.py`), because Xcode puts the configuration's name in every path
and the compiler's cache keys include paths.

## What trusting the cache means

A clean build trusts the commit, the toolchain and the package sources. A cached one
also trusts:

- Xcode and Gradle to notice every input that changed. A bug there could ship an
  old object file, and signature and version checks would not see it.
- everything that could write to `.context/mobile-release` since the last clean
  build. Packages and the calls core are checked against digests kept beside them,
  which catches damage but not someone who rewrites both. The compilation cache and
  the Gradle home have no such check of ours.

`verified.json` (iOS) says what was reused and `manifest.json` has `clean_build`.
Use `--clean-build` on `ios`, `android` or `all` when a build behaves unlike its
source, or after an unexplained cache warning. It uses nothing that was kept.
`clean --caches` deletes the caches themselves.

## How long it takes

Measured on 2026-12-21, one run each, **unsigned** (`warm`): signing, the IPA export,
verification and store processing come on top. The iOS baseline is the archive alone;
the other rows are the whole script step.

| iOS, happy-mac-2 (load 4-13) | Production | Preview after it |
| --- | ---: | ---: |
| Before: every archive compiled in full | 393-402 s | 391-406 s |
| First run: calls core and compiles from nothing, packages already downloaded | 702 s | 27 s |
| Commit already built, new build number | 33 s | 29 s |
| One line changed in HappyUI | 146 s | 27 s |
| One line changed in HappyCore | 251 s | 28 s |

| Android bundle, core (48 cores, load 16-45) | |
| --- | ---: |
| Only downloads kept | 494 s, 588 s |
| One line changed in the app | 237 s |
| New commit, nothing in Android changed (its hash is compiled in) | 202 s |
| Same commit again | 21 s |

For the HappyCore and Android app changes, a build without the cache was compared
too: the app binary and resources, and every file in the bundle, were identical.

## Hotfix

1. Land the fix on `main`.
2. Run `all --production N --push --version-code N` (add `--preview` if wanted).
3. Upload each manifest's `file`, then submit for review.

`main` may keep moving meanwhile. To have the caches ready, run `mobile_release.py
warm` after large changes land: it compiles `main` unsigned, without any secrets.
Compiler flags are part of the cache keys, so run it in the same way as the signed
builds. The extra flags a sandboxed agent passes with `--xcodebuild` fill keys that
a signed build does not look up.

A hotfix still contains everything on `main`. The script builds no release branches.
