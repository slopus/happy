import Foundation
import HappyCore

extension Strings {
    /// An automaton's screen: its chat and its canvas, switched in the header.
    public enum Automata {
        public static let showCanvas = "Show canvas"
        public static let showChat = "Show chat"
        /// The toggle's value while a widget on the canvas waits on the person.
        public static let needsInput = "Needs your input"
        public static let recenter = "Recentre on the automaton"
        public static let log = "Log"
        public static let open = "Open"
        public static let unavailable = "Couldn’t load this widget."
        public static let empty = "Nothing here yet."
        public static let canvasUnavailable = "This server has no canvas yet."

        /// The status pill's words when its agent gave none.
        public static func state(_ state: String, outcome: String?) -> String {
            switch (state, outcome) {
            case ("completed", "success"): "Done"
            case ("completed", "failure"): "Failed"
            case ("completed", "canceled"): "Canceled"
            case ("completed", _): "Done"
            case ("paused", _): "Paused"
            case ("blocked", _): "Blocked"
            default: "Working"
            }
        }

        /// A file widget's size, as the file card says it.
        public static func size(_ bytes: Int) -> String {
            ByteCountFormatter.string(fromByteCount: Int64(bytes), countStyle: .file)
        }
    }
}
