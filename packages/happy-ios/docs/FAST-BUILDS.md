# Fast iOS builds on a dedicated Mac

`scripts/fast-build.sh` builds an arm64 Debug simulator app or an unsigned
Release archive. It reuses SwiftPM checkouts, DerivedData, Xcode’s compilation
cache and the Rust libraries for calls. Xcode signs the simulator app locally.
Store signing, export and upload stay in the
[release workflow](../../../AGENTS.md#building-mobile-releases).

```sh
# From the root of the repository
build=packages/happy-ios/scripts/fast-build.sh
"$build" debug                         # Debug simulator app in this checkout
"$build" archive                       # Unsigned Release archive in this checkout

# On a dedicated Mac you manage
"$build" refresh                       # Update main, build Debug and archive
slot=$("$build" slot 1 origin/main)    # Use the slot’s local origin/main
"$build" debug "$slot"
```

`HAPPY_IOS_WARM` defaults to `~/happy-ios-warm`. The script prints the
product path when the build finishes. The Debug app lives under the current
checkout’s DerivedData in `Build/Products/Debug-iphonesimulator`. The archive
and both logs live in `<checkout>/.context/fast-build/`.

Use one job per checkout. On a shared build farm, use the assigned slot and
build arguments.

## What it keeps, and why

- **SwiftPM packages.** Each `Package.resolved` hash has its own checkouts.
  Resolution uses `-onlyUsePackageVersionsFromResolvedFile`. Builds also pass
  `-skipPackageUpdates -disableAutomaticPackageResolution`.
- **The calls core.** For a clean `packages/happy-calls-core` tree, the cache
  key combines the Git tree and `rustc -V`. The tree covers `Cargo.lock`,
  the sources and `build-ios.sh`. Cargo also keeps its target directory.
  On a hit the script checks that the libraries, headers, module maps and
  plist are present and nonempty. It can restore an incomplete managed copy
  from the cache. A standalone `build-ios.sh` clears the placement marker.
- **DerivedData per checkout and package graph.** With no calls library,
  Debug can omit media. Its DerivedData path then ends in `-without-calls`,
  including when `HAPPY_IOS_DERIVED` supplies the base path. Use the app path
  printed by the script. Sharing one directory across both graphs can leave
  Xcode looking for a missing product or silently omitting the restored one.
- **Fresh scratch at a stable path.** SwiftPM keys manifest evaluations on
  the environment. The script creates an empty private directory at the same
  path and removes it on exit. If occupied, it takes a unique path. A change
  in another environment variable can still force a fresh evaluation. The
  script also tells SwiftPM when the optional calls framework appears or
  disappears, since `Package.swift` checks the filesystem.
- **Compilation caching for archives.** `xcodebuild archive` reruns even
  unchanged whole-module compiles. `COMPILATION_CACHE_ENABLE_CACHING=YES`,
  a shared `COMPILATION_CACHE_CAS_PATH` and prefix maps let Xcode replay them.
  Earlier tests cut a repeat archive from 331–336 s to 17–19 s. Debug already
  builds incrementally. With compilation caching enabled, Xcode 27.2’s build
  service crashed on all six Debug replays into empty DerivedData. Archive
  replay into empty DerivedData succeeded in 23 s.
- **Index store off** (`COMPILER_INDEX_STORE_ENABLE=NO`), one simulator arch
  (`ARCHS=arm64`).

Only these commands change the index and compilation cache settings.
The localization changes also apply in Xcode. Store exports use the same
faster `build-ios.sh` during calls preflight.

### Why slots use fixed paths

Prefix maps let cached C objects and precompiled modules survive a move.
Changing either the checkout path or the DerivedData path caused nearly
every Swift compile to miss the cache. Keep both paths stable.

- `refresh` updates the warm `main/` checkout.
- `fast-build.sh slot <n> <ref>` creates `slots/<n>/` from `main/` once,
  then moves the slot between clean commits, preserving its DerivedData.
- An APFS checkpoint (`cp -c -R`) of a checkout and its DerivedData took
  about 4 s to make and 5 s to restore. A build after restoring both to the
  same paths stayed warm. A copy at a different path compiled Swift again.

## Measured build times

On December 21, 2026 we timed `fast-build.sh` on an Apple M6 (12 cores, 16 GB)
with Xcode 27.2. We built the [original app](https://github.com/slopus/happy/commit/08ced1636de155c8dbe726a59e7a8755e47a2f25)
and the [optimized app](https://github.com/slopus/happy/commit/850a39a5f41a9a65908590b537d64bedb9266fb1)
in the same slot with the same farm settings. Times are elapsed seconds
from invoking the script through its exit. Dependency sources were already
downloaded. Archives target arm64 devices and exclude signing, export and
upload.

### Starting with empty build outputs

The unsigned archive took **four minutes less on average**, a 34.6% cut
in elapsed time. We ran two alternating pairs with empty Cargo outputs,
DerivedData and Xcode compilation caches. Both versions passed `--no-format`
to UniFFI. This was the only adjustment to the original build. Its formatter
stalled while producing output that UniFFI discards.

| Stage | Before | After |
| --- | ---: | ---: |
| Preparation including Rust and UniFFI | 290.2 | 109.0 |
| Xcode archive | 403.5 | 344.5 |
| Complete command, mean | 693.7 | 453.5 |
| Individual runs | 699.9, 687.4 | 443.8, 463.2 |

Cargo schedules both iOS targets in one build. UniFFI reads metadata from
the device library. The Mac builds the bindings tool without the media
transport. Unchanged Swift output keeps its timestamp. The device and
simulator libraries, headers, module maps and Swift bindings matched byte
for byte.

### Rebuilding after edits

| Scenario | Debug before | Debug after | Archive before | Archive after |
| --- | ---: | ---: | ---: | ---: |
| Clean Xcode build, native library ready | — | — | 411.5 | 344.1 |
| No change | 12.19 | 10.71 | 24.3 | 20.8 |
| One Russian translation | 23.53 | 16.10 | 362.8 | 63.9 |
| Private function in `AgentName` | 24.41 | 17.52 | 245.9 | 147.7 |
| Five-file onboarding API change | 48.73 | 42.22 | 357.0 | 263.8 |
| `RoundButton` | 23.69 | 24.18 | 136.6 | 135.2 |
| `AppDelegate` | 13.88 | 13.89 | 25.0 | 20.6 |

We built 52 archives in four sequences, two per version. We kept the native
libraries and packages ready but started each sequence with empty DerivedData
and compiler cache. We applied and reverted each edit, then repeated the
sequence in reverse order with fresh caches. Archive entries are medians
of two samples per change and four per unchanged build. We excluded
reversions because they can replay previous compiles.

We checked the app version, bundle identifier, edit markers, resources and
matching dSYMs. Identical inputs sometimes produced different linker stubs,
executable UUIDs or compiled asset timestamps. Whole-file hashes alone
cannot establish whether a change was compiled.

Each Debug measurement ran in its own farm command with a warm project.
The table reports medians of four samples per edit and two per unchanged
build. Debug includes edits and reversions because both require incremental
compilation. The test ran in both orders, for 44 commands in total. UI and
app-only changes were roughly flat. The sum of the medians for no change,
app, UI and API went from 98.5 to 91.0 seconds, a 7.6% reduction. Package
setup varies across commands, so differences of a second in short builds
are weak evidence.

`HappyLocalization` compiles the catalogs separately and `HappyCore`
re-exports them. Built-in catalogs share typed implementations that switch
exhaustively on the language. All 5,144 `AppText` requirements
remain available to custom conformers. The generator writes only changed
files. A translation edit can recompile one file in Debug. An archive can
recompile the localization module and reuse the compiled core.

### Repeating the comparison

Use a clean commit for each edit. After editing a catalog, run
`node packages/happy-ios/scripts/generate-translations.mjs` and include the
resulting Swift file in the commit. Time the build separately from generation
and switching commits. For the API case we reverted the five Swift source
files in the [onboarding change](https://github.com/slopus/happy/commit/08ced1636de155c8dbe726a59e7a8755e47a2f25).

For a clean Xcode comparison, give each sequence its own empty
`HAPPY_IOS_DERIVED` and pass `COMPILATION_CACHE_CAS_PATH=<empty-directory>`
after the checkout argument to `fast-build.sh archive`. Keep both paths
fixed within the sequence. For a cold native comparison also use a fresh
`HAPPY_IOS_WARM` with the pinned packages already resolved, and a checkout
without a matching calls framework placement. Confirm the log says
`building calls core (Rust)`. Leave shared farm caches in place.

## Earlier measurements that included fetching dependencies

Earlier tests on [main](https://github.com/slopus/happy/commit/27fc593e593b9efa717bfa7824d3452882940b9b)
and its ancestors used different starting conditions on the same Mac.
Times are seconds for two consecutive runs where available. The multiples
compare each scenario with the cold build in this table. A fresh clone took
3 s and SwiftPM resolution took 72–92 s. Release also ran `build-ios.sh`
(287 s) and an unsigned archive (302–306 s). Load could more than double
cold times.

| Scenario | Debug simulator | ×   | Release archive | ×   |
| --- | ---: | ---: | ---: | ---: |
| Cold (from nothing) | 148, 152 | 1 | 685, 669 | 1 |
| No change | 9.5, 8.9 | 16 | 18.6, 17.4 | 37 |
| One line in the app target | 12.5, 12.8 | 12 | 21.0, 22.2 | 31 |
| One line in HappyUI | 17.9, 18.9 | 8 | 128.8, 126.5 | 5.3 |
| Pull of 10 commits, refresh built them already | 46.1, 45.8 | 3.3 | 18.0, 18.1 | 37 |
| Pull, new HappyUI code (2 files) | 21.9 | 7 | 119.3 | 5.7 |
| Pull, new HappyCore + HappyUI code (slot) | 58.6 | 2.6 | 276.1 | 2.5 |
| Fresh folder (APFS clone of main) | 78, 78 | 1.9 | 279, 284 | 2.4 |
| Restore an APFS checkpoint, then build | 18.1 | 8 | 23.5 | 29 |

Release still uses whole-module optimization. An edit in HappyUI rebuilds
that module. A public interface change in HappyCore can also invalidate
its consumers. Debug compiles incrementally per file.

### The calls core's Rust profile

We kept the store profile (`lto = true`, `codegen-units = 1`, `opt-level = "s"`).
Earlier tests timed cold `cargo build --release --lib --target aarch64-apple-ios`
with profile overrides in the environment.

| Profile | Seconds (two runs) | `.a` size |
| --- | ---: | ---: |
| Full LTO, 1 codegen unit (store) | 71.6, 72.1 | 240 MB |
| Thin LTO, 16 codegen units | 44.6, 45.6 | 298 MB |
| No LTO, 16 codegen units | 45.6, 44.2 | 96 MB |

The default calls build keeps this profile for both iOS targets. Only the
local UniFFI tool uses the development profile without debug info.

## Keeping main warm

Schedule `refresh` under the build account on a dedicated Mac with Git
access to the repository. The script skips a run if the previous one is
still going. This LaunchAgent runs every 15 minutes.

```xml
<!-- ~/Library/LaunchAgents/engineering.happy.ios-warm.plist -->
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>engineering.happy.ios-warm</string>
  <key>ProgramArguments</key><array>
    <string>/bin/bash</string>
    <string>/var/happy-workload/happy-ios-warm/main/packages/happy-ios/scripts/fast-build.sh</string>
    <string>refresh</string>
  </array>
  <key>StartInterval</key><integer>900</integer>
  <key>StandardOutPath</key><string>/var/happy-workload/happy-ios-warm/refresh.log</string>
  <key>StandardErrorPath</key><string>/var/happy-workload/happy-ios-warm/refresh.log</string>
</dict></plist>
```

`launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/engineering.happy.ios-warm.plist`
loads it. Use `user/$(id -u)` on a headless account. A refresh warms `main/`.
Each slot warms its own Swift cache. Keep shared worker caches separate from
signed release inputs.

## Housekeeping

On a dedicated Mac, the cache grew by about 11 GB in a day of experiments,
with about 2 GB of DerivedData per checkout. To reset local Xcode state,
clear `cas/` and `derived/` together while no build is running. `refresh`
reuses the packages and calls core. When retiring a local checkout, also
remove any corresponding `-without-calls` directory. Leave shared farm
caches in place.
