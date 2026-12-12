# Local Happy iOS export

From clean `main` on a headless Happy Mac, attach **iOS signing** and
**Mobile build config (shared)**. Run one export at a time on the workload
account. The wrapper requires an empty user keychain list.

```sh
PATH=/opt/homebrew/bin:$PATH /usr/bin/python3 -B packages/happy-ios/scripts/export/export.py
```

Xcode archives and exports `Happy` Release in one temporary user session
with the checked-in build number. Nothing uploads. Keep `Happy.xcarchive`,
`export/Happy.ipa` and `verified.json` together in `.context/happy-ios-*`.

The report confirms signatures, entitlements, versions and matching dSYM
and IPA symbols. Only the two LiveKit vendor frameworks may lack symbols.
If verification fails, stop and inspect the private build logs. If interrupted,
check `security list-keychains -d user` before retrying. Preserve unrelated entries.

Run offline tests with `python3 -B -m unittest discover -s packages/happy-ios/scripts/export`.
