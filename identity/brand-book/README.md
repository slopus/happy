# Happy brand book

How to use the Happy logo and how to describe Happy. The files are in
[`identity`](../README.md).

## The mark

The mark is an H made of seven blocks. Use these names for its parts:

- **Stem:** one of the two vertical strokes. Its width is the unit for all spacing.
- **Crossbar:** the block that joins the stems.
- **Seam:** the thin gap between blocks.

![The H mark with its stems, crossbar and seams labelled](anatomy.svg)

## Clear space

**An icon always has padding of exactly one stem on every side.** Nothing else
goes in that space except the background.

![An icon with one stem of padding on every side](clear-space.svg)

To place the mark in a square icon:

- The mark is **61.5%** of the icon's width.
- The padding is **19.25%** on each side.
- In a 1024 px icon, that is a 630 px mark with 197 px of padding.

![One stem of padding is right; less or more is wrong](padding.svg)

The files in [`mark`](../mark) are cropped to the mark and have no padding. Add it
when you make an icon, or use a ready-made one from [`icons`](../icons).

## Corner radius

The mark and the tile behind it each have their own radius.

| | Default | Range |
| --- | --- | --- |
| Mark | ⅓ stem | ⅕ to ½ stem |
| Tile | 22.5% of its width | 0 to 25.7%, or a circle |

Use the defaults unless the icon sits next to shapes with clearly different
corners.

### Mark

![The mark with corners of one fifth, one third and one half of a stem](mark-radius.svg)

- **Round only the four outer corners,** all by the same amount. Every other corner
  stays square.
- **Go tighter,** down to ⅕ stem, next to square or sharp-edged shapes.
- **Go rounder,** up to ½ stem, next to pills, circles and soft shapes.
- **Stay in the range.** With square corners the mark loses its shape, and past
  ½ stem the outer blocks stop looking like blocks.

### Tile

![A square tile, the default, the roundest allowed, and a circle](tile-radius.svg)

- **Match the neighbours.** If the icon sits in a row of icons or cards, use the same
  percentage as they do, within the range.
- **Use 0 when the system rounds the icon,** as Apple platforms do.
- **Stop at 25.7%.** There the tile's corner and the mark's corner share a centre, so
  the padding is one stem all the way round. Any rounder and the corner cuts into
  the clear space.
- **In a circle, shrink the mark to 51% of the width.** That keeps one stem between
  the mark's corners and the edge.

![Tile corner and mark corner one stem apart](concentric.svg)

The 25.7% and 51% limits assume the default ⅓-stem mark.

| Icon size | Default tile radius | Roundest |
| --- | --- | --- |
| 16 px | 4 px | 4 px |
| 32 px | 7 px | 8 px |
| 48 px | 11 px | 12 px |
| 96 px | 22 px | 25 px |
| 180 px | 41 px | 46 px |
| 1024 px | 230 px | 263 px |

### When you change a radius

Change the radius only. The mark's proportions, seams and one-stem padding stay the
same.

## Small sizes

**At 16 px, the mark is a solid H with no seams.** The seams would be thinner than a
pixel there and blur into gray. The padding is still one stem.

![The 16 px icon is a solid H; the 32 px icon has seams](small-sizes.svg)

| Icon size | Mark | Stem | Crossbar | Seams | Padding |
| --- | --- | --- | --- | --- | --- |
| 16 px | Solid | 3 px | 2 px | None | 3 px |
| 32 px | Seven blocks | 6 px | 6 px | 1 px | 6 px |
| Larger | Seven blocks | Normal proportions | Normal proportions | Normal proportions | One stem |

- **Use the solid H at 16 px only.** From 32 px up, always use the mark with seams.
- **Don't scale it.** It is drawn to line up with a 16 px grid.
- **The crossbar is thinner than the stems on purpose.** Two pixels sit exactly in
  the middle and keep the openings clear.

Ready-made files: `favicon-16x16.png`, `favicon-32x32.png` and `favicon.ico` in each
[`icons`](../icons) folder. For the solid H without a tile, use
[`mark-16px-black.svg`](../mark/mark-16px-black.svg) or
[`mark-16px-white.svg`](../mark/mark-16px-white.svg) at 10 × 10 px.

## Icon styles

| | Light | Dark | Stars |
| --- | --- | --- | --- |
| | <img src="../icons/light/favicon-96x96.png" width="96" alt="Light icon"> | <img src="../icons/dark/favicon-96x96.png" width="96" alt="Dark icon"> | <img src="../icons/stars/favicon-96x96.png" width="96" alt="Stars icon"> |
| Mark | Black | White | White |
| Background | White | Black | Star field |

Apple icons are full squares, because the system rounds the corners. Favicons
have rounded corners built in.

## Textures and motion

**The shape is fixed. The surface is free.** The icon can take any texture and any
animation, as long as it is still clearly our H.

| <img src="../textures/lavender.svg" width="140" alt="Happy icon, Lavender"> | <img src="../textures/stars.svg" width="140" alt="Happy icon, Stars"> | <img src="../textures/chrome.svg" width="140" alt="Happy icon, Chrome"> | <img src="../textures/boot.svg" width="140" alt="Happy icon, Boot"> | <img src="../textures/water.svg" width="140" alt="Happy icon, Water"> |
| :---: | :---: | :---: | :---: | :---: |
| **Lavender**<br>Our website gradient, drifting | **Stars**<br>Twinkling, with a shooting star | **Chrome**<br>Light sliding across metal | **Boot**<br>The blocks switch on one by one | **Water**<br>Slow waves, half over the mark |
| <img src="../textures/halftone.svg" width="140" alt="Happy icon, Halftone"> | <img src="../textures/contours.svg" width="140" alt="Happy icon, Contours"> | <img src="../textures/lava.svg" width="140" alt="Happy icon, Lava"> | <img src="../textures/foil.svg" width="140" alt="Happy icon, Foil"> | <img src="../textures/phosphor.svg" width="140" alt="Happy icon, Phosphor"> |
| **Halftone**<br>Print dots swelling in a wave | **Contours**<br>Map lines spreading outward | **Lava**<br>Warm blobs rising inside the mark | **Foil**<br>Holographic color shifting | **Phosphor**<br>An old screen, scanlines and all |

Use these ten or make your own. Each is in [`textures`](../textures) as an animated SVG
with rounded corners and a square 1024 px PNG for places that can't animate.

### What never changes

- **The mark's shape:** seven blocks, the seams and the corner radius.
- **One stem of padding.** Texture may fill the background there. Nothing else may.
- **The mark stays put.** It doesn't move, spin, stretch or change size. Light, color
  and texture move across it or behind it.

### Making a new one

- **Give the texture one home,** the mark or the background. Keep the other plain or
  nearly plain, so the H reads at a glance.
- **Keep the contrast high.** Squint at it. If the H gets lost in the texture, change the
  colors. Blocks may dim briefly, as in Boot, but the full H shows for most of the loop.
- **Move slowly and loop without a jump.** Ours loop in 6 or 12 seconds. Never flash or
  strobe.
- **Make the still good on its own.** Many places show only one frame, and people who
  turn on reduced motion see the still.
- **Match the moment.** Pick a texture that fits the event, feature or place.

### When to use the plain icon

- **At 32 px and below.** Texture turns to noise there. See [Small sizes](#small-sizes).
- **When several animated icons would be on screen.** Animate one and keep the rest
  still.
- **When you aren't sure.** [Light, dark and stars](#icon-styles) are the defaults.

## Slogan and voice

> **Computers are fun again**

- **Use it word for word.** Don't add to it, swap words or put an exclamation mark
  after it.
- **Use a capital C in text.** In large display type, all lowercase is fine:
  "computers are fun again".
- **Say it once** per page, post or profile.
- **Follow it with what Happy is.** The slogan doesn't explain the product.

| Need | Line |
| --- | --- |
| Slogan | Computers are fun again |
| What it is | A group chat that has a computer |
| Who it's for | One group chat for your friends, your team, and your agents |
| For work audiences | One place for you, your team, and your agents |

**How we sound:**

- **Talk about people making things together,** not about productivity. No "10x", "ship
  faster" or "supercharge your workflow".
- **Use plain words and real examples.** "Fix the checkout bug", not "agentic
  workflows".
- **Be funny when it fits,** but say what Happy does too.

Descriptions for each platform are in [Social descriptions](social.md).
