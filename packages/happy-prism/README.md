# Happy Prism

The Happy scanner reads a rotating H on the opening Desktop screen, alongside its ordinary QR decoder. A scan locates a waiting request. The signed computer document, account approval, emoji comparison, sealed grant and proof of key possession remain part of sign-in.

## Optical format

1. Compute SHA-256 over the ASCII string `happy-prism:v1` followed by a line feed and the 32 raw bytes of the request's Ed25519 public key. Use the first ten characters of the unpadded base64url digest, equivalent to its first 60 bits in network order. Keep this fingerprint separate from the relay ID.
2. Split the 60 bits into four 15-bit chunks, most significant first. Compute CRC-16 over those 60 bits, MSB first, initial register `0xffff`, feedback polynomial `0x1021`, no reflection and no final XOR. The checksum detects scan errors. It has no security role.
3. Each displayed word has its page index in bits 20–19, the corresponding CRC nibble in bits 18–15 and the 15-bit chunk in bits 14–0. The first page has index zero and the high CRC nibble. Read the seven 3-bit symbols from least significant to most significant down the left leg, down the right leg, then the center. Their colors are rose, orange, gold, mint, cyan, blue, violet and pink.
4. Decode from stable views in any order. Duplicate indices replace stale samples. The camera supplies an upright rotation and a center crop. The decoder locates the H independently, checks the cutouts, samples face interiors and rejects uncertain colors. A 1.6 second gap, a 14.5 second total collection window or an explicit scanner reset clears progress. A page requires three consistent reads spanning at least 110 ms.

## Lifecycle and privacy

Home creates a normal ephemeral sign-in request, then enables Prism lookup using its full public key. Only a waiting, enabled, unexpired request can be found. A QR-only request has no Prism registration. A stable page zero can send a rate-limited anonymous wake hint containing its 19 low bits. Several displays may wake together. This hint is never evidence for granting a sign-in. Require all four pages and the CRC before lookup.

POST the ten characters to the build's fixed Accounts service. Require a canonical full-length public key in the response and independently recompute its fingerprint. Route only a match into the existing signed sign-in request flow. Neither a wake nor a lookup can sign the user in. Keep images, partial values, fingerprints, relay IDs and keys out of logs, URLs and analytics. Do not transmit camera frames. The ordinary QR route stays available.

## Verification

Use an unsigned local development build and a test identity on an isolated relay. Test one phone at a time against fresh Home requests. On each device record OS, display brightness, distance, angle, lighting, time to first movement, time to four views, retries and any incorrect acceptance. Do not record or share real sign-in codes. Exercise start before and after wake, background and resume, expiry while scanning, nonmatching emoji, cancellation, and the QR path. Verify local confirmation before installing any new account. Synthetic optics and simulator builds cannot establish physical camera reliability.
