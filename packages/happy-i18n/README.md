# Happy i18n

Use the [mobile glossary and screen examples](GLOSSARY.md) when reviewing copy.
Shared descriptions for agent permission modes live in `agentInput.*` here.
The iOS-only strings live in `../happy-ios/Localization/`. Edit the English
source and review each language in the screen that uses it before regenerating.

`translations/` holds plain JSON catalogs shared by native iOS and Android.
Each locale has the same flat keys. Values are strings, `{ "t": "…${name}…" }`
templates, or selections with `p` (parameter), `k` (boolean, enum or plural
rule: `plural` for one/other, `plural-ru`, `plural-pl` and `plural-fr`, whose
`one` is 0 and 1 and `many` exact millions), `c` (cases) and optional `x`
(exact-number overrides). `parameters.json`
defines ordered parameter names and kinds (`text`, `number`, `bool` or
`{ "values": […] }`). Keep parameter order stable: Android uses positional
format arguments. The catalogs preserve the retired client's wording and
plural rules without TypeScript or React Native dependencies.

After editing a catalog, run from the repository root (Node 20+):

```sh
node packages/happy-ios/scripts/generate-translations.mjs
node packages/happy-android/tools/translations/generate.mjs
node --test packages/happy-i18n/catalogs.test.mjs
node packages/happy-ios/scripts/generate-translations.mjs --check
```

The tests also check that opposing actions are distinguishable, command examples
survive translation and sign-in instructions match the controls they name.
Commit the generated native resources and test vectors too. No dependency
installation or TypeScript loader is needed. The Android generator maps the
catalog rules to Android's CLDR quantities and retains exact-count exceptions.

The native apps' checked-in crypto, sending, diff and icon fixtures remain
compatibility baselines. Their old React Native source-based generators
have been retired; historical inputs are available in Git history.
