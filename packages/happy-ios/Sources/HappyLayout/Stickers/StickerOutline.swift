import Foundation

/// A sticker's faint line and soft shadow, made from its own alpha: the
/// picture's shape grown by the line's width in white, and that shape
/// blurred under it. Plain pixels in, plain pixels out, so it runs on any
/// thread and nothing is left for the screen to work out while it scrolls.
///
/// `scale` is the pixels to a point the picture is drawn at.
public enum StickerOutline {
    /// Draws the line and the shadow under the picture in `pixels`:
    /// premultiplied, four bytes each with the alpha last (the colours in
    /// either order, since only white and black are drawn), rows top to bottom with nothing between them,
    /// the picture already inside its `StickerMetrics.outset`.
    public static func draw(in pixels: UnsafeMutableBufferPointer<UInt8>, width: Int, height: Int, scale: Double) {
        guard width > 0, height > 0, pixels.count >= width * height * 4 else { return }
        let count = width * height
        var alpha = [UInt8](repeating: 0, count: count)
        for index in 0..<count { alpha[index] = pixels[index * 4 + 3] }
        let line = grown(alpha, width: width, height: height, radius: Double(StickerMetrics.border) * scale)
        // Core Graphics' blur of 3 falls off over 3 points: half that is
        // the spread of the curve.
        let shadow = blurred(line, width: width, height: height, sigma: Double(StickerMetrics.shadowBlur) / 2 * scale)
        let drop = Int((Double(StickerMetrics.shadowDrop) * scale).rounded())
        let lineShare = Int((Double(StickerMetrics.borderOpacity) * 256).rounded())
        let shadowShare = Int((Double(StickerMetrics.shadowOpacity) * 256).rounded())
        line.withUnsafeBufferPointer { line in
            shadow.withUnsafeBufferPointer { shadow in
                for y in 0..<height {
                    let above = y - drop
                    for x in 0..<width {
                        let index = y * width + x
                        let dark = above >= 0 ? (Int(shadow[above * width + x]) * shadowShare) >> 8 : 0
                        let light = (Int(line[index]) * lineShare) >> 8
                        guard dark | light != 0 else { continue }
                        // The white line over the black shadow, then the picture over both.
                        let under = light + dark * (255 - light) / 255
                        let through = 255 - Int(pixels[index * 4 + 3])
                        guard through > 0 else { continue }
                        let white = light * through / 255
                        for channel in 0..<3 { pixels[index * 4 + channel] = UInt8(min(255, Int(pixels[index * 4 + channel]) + white)) }
                        pixels[index * 4 + 3] = UInt8(min(255, Int(pixels[index * 4 + 3]) + under * through / 255))
                    }
                }
            }
        }
    }

    /// `alpha` grown by `radius` pixels all round, its edge kept smooth.
    /// Only a pixel on an edge can reach one its neighbours don't, so only
    /// those are stamped: a few thousand of them, not every one.
    static func grown(_ alpha: [UInt8], width: Int, height: Int, radius: Double) -> [UInt8] {
        var out = alpha
        let reach = Int(radius.rounded(.up))
        guard radius > 0, reach > 0 else { return out }
        // How much of each pixel round the middle the disc covers, of 256.
        let side = 2 * reach + 1
        var disc = [Int](repeating: 0, count: side * side)
        for dy in -reach...reach {
            for dx in -reach...reach {
                let cover = min(1, radius + 0.5 - Double(dx * dx + dy * dy).squareRoot())
                if cover > 0 { disc[(dy + reach) * side + dx + reach] = Int((cover * 256).rounded()) }
            }
        }
        alpha.withUnsafeBufferPointer { source in
            disc.withUnsafeBufferPointer { disc in
                out.withUnsafeMutableBufferPointer { out in
                    for y in 0..<height {
                        for x in 0..<width {
                            let index = y * width + x
                            let value = source[index]
                            guard value > 0 else { continue }
                            let inside = x > 0 && x + 1 < width && y > 0 && y + 1 < height
                                && source[index - 1] >= value && source[index + 1] >= value && source[index - width] >= value && source[index + width] >= value
                            if inside { continue }
                            for toY in max(0, y - reach)...min(height - 1, y + reach) {
                                for toX in max(0, x - reach)...min(width - 1, x + reach) {
                                    let reached = UInt8((Int(value) * disc[(toY - y + reach) * side + toX - x + reach]) >> 8)
                                    if reached > out[toY * width + toX] { out[toY * width + toX] = reached }
                                }
                            }
                        }
                    }
                }
            }
        }
        return out
    }

    /// Three box blurs, which together are as good as a Gaussian one.
    static func blurred(_ values: [UInt8], width: Int, height: Int, sigma: Double) -> [UInt8] {
        let radius = Int((((4 * sigma * sigma + 1).squareRoot() - 1) / 2).rounded())
        guard radius > 0 else { return values }
        var (one, two) = (values, values)
        for _ in 0..<3 {
            across(one, &two, width: width, height: height, radius: radius)
            down(two, &one, width: width, height: height, radius: radius)
        }
        return one
    }

    private static func across(_ source: [UInt8], _ out: inout [UInt8], width: Int, height: Int, radius: Int) {
        // Division by the window, as a multiplication.
        let share = (1 << 16) / (2 * radius + 1) + 1
        source.withUnsafeBufferPointer { source in
            out.withUnsafeMutableBufferPointer { out in
                for y in 0..<height {
                    let row = y * width
                    var sum = 0
                    for x in 0..<min(radius, width) { sum += Int(source[row + x]) }
                    for x in 0..<width {
                        if x + radius < width { sum += Int(source[row + x + radius]) }
                        out[row + x] = UInt8((sum * share) >> 16)
                        if x >= radius { sum -= Int(source[row + x - radius]) }
                    }
                }
            }
        }
    }

    /// A row at a time, with a running sum for each column.
    private static func down(_ source: [UInt8], _ out: inout [UInt8], width: Int, height: Int, radius: Int) {
        let share = UInt32((1 << 16) / (2 * radius + 1) + 1)
        var sums = [UInt32](repeating: 0, count: width)
        source.withUnsafeBufferPointer { source in
            out.withUnsafeMutableBufferPointer { out in
                sums.withUnsafeMutableBufferPointer { sums in
                    for y in 0..<min(radius, height) {
                        for x in 0..<width { sums[x] &+= UInt32(source[y * width + x]) }
                    }
                    for y in 0..<height {
                        if y + radius < height {
                            let row = (y + radius) * width
                            for x in 0..<width { sums[x] &+= UInt32(source[row + x]) }
                        }
                        let to = y * width
                        for x in 0..<width { out[to + x] = UInt8(truncatingIfNeeded: (sums[x] &* share) >> 16) }
                        if y >= radius {
                            let row = (y - radius) * width
                            for x in 0..<width { sums[x] &-= UInt32(source[row + x]) }
                        }
                    }
                }
            }
        }
    }
}
