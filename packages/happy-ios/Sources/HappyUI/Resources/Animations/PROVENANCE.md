# Animation provenance

These five files are **happy-desktop's**, from
`packages/happy-desktop-ui/src/assets/animations` at commit `8b133d98e`
(verified byte-identical there and at that repository's `fea51278`). They are
the design system's state pictures, listed and given their meanings in
desktop's `src/LottieScene.tsx`.

They are committed here **compacted**: desktop keeps them pretty-printed, and
re-serialising that JSON with `separators=(',', ':')` and `ensure_ascii=False`
reproduces the SHA-256 its `PROVENANCE.md` records. Nothing was re-exported,
re-drawn or re-timed. `packages/happy-android/app/src/main/res/raw` ships the
same bytes, so the two platforms draw the same files.

| File            | SHA-256                                                            | Meaning (desktop's own words)                               |
| --------------- | ------------------------------------------------------------------ | ----------------------------------------------------------- |
| `snail.json`    | `6a9c7b648681ae9d15b31455a76f7d47c5f53d6d72da10b8e43ba134fbd47a2c` | something is being read right now, and it is taking a moment |
| `wand.json`     | `8de70508fe1ebdeb08fc7005820329696f28ec84adc94f3cc4362cf7d3e72870` | the thing that is missing is one you can make right here     |
| `robot.json`    | `eeabc392ba20328ce97452eb826dddf3e306129e360ce4847c3b48470ffc053b` | an agent is ready to work, and waiting to be told what to do |
| `sparkles.json` | `b14e504ce3467a6ba1c519348dee9fc4e05286b9e4f058f33df9175865bde4b9` | the absence is the good outcome; there is nothing left to do |
| `owl.json`      | `95402270d116a310aa4b1606f88a2bbc79d2b4d947b5d84181c0b126c7aaba59` | we are looking, and there is nothing found yet (search)      |

`StateSceneTests` asserts these hashes, so a file that is replaced or
re-exported fails the build rather than changing the art quietly.

Errors, offline, and small inline tiles deliberately get **no** picture, on
desktop and here: a glyph at most.

`LICENSE` beside this file is the animations' own, and travels with them: they
came from the Happy Coder app (https://github.com/slopus/happy), MIT,
Copyright (c) 2024 Happy Coder Contributors — a different copyright holder from
happy-desktop, whose licence requires the notice to travel.

## The first screens' art

Three more files draw the first screen's slides and the screen after it
(`StartGalleryView`, `ConnectViewController`):

| File                 | SHA-256                                                            | Where from |
| -------------------- | ------------------------------------------------------------------ | ---------- |
| `alien-monster.json` | `e0875ef4ae4aa214a3d9de567ea39e9429465addabc91d177ea883302146ae89` | happy-desktop's, as above (its welcome deck's "Natively multiplayer"); MIT, Happy Coder Contributors |
| `llama.json`         | `ff16ee4b8a19a782b5e5b12dbe103d145410f16b8801af5723b6636c56a0a0ff` | happy-desktop's, as above (its welcome deck's "One harness. Every agent."), supplied by its owner; upstream unrecorded there |
| `tv.json`            | `3aad5efeefedef3fcbb2020a12873a40866141ec898a05f7eb67f15482f765fe` | a 📺 animated sticker supplied by Kirill on 2 November 2026 (`AnimatedSticker.tgs`, a Telegram sticker: gzip of Lottie JSON), decompressed and otherwise unmodified; upstream and licence not recorded |


## Happy Cloud's welcome

Three more of happy-desktop's files, first for Happy Cloud's screens
(desktop's `CLOUD_SLIDES` in `CloudConnectScreen.tsx`), taken from
`packages/happy-desktop-ui/src/assets/animations` at happy-desktop's
`dca9b205`, byte for byte (desktop's own copies are already compact). Desktop's
`PROVENANCE.md` records them as supplied by the project owner on 22 and 26
August 2026 (`cloud-variation.json` on 27 August), upstream and licence not
recorded there.
`packages/happy-android/app/src/main/res/raw` ships the same bytes as
`state_closed_lock.json` and `state_open_hands.json`.

| File               | SHA-256                                                            |
| ------------------ | ------------------------------------------------------------------ |
| `closed-lock.json` | `f6087f51de1ccc7dea5cfb9853292bc14271e86e9390a8fbc9514b31b32a0ad8` |
| `open-hands.json`  | `7b5b9d98156057d2fb4cb895f0a462e943942be190dd0a302935e2ef306420b4` |
| `cloud-variation.json` | `4833ea8c714e353818667d8c8e39ce807273e86c79c2d473f2331a00526600aa` |

## `mirror-ball.json`, onboarding's Add a card

happy-desktop's, from `packages/happy-desktop-ui/src/assets/animations` at its
`main` on 15 December 2026, byte for byte (desktop's copy is already compact;
SHA-256 `58f32f20c8ac9d81f1cc403f6a473e1ff4480cd6aff986d1327efcc95d060a81`, as
desktop's `PROVENANCE.md` records it). Desktop records it as supplied by the
project owner on 26 August 2026, upstream and licence not recorded there.
Steve chose it for the card step (`OnboardingCardViewController`, the
`mirrorBall` scene) on 15 December 2026.

## `monkey-hear-no-evil.json`, new work made private

happy-desktop's, from `packages/happy-desktop-ui/src/assets/animations` at its
`main` on 18 December 2026 (`e2bd5ba`; desktop's copy is already compact,
SHA-256 `ac6eb10983eba058156d8ec1b34e5a1239a6378fb83a8ad11f7a5d61cb61634b`, as
desktop's `PROVENANCE.md` records it), with **one change**: its hands' track
matte is made a mask. In desktop's file the hand's precomp (`comp_0`) clips
`Left hand` to `Shape Layer 1`, a still, opaque white shape used only as an
alpha matte (`td`/`tt`), which `StateSceneTests` keeps out of every scene. That
layer is gone, `Left hand` has no `tt`, and the two `Pre-comp 1` layers that
draw `comp_0` each carry the same shape as an additive mask, its path taken
into `comp_0`'s space through `Null 8` and the matte's own still transform
(×1.12, then (429.873, 250.04): `Null 8`'s anchor and position, the matte's
position and scale). Nothing else was touched: no shape, timing or colour.
Drawn frame by frame (0–136) by Lottie's Core Animation and main-thread
engines on iOS and by lottie-android, it is pixel for pixel desktop's
file. Committed compact, SHA-256
`f5a3569121ec8dd22b939898032094a0e5543e0c092d8fb3f739c5db9392d617`.

It keeps the licence desktop records for it: supplied by the project owner on
27 August 2026, upstream and licence not recorded there. Its meaning is
desktop's own: nobody outside can listen to this. It stands over new work
while Private is on (`NewWorkPanel`, the `monkeyHearNoEvil` scene; Steve,
18 December 2026).
`packages/happy-android/app/src/main/res/raw/state_monkey_hear_no_evil.json`
is the same bytes.

## `crow-eating-worm.json`, feedback's thank-you

happy-desktop's, from `packages/happy-desktop-ui/src/assets/animations` at its
`main` on 2 January 2027, byte for byte (SHA-256
`552afcb2eb6c648a6ba5356acdea938c11fb9d21df521230fe7b868a72e4e322`, as
desktop's `PROVENANCE.md` records it). Desktop records it as supplied by the
project owner on 11 November 2026 as `crow eating worm.tgs`, with no author or
licence. Steve chose it for the thank-you (`FeedbackViewController`, the
`crowEatingWorm` scene) on 2 January 2027.

## `memo.json` and `checkmark.json`, documents and todo lists

Not desktop's, and not under `LICENSE` here. Supplied by Steve, the project
owner, on 28 December 2026 for documents and todo lists, as Telegram sticker
files (gzip of Lottie JSON 5.5.2, 512×512, 60 fps): `memo.tgs` ("Memo",
frames 0–176; SHA-256
`200176f939c3d075e9696d567fa579180cd4eabb5aa96c0ef3351dba3e6a47e1`) and
`checkmark.tgs` ("✅", frames 0–180; SHA-256
`4234e829565d50114f2a228cf69afe8d1d5f5497768933393e4794b645136b0b`), and
committed as those files gunzipped, byte for byte. Their `"tgs":1` key stays,
as the other stickers' do. The memo has a track matte, which Lottie draws
(`StateSceneTests`). They replace desktop's 🐣 and 🎊 on New Tab's Document
and Todo list rows (the `memo` and `checkmark` scenes), and a document's or
todo list's row in home's list wears its kind's one, played once, where the
task has no picture of its own. Their author and licence are **not
verified**: confirm them before a release build ships them.

| File             | SHA-256                                                            |
| ---------------- | ------------------------------------------------------------------ |
| `memo.json`      | `6d5ae79b258192b10b378ff8b1cd64164022ec107d2032ac38f7c07bb2454cee` |
| `checkmark.json` | `f4b52290c81e62c6abc5679a597c9e615cae829e3056547be25f88da4e459284` |

## `podcast-mic.json`, voice's sheets

Not desktop's, and not under `LICENSE` here. Supplied with the request for
voice's welcome and paywall (`CallSheetViewController`, the `podcastMic`
scene, so `StateSceneTests` holds its hash too) as a Telegram
sticker file, `podcast mic.tgs` (SHA-256
`eaa5af703130fe10ae3535e1d26f0a8b3fb85355d91d696f7359d55effb95ee9`), and
committed as that file gunzipped, byte for byte (SHA-256
`f90db7a207596916bc5c0b22db6e3ca40f2e24008b015bc654ee1aa5ff724284`). Its
author and licence are **not verified**: confirm them before a release
build ships it. Android ships the same bytes as
`packages/happy-android/app/src/main/res/raw/call_podcast_mic.json`
(`CallSheetTest` checks the hash), under the same caveat.

## `boba.json`, Settings' support row

Not desktop's, and not under `LICENSE` here. Supplied with the request for
the Support Happy row under Profile in an agent connection's Settings
(`SupportBobaArt`) and its page (`SupportViewController`) as a Telegram sticker file, `boba.tgs` (SHA-256
`e7d7715c1fb01ab45ca9126653a755a2664d4fe2fb0d6fc5b95e2dbe0d77f638`), and
committed as that file gunzipped, byte for byte (SHA-256
`ce7d0449e69bb1e3eba1d06b158a945da94ccc07953cd9e5c477650341b48ae9`). Its
author and licence are **not verified**: confirm them before a release
build ships it. `packages/happy-android/app/src/main/res/raw/state_boba.json`
is the same bytes.

## `tickets.json`, the empty Artifacts list

Not desktop's, and not under `LICENSE` here. Supplied by Steve on 7 November
2026 for the Artifacts screen with nothing in it (`ArtifactListItems`, the
`tickets` scene) as a Telegram sticker's Lottie JSON, already decompressed
(`tickets.json`, "26_YELLOWTICKET_amp1", 512×512, 60 fps, frames 60–240), and
committed byte for byte (SHA-256
`8715ac66cadbd7cba548b81f7366e190592a7c515811c0df69d65ac8e9db51d4`). Its
`"tgs":1` key stays, as the TV's, boba's and mic's do; Lottie ignores it, and
a play from progress 0 starts at its in-point, frame 60. Its author and
licence are **not verified**: confirm them before a release build ships it.
Android ships the same bytes for its empty Artifacts list.

## `magic-wand.json`, new work's Task

Not desktop's, and not under `LICENSE` here. Supplied by Kirill on 12
November 2026 for new work's Task (`NewWorkPanel`, the `magicWand` scene;
a bot stands under the robot), replacing the clapper board, as a Telegram
sticker file, `magic wand.tgs` (SHA-256
`26dee01119a276010898ec6f1d6040c9c7330e9cdae172a39277c1869e832ba2`), and
committed as that file gunzipped, byte for byte ("Magic_wand", 512×512,
60 fps, frames 0–180; SHA-256
`6d23637e2b8e7d8374afdd646633965ae03928b2b113033c2b2dd83da23d32d9`). Its
`"tgs":1` key stays, as the other stickers' do. Its author and licence are
**not verified**: confirm them before a release build ships it.
`packages/happy-android/app/src/main/res/raw/state_magic_wand.json` is the
same bytes.

## `record-bin.json`, a cancelled recording

Not desktop's, and not under `LICENSE` here. Telegram-iOS's
`submodules/TelegramUI/Resources/Animations/BinRed.json` (master, fetched
7 November 2026), committed byte for byte (SHA-256
`17347187deec39d484a45cac4dbc0c016ea7f8b2422cbfd3708968f9d100d1ab`): the
recording's red dot jumping into a bin that closes on it, which
`RecordOverlay` plays where a cancelled recording's dot was, as
`ChatTextInputPanelNode` does. Telegram-iOS is GPL-2.0; adapted with
permission from Steve, as the rest of the microphone is.

## `record-lock.json` and `record-lock-wait.json`, the recording's lock

Not desktop's, and not under `LICENSE` here. Telegram-iOS's
`submodules/TelegramUI/Resources/Animations/Lock.json` (SHA-256
`7f54014258403eae59daad48098be0d221d2c8085500d9461c8d8b7613a1bcd6`) and
`LockWait.json` (SHA-256
`60ce28150af8210c0090f0b37f766e38484fc8e2a7302a31fa3c6863f707c1db`), master,
fetched 7 November 2026 and committed byte for byte: `LockView`'s lock,
bobbing while it waits and closing into stop as the finger slides up, which
`RecordOverlay`'s pill draws as Telegram's does. Telegram-iOS is GPL-2.0;
adapted with permission from Steve, as the rest of the microphone is.
