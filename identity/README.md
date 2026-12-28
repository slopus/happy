# Happy identity

Happy's logos, icons and brand images in one place.

These files are for reference and reuse. The apps and the website still ship
their own, so changing one here changes nothing in a product. When a
shipped asset changes, update its copy here too.

See the [brand book](brand-book/README.md) for how to use the logo, the slogan and our
voice, and [social descriptions](brand-book/social.md) for ready-made copy.

## What to use

| Folder | What it is | Source |
| --- | --- | --- |
| `mark/` | The H mark, black and white. Prefer the SVGs. The `16px` files are the solid H for 16 px icons only. | `slopus.github.io`: `notes/brand/mark.svg` |
| `logotype/` | The pixel "HAPPY" logotype, near-black (`#18171c`) and white, 5895 px wide | `packages/happy-ios/Sources/HappyUI/Resources/Images/` |
| `icons/` | The app icon in three styles: `light`, `dark` and `stars` | Rendered from `mark/mark-black.svg`; star field from the iOS app icon |
| `textures/` | Ten textured icons, each as an animated SVG and a still 1024 px PNG | Drawn for this folder. Rules in the [brand book](brand-book/README.md#textures-and-motion) |
| `mascot/` | The otter | `.github/mascot.png` |
| `cloud/` | The liquid metal cloud | `happy-desktop`: `packages/happy-desktop-ui/src/assets/brand/` |

Paths without a repository name are in this repository.
`mark/mark-white.svg` is `mark-black.svg` with a white fill, and the mark PNGs are
rendered from the SVGs.

Use black files on light backgrounds and white files on dark ones.

## Icons

Every style has the same files, with the mark at the same size and position:

| File | Use |
| --- | --- |
| `apple-icon-1024.png` | App icon for Apple platforms: full square, the system rounds it |
| `apple-touch-icon.png` | iOS home screen icon for websites, 180 px |
| `favicon.svg` | Browser favicon |
| `favicon.ico` | Browser favicon, 16, 32 and 48 px |
| `favicon-16x16.png` | Browser favicon, 16 px, solid H |
| `favicon-32x32.png` | Browser favicon, 32 px |
| `favicon-96x96.png` | Browser favicon, 96 px |

The mark always has one stem of padding. At 32 px its seams are
slightly wider so they stay visible, and at 16 px the H is solid. See
[Small sizes](brand-book/README.md#small-sizes).

## Colors

The website's palette, from `src/happy-home.css` in `slopus.github.io`:

| Role | Light | Dark |
| --- | --- | --- |
| Background | `#f4f2ff` | `#06050f` |
| Ink | `#14112e` | `#ffffff` |
| Accent | `#5b21b6` | `#c4b5fd` |
| Gradient | `#818cf8` `#c4b5fd` `#93c5fd` `#a78bfa` | `#4338ca` `#7c3aed` `#1d4ed8` `#2a00ff` |

## Fonts

Bricolage Grotesque for the "Happy" wordmark on the website, IBM Plex Sans for
text and IBM Plex Mono for code. The files are in
[`packages/happy-ios/Sources/HappyDrawing/Resources/Fonts`](../packages/happy-ios/Sources/HappyDrawing/Resources/Fonts).

## Store screenshots

App Store and Google Play screenshots are in
[`packages/store-assets`](../packages/store-assets).
