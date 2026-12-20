import HappyCore

// Read receipts (not in en.ts): who read a message of the reader's, and
// the switches that keep them.
extension Strings {
    public enum Receipts {
        /// The lift menu's item, and the sheet's title.
        public static var info: String { L.native_receipts_info }
        public static var title: String { L.native_receipts_title }
        public static var notRead: String { L.native_receipts_notRead }
        public static var off: String { L.native_receipts_off }
        public static var failed: String { L.native_receipts_failed }
        public static func person(_ name: String, at: String?) -> String { at.map { L.native_receipts_person(name: name, value: "\($0)") } ?? L.native_receipts_person_2(name: name) }
        public static func agentRead(at: String?) -> String { at.map { L.native_receipts_agentRead(value: "\($0)") } ?? L.native_receipts_agentRead_2 }
        public static func more(_ count: Int) -> String { L.native_receipts_more(count: count) }
        /// What VoiceOver reads after the reader's own message.
        public static func label(_ receipt: ReadReceipt) -> String {
            switch receipt {
            case .sent: L.native_receipts_label_sent
            case .agent: L.native_receipts_label_agent
            case .people: L.native_receipts_label_people
            }
        }
        /// The conversation's switch, in its settings.
        public static var conversation: String { L.native_receipts_conversation }
        public static var conversationFooter: String { L.native_receipts_conversationFooter }
        /// The person's own switch, in Settings.
        public static var send: String { L.native_receipts_send }
        public static var sendFooter: String { L.native_receipts_sendFooter }
        public static let ok = "OK"
        public static var changeFailed: String { L.native_receipts_changeFailed }
    }
}
