import Foundation

// A rich document, as desktop's DocumentSurface and DocumentEditor say it.
extension Strings {
    public enum Documents {
        public static var untitled: String { L.native_documents_untitled }
        public static var saved: String { L.native_documents_saved }
        public static var saving: String { L.native_documents_saving }
        /// Kept on the phone while the computer can't be reached.
        public static var waiting: String { L.native_documents_waiting }
        public static var loading: String { L.native_documents_loading }
        public static var unavailable: String { L.native_documents_unavailable }
        public static var markdownOnly: String { L.native_documents_markdownOnly }
        public static var gone: String { L.native_documents_gone }
        public static var refused: String { L.native_documents_refused }
        public static var more: String { L.native_documents_more }
        public static var history: String { L.native_documents_history }
        public static var cancel: String { L.native_documents_cancel }
        public static var save: String { L.native_documents_save }
        public static var done: String { L.native_documents_done }

        // The formatting bar and its menus.
        public static var text: String { L.native_documents_text }
        public static var lineBreak: String { L.native_documents_lineBreak }
        public static func heading(_ level: Int) -> String { L.native_documents_heading(level: level) }
        public static var headings: String { L.native_documents_headings }
        public static var bold: String { L.native_documents_bold }
        public static var italic: String { L.native_documents_italic }
        public static var strike: String { L.native_documents_strike }
        public static var code: String { L.native_documents_code }
        public static var link: String { L.native_documents_link }
        public static var bullets: String { L.native_documents_bullets }
        public static var numbers: String { L.native_documents_numbers }
        public static var checklist: String { L.native_documents_checklist }
        public static var quote: String { L.native_documents_quote }
        public static var codeBlock: String { L.native_documents_codeBlock }
        public static var indent: String { L.native_documents_indent }
        public static var outdent: String { L.native_documents_outdent }
        public static var divider: String { L.native_documents_divider }
        public static var hideKeyboard: String { L.native_documents_hideKeyboard }
        public static var linkTitle: String { L.native_documents_linkTitle }
        public static let linkPlaceholder = "https://"
        public static var removeLink: String { L.native_documents_removeLink }

        // What VoiceOver says of a line beyond its text.
        public static var task: String { L.native_documents_task }
        public static var taskDone: String { L.native_documents_taskDone }
        public static var notDone: String { L.native_documents_notDone }
        public static var toggleTask: String { L.native_documents_toggleTask }
        public static var dividerLine: String { L.native_documents_dividerLine }
        public static var picture: String { L.native_documents_picture }
        public static var table: String { L.native_documents_table }
        public static var unsupported: String { L.native_documents_unsupported }
        public static func editing(_ names: [String]) -> String {
            switch names.count {
            case 0: ""
            case 1: L.native_documents_editing_1(names: "\(names[0])")
            default: L.native_documents_editing(dropLast: "\(names.dropLast().joined(separator: ", "))", names: "\(names.last!)")
            }
        }

        // History.
        public static var historyTitle: String { L.native_documents_historyTitle }
        public static var historyEmpty: String { L.native_documents_historyEmpty }
        public static var someone: String { L.native_documents_someone }
        public static var agent: String { L.native_documents_agent }
        public static var conversion: String { L.native_documents_conversion }
        public static func size(_ bytes: Int) -> String { ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file) }
        public static func version(_ seq: Int) -> String { L.native_documents_version(seq: seq) }
        public static var current: String { L.native_documents_current }
    }
}
