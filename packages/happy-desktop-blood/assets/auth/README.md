# Happy Cloud artwork

Source: `happy-desktop` at `19ed290b868e85e332566e8ccab0f0ad890f549a`,
`packages/happy-desktop-ui/src`. See the original `assets/animations/PROVENANCE.md`
for per-file provenance and its notes about unconfirmed upstream licensing for
cloud-variation, closed-lock, llama and tree. Both original MIT notices travel
with the artwork. These files are local test build assets.

- `Grain.metal` ports the two passes in Desktop’s `onboardingGrainShader.ts`
  and the composited fades from `styles/onboarding-sky.css`. Use the original
  base and four corner colors from `theme.css`, a top-left coordinate system
  and one third of elapsed seconds. The static packed field is independent of
  time and the palette. The Metal resource contains no app or scheduling code.
  The original Apache 2.0 notice and license are included.
- `sky-{light,dark}{,-2x}.webp` contain the time-zero output of Desktop’s
  `onboardingGrainFieldShader` and `onboardingGrainFragmentShader`. Render
  the field to an RGBA8 texture at 1280 × 800 or 2560 × 1600, then sample
  that texture in the second pass with the five theme colors. Flip the
  framebuffer vertically. Combine the two fades from `styles/onboarding-sky.css`
  over the theme base `B` (`#f4f2ff` or `#06050f`). At each normalized pixel
  center `(u,v)`, set `r` to the length of `((u - 0.5) / 0.44, (v - 0.52) / 0.52)`.
  The halo `a` interpolates from 0.72 at the center to 0.40 at `r = 0.6`
  and zero at `r = 1`. The top fade is `b = 0.56 * max(0, 1 - v / 0.16)`.
  Encode each channel `round(B + (shader - B) * (1-a) * (1-b))` as lossless
  RGB WebP. No controls, logo or Lottie artwork are part of the sky.
- `cloud.png` is the transparent 416 px `assets/brand/cloud-liquid-metal-still.webp`
  decoded to PNG. `cloud-208.png` uses the original Liquid Metal shader at
  208 × 208 backing pixels, with the same data texture and `u_time = 0`.
  The shader’s canvas-dependent blur differs at these two resolutions.
- `metal-00.webp` through `metal-09.webp` are sampled from the original
  `liquidMetalShader.ts`, using `assets/brand/cloud-liquid-metal.png` as its data
  texture without color management. The source shader attributes Paper Shaders
  (Apache License 2.0). Render the source at 208 × 208 for `u_time = frame / 30`,
  frames 0…119. Flip the framebuffer vertically, unpremultiply, and pack each
  set of twelve into a 4 × 3 sheet with one transparent pixel on each edge of
  every cell. Play forward and back so the repeat has no discontinuity. Only
  the active and approaching sheets are requested.
- `color-light.webp` and `color-dark.webp` derive from `onboardingGrainShader.ts`,
  with Desktop’s actual palette and a shared 1280 × 800 offscreen field.
  Compute changes relative to frame zero at 2, 4, 6, 8, 10 and 12 seconds,
  with `u_time = seconds / 3`, as in `onboardingGrainRenderer.ts`. Preserve
  the grain by storing the corner color changes as transparent overlays.
  Each of six cells in a 3 × 2 sheet contains 320 × 240 samples for the
  upper-right and lower-left corners, stacked vertically. The shared view
  blends between samples, then retraces them. This is a bounded approximation
  of Desktop’s continuously evaluated shaders. Reduced motion uses the original
  sky and Cloud stills without requesting the motion strips.
- Each of the six `CLOUD_DRIFT` scenes uses its own `assets/animations/<name>.json`.
  The 10 × 9 row-major PNG sheets are rendered by `@lottiefiles/dotlottie-web`
  0.78.2 (ThorVG). Set a square render surface at the scene's display size,
  disable interpolation, and sample `min(2 * cell, totalFrames - 1)` for cells
  0…89. This plays three seconds at 30 Hz from the 60 Hz originals. The final
  frame (179, or 177 for tree) is also packed into `rest.png` in 100 px cells,
  top left aligned, in the order used in `splash.blood`. Reduced motion only
  loads the still. `start.png` uses the same layout for the first frames,
  which hold during each scene’s independent delay. This keeps the player,
  WASM and JSON out of both apps.
