import HappyCore

extension Strings {
    enum Rating {
        static var title: String { localized("native.rating.title", "Enjoying Happy so far?") }
        static var yes: String { localized("native.rating.yes", "Yeah!") }
        static var no: String { localized("native.rating.no", "Not really") }
        static var replay: String { localized("native.rating.replay", "Play the boba again") }
    }
}
