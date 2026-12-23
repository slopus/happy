import Foundation
import HappyCore

// Stickers and the composer's emoji and stickers panel (happy-cluster's
// docs/stickers.md, section 6), in every client's words.
extension Strings {
    public enum Stickers {
        public static var open: String { L.stickers_open }
        public static var keyboard: String { L.stickers_keyboard }
        public static var emojiTab: String { L.stickers_tabEmoji }
        public static var stickersTab: String { L.stickers_tabStickers }
        public static var search: String { L.stickers_search }
        public static var recent: String { L.stickers_recent }
        public static var serverRecent: String { L.stickers_serverRecent }
        public static var noResults: String { L.stickers_noResults }
        public static var loadFailed: String { L.stickers_loadFailed }
        public static var sticker: String { L.stickers_sticker }
        public static var viewPack: String { L.stickers_viewPack }
        public static var pack: String { L.stickers_pack }
        public static var packUnavailable: String { L.stickers_packUnavailable }
        public static var gone: String { L.stickers_gone }
        public static var backspace: String { L.stickers_backspace }
        public static var offers: String { L.stickers_offers }
        /// Who makes stickers: the Chief of Staff, by the name it has now.
        public static func assistant(_ name: String) -> String { L.stickers_assistant(name: name) }
        public static func packAuthor(_ name: String) -> String { L.stickers_packAuthor(name: name) }
        /// What VoiceOver reads for one.
        public static func label(_ description: String) -> String { L.stickers_described(description: description) }

        public static func group(_ kind: EmojiCatalog.Group.Kind) -> String {
            switch kind {
            case .recent: L.stickers_recent
            case .people: L.stickers_emojiPeople
            case .nature: L.stickers_emojiNature
            case .food: L.stickers_emojiFood
            case .travel: L.stickers_emojiTravel
            case .activities: L.stickers_emojiActivities
            case .objects: L.stickers_emojiObjects
            case .symbols: L.stickers_emojiSymbols
            case .flags: L.stickers_emojiFlags
            }
        }
    }
}
