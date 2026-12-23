/// A sticker's ThumbHash while its picture comes. A ThumbHash keeps so
/// little of the alpha that clear corners come out faintly filled, and its
/// blur ends in straight lines at the picture's box: here faint alpha goes,
/// and what is left fades out before the box does.
public enum StickerPlaceholder {
    /// How much of the box, on each side, it fades over.
    static let edge = 0.2

    public static func image(_ thumbhash: String) -> ThumbHash.Image? {
        guard var image = ThumbHash.decode(base64: thumbhash) else { return nil }
        for y in 0..<image.height {
            let down = fade(y, of: image.height)
            for x in 0..<image.width {
                let at = (y * image.width + x) * 4 + 3
                let kept = smooth((Double(image.rgba[at]) / 255 - 0.2) / 0.6)
                image.rgba[at] = UInt8((255 * kept * down * fade(x, of: image.width)).rounded())
            }
        }
        return image
    }

    /// 0 at either end, 1 past the edge.
    private static func fade(_ index: Int, of count: Int) -> Double {
        guard count > 1 else { return 1 }
        return smooth(Double(min(index, count - 1 - index)) / Double(count - 1) / edge)
    }

    private static func smooth(_ value: Double) -> Double {
        let value = min(1, max(0, value))
        return value * value * (3 - 2 * value)
    }
}
