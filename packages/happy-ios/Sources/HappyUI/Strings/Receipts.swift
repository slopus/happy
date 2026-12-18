import HappyCore

// Read receipts (not in en.ts): who read a message of the reader's, and
// the switches that keep them.
extension Strings {
    public enum Receipts {
        /// The lift menu's item, and the sheet's title.
        public static let info = "Info"
        public static let title = "Read by"
        public static let notRead = "Not read yet"
        public static let off = "Read receipts are off here"
        public static let failed = "Couldn’t load who read it"
        public static func person(_ name: String, at: String?) -> String { at.map { "Read by \(name) · \($0)" } ?? "Read by \(name)" }
        public static func agentRead(at: String?) -> String { at.map { "Read by agent · \($0)" } ?? "Read by agent" }
        public static func more(_ count: Int) -> String { "+\(count) more" }
        /// What VoiceOver reads after the reader's own message.
        public static func label(_ receipt: ReadReceipt) -> String {
            switch receipt {
            case .sent: "Delivered"
            case .agent: "Read by agent"
            case .people: "Read"
            }
        }
        /// The conversation's switch, in its settings.
        public static let conversation = "Read receipts"
        public static let conversationFooter = "Show who read each message here. When it’s off, nobody sees read ticks or readers in this conversation."
        /// The person's own switch, in Settings.
        public static let send = "Send read receipts"
        public static let sendFooter = "When it’s off, nobody sees whether you read their messages. You still see who read yours."
        public static let ok = "OK"
        public static let changeFailed = "Couldn’t change read receipts"
    }
}
