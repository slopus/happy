# The desktop's broadcasts

What happy-desktop's call media (`packages/happy-desktop-app/sources/calls/callMedia.ts`, with
`@moq/hang` 0.22.0 and `@moq/net` 0.22.1) published as participant `p1` of call `c1`, its
frames sealed (`happy-calls-frame-v1`) with the call key of 32 bytes of `0x07`, read raw off a
draft-18 relay by a plain subscriber of `calls/c1/p1`:

- `catalog.json`: the catalog track's one frame, as published (deflated on the wire).
- `frames.hex`: the audio track's first twenty groups, a group per line, each frame in hex as it
  travels: a QUIC varint timestamp in microseconds, then the sealed frame.

`desktop-opus` is Chromium's own Opus encoder on Linux, from its fake microphone. Chromium
encodes AAC only on macOS and Windows, so `desktop-aac` ran the same desktop code with an
`AudioEncoder` that hands out AAC-LC access units from `ffmpeg` (a 440 Hz tone, 48 kHz mono)
the way the macOS encoder does, with its AudioSpecificConfig (`1188`) as the description.
