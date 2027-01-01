# Happy Cloud artwork

Source: `happy-desktop` at `19ed290b868e85e332566e8ccab0f0ad890f549a`,
`packages/happy-desktop-ui/src`. See the original `assets/animations/PROVENANCE.md`
for per-file provenance and its notes about unconfirmed upstream licensing for
cloud-variation, closed-lock, llama and tree. Both original MIT notices travel
with the artwork. These files are local test build assets.

- `sky-{light,dark}.png` are the grain backdrop's original first frame and its
  two CSS overlays (`styles/onboarding-sky.css`), rasterized at 1280 × 800
  in Chromium 149. They contain no text, branding, UI or controls.
- `cloud.png` is the transparent 416 px `assets/brand/cloud-liquid-metal-still.webp`
  decoded to PNG. Its native display size is 208 px.
- Each of the six `CLOUD_DRIFT` scenes uses its own `assets/animations/<name>.json`.
  The 10 × 9 row-major PNG sheets are rendered by `@lottiefiles/dotlottie-web`
  0.78.2 (ThorVG). Set a square render surface at the scene's display size,
  disable interpolation, and sample `min(2 * cell, totalFrames - 1)` for cells
  0…89. This plays three seconds at 30 Hz from the 60 Hz originals. The final
  frame (179, or 177 for tree) is also packed into `rest.png` in 100 px cells,
  top left aligned, in the order used in `splash.blood`. Reduced motion only
  loads the still. This keeps the player, WASM and JSON out of both apps.
