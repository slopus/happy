# Animated scenes

The New Tab's card pictures and new work's art as animated WebP, played by
`AnimatedArtImage` (`ui/components/AnimatedArt.kt`) instead of Lottie. They
are iOS's renders, copied byte for byte from
`packages/happy-ios/Sources/HappyUI/Resources/AnimatedScenes` at commit
`692423941e6674fee8c97d35867326424488491d` (branch `happy/vccg6qaq`), whose `AnimatedScenes-PROVENANCE.md`
says how they were made (`scripts/render-scenes.sh`: Lottie 4.5.2 frames,
60 fps, lossy q75 with lossless alpha, played once, 3x the shown size) and
from which JSON. Render them there and copy them again; never edit them here.
The hatching chick and the confetti ball are from commit
`da73bc5a2e44eec88d48112a350cae0215f854b9` (branch `first-class-documents-ios`).
`wand-90.webp` is not copied: no picture on these screens uses it.

| res/raw | iOS file | SHA-256 |
| ------- | -------- | ------- |
| `state_alien_monster_anim_90.webp` | `alien-monster-90.webp` | `de966462889a7a3c2bf10adbb83a441b5ca8f83b1985a41201684c47690842ca` |
| `state_closed_lock_anim_90.webp` | `closed-lock-90.webp` | `40f6e860c920db1d39125d3815171900f22fe4fc1703413ade018f56d0582821` |
| `state_cloud_variation_anim_90.webp` | `cloud-variation-90.webp` | `683c80ecff9c1772b87a26414d6e74d5a67bceda94c3354146fffcc1d2d6586a` |
| `state_confetti_ball_anim_90.webp` | `confetti-ball-90.webp` | `3d5595982fa5f7163ee196fd705c46e542e66b3f70cf2ba02734e67b54c767e1` |
| `state_hatching_chick_anim_90.webp` | `hatching-chick-90.webp` | `50fc7df86da8c14e409e48a2d16f768cd6ef0bd79adfb5655750a766e7bdc19f` |
| `state_llama_anim_90.webp` | `llama-90.webp` | `0062754a9cc55f88d9ef1a40b14d5ac8c9a16a1fbaff5d36026e03fb1b2f4de8` |
| `state_magic_wand_anim_384.webp` | `magic-wand-384.webp` | `065e4a090d641403e539da2674329a3d8e49f5e3dbe5c393edce9905ef44bf9a` |
| `state_magic_wand_anim_90.webp` | `magic-wand-90.webp` | `d44494f8f86199925148ffae1b6c90508b097c2f82beed88a6a831a962859b68` |
| `state_mirror_ball_anim_90.webp` | `mirror-ball-90.webp` | `4060920b36041d531d62b7a46b59b87dabacea4efc6f5005798a45a6aef15a27` |
| `state_monkey_hear_no_evil_anim_384.webp` | `monkey-hear-no-evil-384.webp` | `fc4634a7f9c6b2b15d518f84d1393a6bdf50202019f8c7c5a8bf9ac3304a8b1d` |
| `state_open_hands_anim_90.webp` | `open-hands-90.webp` | `e22ace95eed4fc72217dd03aa4c0823f123b93bdfffda8ac0fed2616417ac972` |
| `state_owl_anim_90.webp` | `owl-90.webp` | `94e5f824238cf20bda412a6f9afe34fda2d589edb7ba3ee8b3e8492338ef118e` |
| `state_robot_anim_384.webp` | `robot-384.webp` | `a716da088b7fcbce0c53207c5b4abb5ad0c6473f4edfb6142cef6056536f4958` |
| `state_robot_anim_90.webp` | `robot-90.webp` | `190aa0d5d9cc1e4b724edce48657aae3684b5720c62bbb909c2f8e731369d392` |
| `state_sparkles_anim_90.webp` | `sparkles-90.webp` | `7443fdfc85395a9983d7ba052a18f38b59ea23099135651ae8cb96a6483ffb5e` |
| `state_tickets_anim_90.webp` | `tickets-90.webp` | `61ca4b735fdfc7da5a490e640f1f2d93ab544cb93a270f43e55906bf012bfe15` |

## Document and todo list

Two Telegram stickers (`.tgs`: gzipped Lottie 5.5.2, 512x512, 60 fps)
supplied by Steve, the project owner, on 28 Dec 2026 for documents and todo
lists: the New Tab's Document and Todo list pictures
(`ui/conversation/NewTabAnimation.kt`) and the default mark of a task of
either kind without a picture of its own (`ContentMark`,
`ui/content/ContentLook.kt`). Gunzipped and kept unchanged in `res/raw`; no
WebP is rendered for them, so Lottie draws them. Each mark's placeholder, and
its picture with animations off, is its last frame as a 240 px WebP in
`res/drawable-nodpi`, rendered with the stickers and kept as given.

| file | from | SHA-256 |
| ---- | ---- | ------- |
| `res/raw/state_memo.json` (frames 0–176) | `memo.tgs` (`200176f939c3d075e9696d567fa579180cd4eabb5aa96c0ef3351dba3e6a47e1`) | `6d5ae79b258192b10b378ff8b1cd64164022ec107d2032ac38f7c07bb2454cee` |
| `res/raw/state_checkmark.json` (frames 0–180) | `checkmark.tgs` (`4234e829565d50114f2a228cf69afe8d1d5f5497768933393e4794b645136b0b`) | `f4b52290c81e62c6abc5679a597c9e615cae829e3056547be25f88da4e459284` |
| `res/drawable-nodpi/content_memo_still.webp` | `memo-still-240.webp` | `6c1d3511630d0099789483aca0fc9062e5b92894b97b8d7363bc80418cad6458` |
| `res/drawable-nodpi/content_checkmark_still.webp` | `checkmark-still-240.webp` | `cbfb01aefb857bee3971200a2a72dde497001caf7a52e84ce5e1039d5b511abc` |

## Crow eating a worm

The feedback form's thank-you (`StateArt.Reported`). Desktop's
`packages/happy-desktop-ui/src/assets/animations/crow-eating-worm.json` at
commit `6dac339b1f6d0652eafb54570548fa307d008a10`, unchanged: Lottie 5.6.3,
512x512, 60 fps, frames 0–180. Supplied by the project owner as a Telegram
sticker on 11 Nov 2026 (desktop's `assets/animations/PROVENANCE.md`), with no
author or upstream licence recorded in it.

| file | SHA-256 |
| ---- | ------- |
| `res/raw/state_crow_eating_worm.json` | `552afcb2eb6c648a6ba5356acdea938c11fb9d21df521230fe7b868a72e4e322` |
