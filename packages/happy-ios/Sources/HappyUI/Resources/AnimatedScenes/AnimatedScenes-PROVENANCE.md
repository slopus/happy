# Animated scenes provenance

The New Tab page's card emoji, new work's art, and a document's or todo
list's face in home's list (`ContentSceneMark`, the 30 pt `-90` files), pre-rendered from the
Lottie scenes beside them in `../Animations` (whose `PROVENANCE.md` and
`LICENSE` say where those came from), so the page draws them without Lottie
(`AnimatedSceneView`). Nothing was re-drawn: each frame is Lottie 4.5.2's own
main-thread engine drawing the scene (the same Lottie the app links).

`scripts/render-scenes.sh` makes them all again from the JSON:

- animated WebP, lossy at quality 75 (`img2webp -lossy -q 75 -m 4`,
  libwebp 1.6.0) with lossless alpha, played once (loop count 1);
- every frame at the scenes' own 60 fps, on their own clock, so each lasts
  exactly as long as its Lottie; identical frames in a row are merged by the
  encoder into one longer one, so some files count fewer frames;
- 3x the points they are shown at: a New Tab card's 30 pt is 90 px
  (`-90`), new work's art's 128 pt is 384 px (`-384`).

Android ships the same bytes, so both platforms draw the same files. A
changed source JSON, a new size or a new scene means rendering again and
updating this table (`scripts/render-scenes.sh --provenance` prints it).

| File | SHA-256 | Frames | Source | Source SHA-256 |
| ---- | ------- | ------ | ------ | -------------- |
| `robot-90.webp` | `190aa0d5d9cc1e4b724edce48657aae3684b5720c62bbb909c2f8e731369d392` | 180 at 60 fps, 90 px | `robot.json` | `eeabc392ba20328ce97452eb826dddf3e306129e360ce4847c3b48470ffc053b` |
| `mirror-ball-90.webp` | `4060920b36041d531d62b7a46b59b87dabacea4efc6f5005798a45a6aef15a27` | 171 at 60 fps, 90 px | `mirror-ball.json` | `58f32f20c8ac9d81f1cc403f6a473e1ff4480cd6aff986d1327efcc95d060a81` |
| `open-hands-90.webp` | `e22ace95eed4fc72217dd03aa4c0823f123b93bdfffda8ac0fed2616417ac972` | 179 at 60 fps, 90 px | `open-hands.json` | `7b5b9d98156057d2fb4cb895f0a462e943942be190dd0a302935e2ef306420b4` |
| `magic-wand-90.webp` | `d44494f8f86199925148ffae1b6c90508b097c2f82beed88a6a831a962859b68` | 180 at 60 fps, 90 px | `magic-wand.json` | `6d23637e2b8e7d8374afdd646633965ae03928b2b113033c2b2dd83da23d32d9` |
| `sparkles-90.webp` | `7443fdfc85395a9983d7ba052a18f38b59ea23099135651ae8cb96a6483ffb5e` | 180 at 60 fps, 90 px | `sparkles.json` | `b14e504ce3467a6ba1c519348dee9fc4e05286b9e4f058f33df9175865bde4b9` |
| `owl-90.webp` | `94e5f824238cf20bda412a6f9afe34fda2d589edb7ba3ee8b3e8492338ef118e` | 131 at 60 fps, 90 px | `owl.json` | `95402270d116a310aa4b1606f88a2bbc79d2b4d947b5d84181c0b126c7aaba59` |
| `tickets-90.webp` | `61ca4b735fdfc7da5a490e640f1f2d93ab544cb93a270f43e55906bf012bfe15` | 180 at 60 fps, 90 px | `tickets.json` | `8715ac66cadbd7cba548b81f7366e190592a7c515811c0df69d65ac8e9db51d4` |
| `cloud-variation-90.webp` | `683c80ecff9c1772b87a26414d6e74d5a67bceda94c3354146fffcc1d2d6586a` | 180 at 60 fps, 90 px | `cloud-variation.json` | `4833ea8c714e353818667d8c8e39ce807273e86c79c2d473f2331a00526600aa` |
| `llama-90.webp` | `0062754a9cc55f88d9ef1a40b14d5ac8c9a16a1fbaff5d36026e03fb1b2f4de8` | 177 at 60 fps, 90 px | `llama.json` | `ff16ee4b8a19a782b5e5b12dbe103d145410f16b8801af5723b6636c56a0a0ff` |
| `wand-90.webp` | `748107a4c4ba495fff72f733e00e4a4575fe75e2f8138212051757259b39b0e1` | 176 at 60 fps, 90 px | `wand.json` | `8de70508fe1ebdeb08fc7005820329696f28ec84adc94f3cc4362cf7d3e72870` |
| `alien-monster-90.webp` | `de966462889a7a3c2bf10adbb83a441b5ca8f83b1985a41201684c47690842ca` | 180 at 60 fps, 90 px | `alien-monster.json` | `e0875ef4ae4aa214a3d9de567ea39e9429465addabc91d177ea883302146ae89` |
| `closed-lock-90.webp` | `40f6e860c920db1d39125d3815171900f22fe4fc1703413ade018f56d0582821` | 162 at 60 fps, 90 px | `closed-lock.json` | `f6087f51de1ccc7dea5cfb9853292bc14271e86e9390a8fbc9514b31b32a0ad8` |
| `memo-90.webp` | `2e0eced25f0b2765250980a68320050f334d31e87fd9d1b1fc9b14f50dfcce92` | 172 at 60 fps, 90 px | `memo.json` | `6d5ae79b258192b10b378ff8b1cd64164022ec107d2032ac38f7c07bb2454cee` |
| `checkmark-90.webp` | `65896604a6d206e8468e0c6910f9f270b5ce3378b3b3c57cf8ea77a0fad8a87d` | 152 at 60 fps, 90 px | `checkmark.json` | `f4b52290c81e62c6abc5679a597c9e615cae829e3056547be25f88da4e459284` |
| `tv-90.webp` | `13f6840615a8ed64f706b955f7fbd93796fb39a31261077c6d88ee453fbdd6bb` | 180 at 60 fps, 90 px | `tv.json` | `3aad5efeefedef3fcbb2020a12873a40866141ec898a05f7eb67f15482f765fe` |
| `magic-wand-384.webp` | `065e4a090d641403e539da2674329a3d8e49f5e3dbe5c393edce9905ef44bf9a` | 180 at 60 fps, 384 px | `magic-wand.json` | `6d23637e2b8e7d8374afdd646633965ae03928b2b113033c2b2dd83da23d32d9` |
| `robot-384.webp` | `a716da088b7fcbce0c53207c5b4abb5ad0c6473f4edfb6142cef6056536f4958` | 180 at 60 fps, 384 px | `robot.json` | `eeabc392ba20328ce97452eb826dddf3e306129e360ce4847c3b48470ffc053b` |
| `monkey-hear-no-evil-384.webp` | `fc4634a7f9c6b2b15d518f84d1393a6bdf50202019f8c7c5a8bf9ac3304a8b1d` | 137 at 60 fps, 384 px | `monkey-hear-no-evil.json` | `f5a3569121ec8dd22b939898032094a0e5543e0c092d8fb3f739c5db9392d617` |
