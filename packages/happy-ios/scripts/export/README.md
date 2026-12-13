# Local Happy iOS export

From clean `main` on a headless Happy Mac, attach **iOS signing** and
**Mobile build config (shared)**. Run one export at a time on the workload
account. The wrapper requires an empty user keychain list.

The shared config must supply `ELEVENLABS_AGENT_ID` (voice),
`REVENUECAT_IOS_KEY` (Apple public app key) and `POSTHOG_KEY` (project key).
The production export overlay uses `Production.xcconfig` in place of
`Config/Call.xcconfig`, so a developer's `Call.local.xcconfig` cannot
select another app's settings. Ordinary Xcode projects are unchanged.

```sh
PATH=/opt/homebrew/bin:$PATH /usr/bin/python3 -B packages/happy-ios/scripts/export/export.py
```

Xcode archives and exports `Happy` Release in one temporary user session
with the checked-in build number. Nothing uploads. Keep `Happy.xcarchive`,
`export/Happy.ipa` and `verified.json` together in `.context/happy-ios-*`.

Verification compares all three inputs with the built Info.plist in both the
archive and the IPA. It also checks the production variant, Google client and
callback, signatures, entitlements, versions and matching dSYM and IPA symbols.
Standalone `verify_export.py` needs the same shared config for production.
The report omits the input values. Only the two LiveKit vendor frameworks may lack symbols.
If verification fails, stop and inspect the private build logs. If interrupted,
check `security list-keychains -d user` before retrying. Preserve unrelated entries.

Run offline tests with `PATH=/opt/homebrew/bin:$PATH python3 -B -m unittest discover -s packages/happy-ios/scripts/export`.
With Xcode and XcodeGen installed, the tests inspect a dummy project's Release
settings without building or signing it.
