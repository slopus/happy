import Foundation

/// ThumbHash's decoder (github.com/evanw/thumbhash, MIT, `thumbHashToRGBA`
/// in thumbhash@0.1.1), which expo-image uses for the placeholder it shows
/// while a profile picture loads. Pure arithmetic: the UI turns the pixels
/// into an image.
public enum ThumbHash {
    public struct Image: Equatable, Sendable {
        public var width: Int
        public var height: Int
        /// Straight (not premultiplied) RGBA, row by row.
        public var rgba: [UInt8]
    }

    /// Decodes the base64 form the server stores; nil when it is not one.
    public static func decode(base64: String) -> Image? {
        bytes(base64: base64).flatMap(decode)
    }

    /// The hash's bytes from base64, padded or not, standard or URL-safe.
    public static func bytes(base64: String) -> [UInt8]? {
        var padded = base64.trimmingCharacters(in: .whitespacesAndNewlines)
            .replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        padded += String(repeating: "=", count: (4 - padded.count % 4) % 4)
        guard let data = Data(base64Encoded: padded), data.count >= 5 else { return nil }
        return [UInt8](data)
    }

    /// The picture's width over height as the hash's header carries it; nil
    /// when it is not a hash. A view takes its shape from this before the
    /// picture arrives.
    public static func aspectRatio(base64: String) -> Double? {
        bytes(base64: base64).map(approximateAspectRatio)
    }

    public static func decode(_ hash: [UInt8]) -> Image? {
        guard hash.count >= 5 else { return nil }
        func byte(_ index: Int) -> Int { index < hash.count ? Int(hash[index]) : 0 }

        let header24 = byte(0) | (byte(1) << 8) | (byte(2) << 16)
        let header16 = byte(3) | (byte(4) << 8)
        let lDC = Double(header24 & 63) / 63
        let pDC = Double((header24 >> 6) & 63) / 31.5 - 1
        let qDC = Double((header24 >> 12) & 63) / 31.5 - 1
        let lScale = Double((header24 >> 18) & 31) / 31
        let hasAlpha = (header24 >> 23) != 0
        let pScale = Double((header16 >> 3) & 63) / 63
        let qScale = Double((header16 >> 9) & 63) / 63
        let isLandscape = (header16 >> 15) != 0
        let lx = max(3, isLandscape ? (hasAlpha ? 5 : 7) : header16 & 7)
        let ly = max(3, isLandscape ? header16 & 7 : (hasAlpha ? 5 : 7))
        let aDC = hasAlpha ? Double(byte(5) & 15) / 15 : 1
        let aScale = Double(byte(5) >> 4) / 15

        // The AC terms are nibbles, low first, boosted 1.25× for colour.
        let acStart = hasAlpha ? 6 : 5
        var acIndex = 0
        func decodeChannel(_ nx: Int, _ ny: Int, _ scale: Double) -> [Double] {
            var ac: [Double] = []
            for cy in 0..<ny {
                var cx = cy == 0 ? 1 : 0
                while cx * ny < nx * (ny - cy) {
                    let nibble = (byte(acStart + (acIndex >> 1)) >> ((acIndex & 1) << 2)) & 15
                    acIndex += 1
                    ac.append((Double(nibble) / 7.5 - 1) * scale)
                    cx += 1
                }
            }
            return ac
        }
        let lAC = decodeChannel(lx, ly, lScale)
        let pAC = decodeChannel(3, 3, pScale * 1.25)
        let qAC = decodeChannel(3, 3, qScale * 1.25)
        let aAC = hasAlpha ? decodeChannel(5, 5, aScale) : []

        let ratio = approximateAspectRatio(hash)
        let width = Int((ratio > 1 ? 32 : 32 * ratio).rounded(.toNearestOrAwayFromZero))
        let height = Int((ratio > 1 ? 32 / ratio : 32).rounded(.toNearestOrAwayFromZero))
        guard width > 0, height > 0 else { return nil }
        var rgba = [UInt8](repeating: 0, count: width * height * 4)
        let columns = max(lx, hasAlpha ? 5 : 3)
        let rows = max(ly, hasAlpha ? 5 : 3)
        // The reference works these out for every pixel; they depend only on
        // the column or the row, so here each is worked out once.
        let fxs = (0..<width).map { x in
            (0..<columns).map { cx in cos(Double.pi / Double(width) * (Double(x) + 0.5) * Double(cx)) }
        }
        let fys = (0..<height).map { y in
            (0..<rows).map { cy in cos(Double.pi / Double(height) * (Double(y) + 0.5) * Double(cy)) }
        }
        var i = 0
        for y in 0..<height {
            let fy = fys[y]
            for x in 0..<width {
                let fx = fxs[x]
                var l = lDC, p = pDC, q = qDC, a = aDC
                var j = 0
                for cy in 0..<ly {
                    let fy2 = fy[cy] * 2
                    var cx = cy == 0 ? 1 : 0
                    while cx * ly < lx * (ly - cy) {
                        l += lAC[j] * fx[cx] * fy2
                        cx += 1
                        j += 1
                    }
                }
                j = 0
                for cy in 0..<3 {
                    let fy2 = fy[cy] * 2
                    var cx = cy == 0 ? 1 : 0
                    while cx < 3 - cy {
                        let f = fx[cx] * fy2
                        p += pAC[j] * f
                        q += qAC[j] * f
                        cx += 1
                        j += 1
                    }
                }
                if hasAlpha {
                    j = 0
                    for cy in 0..<5 {
                        let fy2 = fy[cy] * 2
                        var cx = cy == 0 ? 1 : 0
                        while cx < 5 - cy {
                            a += aAC[j] * fx[cx] * fy2
                            cx += 1
                            j += 1
                        }
                    }
                }
                let b = l - 2.0 / 3.0 * p
                let r = (3 * l - b + q) / 2
                let g = r - q
                rgba[i] = channel(r)
                rgba[i + 1] = channel(g)
                rgba[i + 2] = channel(b)
                rgba[i + 3] = channel(a)
                i += 4
            }
        }
        return Image(width: width, height: height, rgba: rgba)
    }

    /// `rgbaToThumbHash`: straight RGBA, row by row, at most 100×100. The
    /// phone makes a send's own, so its tile shows the same blur while it
    /// goes as the server's copy does once it is there.
    public static func encode(width w: Int, height h: Int, rgba: [UInt8]) -> [UInt8]? {
        guard w > 0, h > 0, w <= 100, h <= 100, rgba.count >= w * h * 4 else { return nil }
        // JavaScript's Math.round: halves go up.
        func round(_ value: Double) -> Int { Int((value + 0.5).rounded(.down)) }
        let count = w * h
        var avgR = 0.0, avgG = 0.0, avgB = 0.0, avgA = 0.0
        for i in 0..<count {
            let alpha = Double(rgba[i * 4 + 3]) / 255
            avgR += alpha / 255 * Double(rgba[i * 4])
            avgG += alpha / 255 * Double(rgba[i * 4 + 1])
            avgB += alpha / 255 * Double(rgba[i * 4 + 2])
            avgA += alpha
        }
        if avgA > 0 { avgR /= avgA; avgG /= avgA; avgB /= avgA }

        let hasAlpha = avgA < Double(count)
        let lLimit = hasAlpha ? 5.0 : 7.0
        let longest = Double(max(w, h))
        let lx = max(1, round(lLimit * Double(w) / longest))
        let ly = max(1, round(lLimit * Double(h) / longest))
        var l = [Double](repeating: 0, count: count), p = l, q = l, a = l
        // Composited atop the average colour.
        for i in 0..<count {
            let alpha = Double(rgba[i * 4 + 3]) / 255
            let r = avgR * (1 - alpha) + alpha / 255 * Double(rgba[i * 4])
            let g = avgG * (1 - alpha) + alpha / 255 * Double(rgba[i * 4 + 1])
            let b = avgB * (1 - alpha) + alpha / 255 * Double(rgba[i * 4 + 2])
            l[i] = (r + g + b) / 3
            p[i] = (r + g) / 2 - b
            q[i] = r - g
            a[i] = alpha
        }

        // The DCT: a constant term and the varying ones, normalised to 0...1.
        func encodeChannel(_ channel: [Double], _ nx: Int, _ ny: Int) -> (dc: Double, ac: [Double], scale: Double) {
            var dc = 0.0, ac: [Double] = [], scale = 0.0
            var fx = [Double](repeating: 0, count: w)
            for cy in 0..<ny {
                var cx = 0
                while cx * ny < nx * (ny - cy) {
                    var f = 0.0
                    for x in 0..<w { fx[x] = cos(Double.pi / Double(w) * Double(cx) * (Double(x) + 0.5)) }
                    for y in 0..<h {
                        let fy = cos(Double.pi / Double(h) * Double(cy) * (Double(y) + 0.5))
                        for x in 0..<w { f += channel[x + y * w] * fx[x] * fy }
                    }
                    f /= Double(count)
                    if cx > 0 || cy > 0 {
                        ac.append(f)
                        scale = max(scale, abs(f))
                    } else {
                        dc = f
                    }
                    cx += 1
                }
            }
            if scale > 0 { ac = ac.map { 0.5 + 0.5 / scale * $0 } }
            return (dc, ac, scale)
        }
        let lc = encodeChannel(l, max(3, lx), max(3, ly))
        let pc = encodeChannel(p, 3, 3)
        let qc = encodeChannel(q, 3, 3)
        let ac = hasAlpha ? encodeChannel(a, 5, 5) : nil

        let isLandscape = w > h
        let header24 = round(63 * lc.dc) | (round(31.5 + 31.5 * pc.dc) << 6) | (round(31.5 + 31.5 * qc.dc) << 12)
            | (round(31 * lc.scale) << 18) | ((hasAlpha ? 1 : 0) << 23)
        let header16 = (isLandscape ? ly : lx) | (round(63 * pc.scale) << 3) | (round(63 * qc.scale) << 9) | ((isLandscape ? 1 : 0) << 15)
        var hash = [header24 & 255, (header24 >> 8) & 255, header24 >> 16, header16 & 255, header16 >> 8]
        if let ac { hash.append(round(15 * ac.dc) | (round(15 * ac.scale) << 4)) }
        let acStart = hash.count
        var acIndex = 0
        for terms in [lc.ac, pc.ac, qc.ac] + (ac.map { [$0.ac] } ?? []) {
            for f in terms {
                let at = acStart + (acIndex >> 1)
                if at == hash.count { hash.append(0) }
                hash[at] |= round(15 * f) << ((acIndex & 1) << 2)
                acIndex += 1
            }
        }
        return hash.map { UInt8($0 & 255) }
    }

    /// `encode`, as the base64 the server stores.
    public static func encodeBase64(width: Int, height: Int, rgba: [UInt8]) -> String? {
        encode(width: width, height: height, rgba: rgba).map { Data($0).base64EncodedString() }
    }

    /// `thumbHashToApproximateAspectRatio`.
    public static func approximateAspectRatio(_ hash: [UInt8]) -> Double {
        guard hash.count >= 5 else { return 1 }
        let header = Int(hash[3])
        let hasAlpha = hash[2] & 0x80 != 0
        let isLandscape = hash[4] & 0x80 != 0
        let lx = isLandscape ? (hasAlpha ? 5 : 7) : header & 7
        let ly = isLandscape ? header & 7 : (hasAlpha ? 5 : 7)
        guard ly > 0 else { return 1 }
        return Double(lx) / Double(ly)
    }

    /// A Uint8Array store: clamped to 0...255, then truncated.
    private static func channel(_ value: Double) -> UInt8 {
        UInt8(max(0, 255 * min(1, value)))
    }
}
