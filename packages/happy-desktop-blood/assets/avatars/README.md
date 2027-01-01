# Connection avatar stills

These 200 server avatars come from the [Crafted Studios](https://shaders.craftedstudios.co) stills bundled in `happy-desktop-ui/src/assets/avatar-placeholders` at `19ed290b868e85e332566e8ccab0f0ad890f549a`, licensed under the [MIT license](LICENSE.txt). Each `avatar-placeholder-NNN.webp` is converted to a 72 × 72 sRGB PNG named by its one-based number. Its 20 px transparent corners match a 36 px connection tile with a 10 px radius at 2×. The shared Blood code selects the same image as Desktop from the server identity.

## Live generated avatars

The [Desktop renderer](https://github.com/slopus/happy-desktop/tree/19ed290b868e85e332566e8ccab0f0ad890f549a/packages/happy-desktop-ui/src/avatarShader) contains the original GLSL shaders and the ordered Crafted Studios parameters. Run `python3 -B tests/shell/extract-avatars.py /path/to/happy-desktop` from this package to regenerate them. Append `--check` to compare bytes. The [MIT notice](shader/LICENSE.txt) travels with the shaders and table.

`shader/table.json` contains all 200 entries in Desktop order. The zero-based index is the UTF-8 FNV-1a seed hash followed by MurmurHash3 fmix32 modulo 200. Still filenames start at 1. The shader parameters do not change between light and dark appearances. The shell supplies the original clip and top-left logical coordinates. A host that cannot draw this index returns false and the same clip receives the corresponding still.

Each renderer shares one page clock. Draw at 8 Hz, choosing at most the 32 largest visible tiles. Use `min(512, ceil(side * devicePixelRatio))` pixels. Time in seconds advances at 1× through 48 logical pixels and 0.75× above it. The shader adds the table phase once. Use warp and scale 1, grain `0.07 * min(1, pixels / 384)` and grain cell `max(1, pixels / 540)`. Hold time at zero for reduced motion, battery or software WebGL and stop scheduling while hidden or fully clipped. When the preference is off draw the original still. Uploaded photos, emoji and content animations have separate rendering paths.
