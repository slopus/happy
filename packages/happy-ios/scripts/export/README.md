# Local Xcode distribution export

Use this on a Happy Mac mini with the dedicated headless workload account.
It builds the **Happy** scheme, Release configuration, with the checked-in
version and build number. It makes a local App Store Connect IPA without
uploading, changing signing assets at Apple or managing the build number.
For a release, first follow the [release skill](../../../../.agents/skills/release/SKILL.md),
including explicit variant approval and build-number selection.

From the repository root on a fresh, clean `main`, supply **iOS signing** and
**Mobile build config (shared)** as environment secrets to the command. The
runner needs Xcode, XcodeGen, Node, and access to Apple’s public WWDR G3
certificate and SwiftPM dependencies. Keep the user keychain list empty
and run only one signing operation at a time on the account.

```sh
PATH=/opt/homebrew/bin:$PATH /usr/bin/python3 -B packages/happy-ios/scripts/export/export.py
```

The wrapper checks `origin/main` and the iOS version. It generates an
XcodeGen overlay for the app target only. A global provisioning profile
would also apply to SwiftPM resource bundles and fail the archive.
The original project is regenerated on exit.

A command can report `Background` while its effective keychain search list
still contains only System. `xcodebuild` has no `-keychain` option. Even
when archive succeeds with custom flags, export can fail to find the key.
The wrapper runs both steps in one disposable same-user Background job,
checks the socket peer against the job PID before passing credentials,
and checks that default identity lookup finds the certificate. The user
search list is temporary. The job deletes its keychain in that same session,
checks the resulting lists, and removes only a profile it installed.
It never changes the default keychain or trust settings.

## Verification and recovery

Each run gets a private `.context/happy-ios-*` directory. Keep the archive
with its dSYMs, the IPA and `verified.json` together. Build logs and binaries
may contain sensitive build inputs. Never commit them or paste whole logs.
The report is written only after strict signature, entitlement, version,
dSYM and exported symbol checks pass. LiveKitWebRTC and RustLiveKitUniFFI
are the only framework dSYM exceptions.

If a run fails, check `archive.log` and `export.log` locally. Missing default
identity lookup, incomplete symbol files or a changed keychain list block
release. Stop on a nonempty user list and inspect `security list-keychains
-d user` with the Mac owner before retrying. Do not clear unrelated entries,
hand-sign or repackage the app. A forced kill or reboot can interrupt cleanup.

To verify a trusted local export again without credentials, set `OUT` to
its output directory and run from the repository root.

```sh
/usr/bin/python3 -B packages/happy-ios/scripts/export/verify_export.py \
  "$OUT/Happy.xcarchive" "$OUT/export/Happy.ipa" \
  --bundle com.ex3ndr.happy --team 466DQWDR8C
```

Run the offline tests with `python3 -B -m unittest discover -s packages/happy-ios/scripts/export`.
