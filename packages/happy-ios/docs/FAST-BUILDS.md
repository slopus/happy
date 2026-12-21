# Fast iOS builds on a dedicated Mac

`scripts/fast-build.sh` keeps one Mac's iOS build state between builds instead of
starting cold: a checkout of `main`, the SwiftPM packages, DerivedData, Xcode's
compilation cache and the calls core's Rust build. It builds a Debug simulator
app or an unsigned Release archive. It never signs, exports or uploads; a store
release still goes through `scripts/export/export.py` and the release skill.

```sh
packages/happy-ios/scripts/fast-build.sh refresh          # main to origin/main, then Debug and archive
packages/happy-ios/scripts/fast-build.sh debug            # this checkout, Debug simulator (arm64)
packages/happy-ios/scripts/fast-build.sh archive          # this checkout, unsigned Release archive
packages/happy-ios/scripts/fast-build.sh slot 1 <ref>     # a warm checkout at a fixed path, at <ref>
packages/happy-ios/scripts/fast-build.sh debug ~/happy-ios-warm/slots/1
```

Everything lives in `HAPPY_IOS_WARM`, by default `~/happy-ios-warm` (on
happy-mac-2: `/var/happy-workload/happy-ios-warm`, about 30 GB). The script's
header lists what each folder holds. The Debug app lands in that checkout's
DerivedData (`derived/<folder>-<hash>/Build/Products/Debug-iphonesimulator`),
the archive in `<checkout>/.context/fast-build/Happy.xcarchive`, and each log
next to it.

## What it keeps, and why

- **SwiftPM packages**, one folder per `Package.resolved` hash, resolved once
  with `-onlyUsePackageVersionsFromResolvedFile`; builds pass
  `-skipPackageUpdates -disableAutomaticPackageResolution`. A cold resolve is
  72–92 s on a quiet Mac, half of a cold Debug build.
- **The calls core** (`packages/happy-calls-core`, Rust, linked by Release):
  its xcframework is kept per `happy-calls-core` git tree and `rustc -V`, so
  cargo does not run at all while neither changes, which is almost every
  commit. The tree covers `Cargo.lock`, the sources and `build-ios.sh` (targets
  and profile). `CARGO_TARGET_DIR` is kept too, for the rebuilds. A cold
  `build-ios.sh` takes 287 s on a quiet Mac, and took 37 minutes on a loaded one.
- **DerivedData per checkout folder.** Xcode's incremental state records
  absolute paths, so each folder keeps its own. Debug builds are plain
  incremental builds.
- **Compilation caching, for archives only** (`COMPILATION_CACHE_ENABLE_CACHING`
  with a shared `COMPILATION_CACHE_CAS_PATH` and prefix maps, passed on the
  command line). `xcodebuild archive` reruns every whole-module compile even
  when nothing changed: a no-op archive in warm DerivedData takes 331–336 s
  without the cache and 17–19 s with it, because the cache replays them.
  Debug gains nothing from it (A/B at equal load: 8–19 s either way), and
  Xcode 27.2's build service crashes, every time, when a Debug build replays
  everything into an empty DerivedData (6 of 6 tries). Archives do not: a full
  replay into an empty DerivedData took 23 s.
- **Index store off** (`COMPILER_INDEX_STORE_ENABLE=NO`), one simulator arch
  (`ARCHS=arm64`).

`project.yml` is unchanged: the store export and Xcode in the IDE build as
before.

### Does the cache survive another folder? Only partly: use slots

Prefix maps take the checkout, package and DerivedData paths out of the keys
of C compiles and precompiled modules, and those hit from any folder. Swift
compiles do not: in a new folder, or in the same folder with new DerivedData,
nearly every Swift module misses (measured both ways separately). So a clone
in a new folder compiles its Swift afresh (Debug 77 s, archive 280 s, against
150 s and 670 s cold, which also resolve and build Rust). Reuse fixed paths
instead:

- `main/` is moved only by `refresh`.
- `slots/<n>/` are clones of main made once and moved between commits
  (`fast-build.sh slot <n> <ref>`); each keeps its DerivedData. Give each
  agent or job its own slot, and build only clean commits there.
- **APFS checkpoints.** `cp -c -R` of a checkout and its DerivedData takes
  about 4 s, and copying them back to the same paths about 5 s. A build after
  that restore is warm (Debug 13 s, archive 18 s), where building the commit
  again took 51 s. A copy at a different path is just a fresh folder.

## Measured

happy-mac-2 (Apple M6, 12 cores, 16 GB), Xcode 27.2, December 2026, at
`origin/main` 27fc593 and its ancestors. Seconds, wall time, each run twice
back to back. Load averages of 4–20 came from other agents' simulators and
Gradle. Under load 35–60 (an Android emulator) every cold number doubled or
worse; ratios below compare runs at equal load.

Cold means a fresh clone, empty SwiftPM caches and DerivedData, as the export
does today: clone 3 s, resolve 72–92 s, then the build. For Release, also
`build-ios.sh` (287 s) and an unsigned `archive` (302–306 s).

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

What reaches 10x: every rebuild of a commit the Mac has built, or one that
changes only small modules (the app target): Debug 12–16x, Release 30–37x.
What doesn't: new code in HappyCore or HappyUI. Release compiles each module
whole (`-whole-module-optimization`), so a one-line change in HappyUI
recompiles all of HappyUI and relinks: about 125 s, 5x. New code in HappyCore
also recompiles everything that imports it: 276 s, 2.5x, and the gain is only
the skipped Rust and package resolve. Debug compiles per file, so its pulls are
46–59 s (2.6–3.3x). Getting archives of new code lower means splitting HappyUI
and HappyCore into smaller modules or relaxing Release optimization for
non-store builds; neither is done here.

### Debug rebuilds in a stable environment

SwiftPM includes the environment in its manifest cache key. Even with pinned
packages, a different `TMPDIR` on every build added 22 manifest cache entries
per run. `fast-build.sh debug` now creates a fresh private directory at
`<checkout>/.context/fast-build-tmp` and removes it on exit. If that name is
occupied, the build uses a unique directory and leaves the existing one alone.
The script also puts the presence of the calls xcframework in the Debug
environment because `Package.swift` checks for it when choosing dependencies.

On happy-mac-2 with Xcode 27.2, these were wall times in seconds in one warm
slot, after a warm-up, with each series run in a stable shell environment.
The edit rows time reverting and reapplying just the affected Swift files
from the indicated commits on top of `f603540`.

| Debug build | Before | After |
| --- | ---: | ---: |
| No edit | 11.23, 11.25, 10.66 | 5.72, 5.21, 5.64 |
| RoundButton (`4db4c5e`) | 24.01, 23.65 | 19.52, 18.62 |
| HappyCore API and two UI callers (`b920815`) | 36.64, 35.94 | 31.61, 30.79 |

The eight builds after warm-up, including a final no-edit check, added zero
manifest entries. Xcode still runs on every invocation. The edited builds
recompiled Swift and the changed symbols disappeared and returned in
`Happy.debug.dylib`. Separate farm commands can still miss when the sandbox
changes other environment values. The first unchanged build in a new command
took 10.8–11.6 s. The script leaves those settings intact.

### Swift edits in fresh commands

`HappyLocalization` owns the generated catalogs and their support code.
`HappyCore` re-exports the public names so clients can keep importing it.
The generator still writes the same files under `Sources/HappyCore/Localization/Generated`.
The SwiftPM target boundary keeps those 100,000 lines out of `HappyCore`'s
module emission. On the simulator its `.swiftmodule` shrank from 51 to 15 MB.

On happy-mac-2 with Xcode 27.2, each `fast-build.sh debug` below ran in a
fresh farm command in the same warm slot. Times are seconds of wall time,
including package loading. The baseline already had the stable scratch path
above. For the API edit, the order was baseline, split, split, baseline, each
time reverting and reapplying the three Swift files from `b920815`. Each
layout was warmed before measuring.

| Debug build | Before | With separate catalogs |
| --- | ---: | ---: |
| HappyCore API and two UI callers | 44.01, 41.62, 38.47, 36.64 | 31.17, 29.29, 28.55, 31.41 |
| RoundButton (`4db4c5e`) | 25.06, 27.99 | 23.02, 22.07 |
| No edit | 13.71, 11.39 | 10.68, 11.00 |

The API edit took a median 30.23 s, down from 40.05 s. Both layouts compiled
the same 131 files. The time from the start of HappyCore's Swift driver to
the start of HappyAnalytics' fell from 10.9 to 5.4 s. The UI and no-edit
samples are regression checks. Machine load and package resolution vary.
Switching the package layout itself causes a one-time rebuild (51 s on a
return to the split layout). These figures cover incremental Debug builds.

To check the other direction, changing one English string and regenerating
the catalogs rebuilt only two Swift files in `HappyLocalization`. The new
text appeared in `Happy.debug.dylib`, and reverting it restored the original
binary hash. No generated files changed from the target split alone.

### The calls core's Rust profile

The store profile (`lto = true`, `codegen-units = 1`, `opt-level = "s"`) is
unchanged. Cold `cargo build --release --lib --target aarch64-apple-ios`
(246 crates), with profile overrides from the environment:

| Profile | Seconds (two runs) | `.a` size |
| --- | ---: | ---: |
| Full LTO, 1 codegen unit (store) | 71.6, 72.1 | 240 MB |
| Thin LTO, 16 codegen units | 44.6, 45.6 | 298 MB |
| No LTO, 16 codegen units | 45.6, 44.2 | 96 MB |

Full LTO costs about 27 s per target; `build-ios.sh` builds three (device,
simulator, host) plus the bindings generator. With the cache that cost is paid
once per `happy-calls-core` change, so a dev profile would save little.
`CARGO_PROFILE_RELEASE_LTO=false CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16` is how
to try one locally.

## Keeping main warm

Run `refresh` on a schedule as the account that builds (on the Happy Macs,
`happy-workload`). It locks itself, so a run that finds the previous one still
going skips its turn. It fetches with plain `git`, so the Mac needs to reach
GitHub. A LaunchAgent every 15 minutes:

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
loads it (use `user/$(id -u)` on a headless account). After a refresh, a
Debug build or archive of that `main` in `main/` is a no-op (9 s, 18 s). A
slot doesn't share that: its Swift keys name its own folder, so it warms
itself, one pull at a time. A refresh with new HappyCore or HappyUI code takes
about 5 minutes. Building releases from the warm `main/` (it is a plain clone
of `main`) would make each export's archive about 18 s; `export.py` doesn't do
that yet.

## Housekeeping

The cache grows (about 11 GB after a day of experiments), and DerivedData is
2 GB per folder. Delete `cas/` and `derived/` together to start over: the next
`refresh` rebuilds them in about 6 minutes, and the packages and calls core are
kept. Remove a slot with its DerivedData (`derived/<n>-<hash>`).
