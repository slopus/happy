import HappyCore

extension Strings {
    /// A lifted message's menu and its selection's menu, in iOS's own
    /// words as Telegram words them (happy-app has no keys for them). Copy
    /// is `common.copy`.
    enum MessageSelection {
        static var select: String { L.native_messageSelection_select }
        static var selectAll: String { L.native_messageSelection_selectAll }
        static var share: String { L.native_messageSelection_share }
    }
}
