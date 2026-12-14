import Foundation

/// The four emoji a Happy Cloud pairing shows on both devices, as the API
/// sent them. Shown only when there are exactly four and each is one
/// short, printable emoji-sized string; anything else fails closed, so
/// nothing is ever approved on a comparison that couldn't be made.
public enum PairingEmoji {
    public static func valid(_ emoji: [String]?) -> [String]? {
        guard let emoji, emoji.count == 4, emoji.allSatisfy(isShowable) else { return nil }
        return emoji
    }

    static func isShowable(_ text: String) -> Bool {
        !text.isEmpty && text.count <= 2 && text.utf8.count <= 32
            && !text.unicodeScalars.contains { CharacterSet.controlCharacters.contains($0) || CharacterSet.whitespacesAndNewlines.contains($0) }
    }
}
