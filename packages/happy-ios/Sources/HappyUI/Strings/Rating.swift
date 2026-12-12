import HappyCore

extension Strings {
    enum Rating {
        static var title: String { localized("native.rating.title", "Happy is open source") }
        static var detail: String { localized("native.rating.detail", "Your rating helps others decide if Happy is right for them.") }
        static var action: String { localized("native.rating.action", "Rate on the App Store") }
        static var replay: String { localized("native.rating.replay", "Play the boba again") }
    }
}
