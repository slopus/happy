import Foundation

// The photo library sheet, as Telegram's attachment gallery says it.
extension Strings {
    public enum Library {
        public static var recents: String { L.native_library_recents }
        public static var cancel: String { L.native_library_cancel }
        public static var limited: String { L.native_library_limited }
        public static var manage: String { L.native_library_manage }
        public static var selectMore: String { L.native_library_selectMore }
        public static var changeSettings: String { L.native_library_changeSettings }
        public static var denied: String { L.native_library_denied }
        public static var openSettings: String { L.native_library_openSettings }
        public static var empty: String { L.native_library_empty }
        public static var couldntRead: String { L.native_library_couldntRead }
        public static var done: String { L.native_library_done }
        public static var send: String { L.native_library_send }
        public static var back: String { L.native_library_back }
        /// The picks' count, and the title while the grid shows only them.
        public static func selected(_ count: Int) -> String { L.native_library_selected(count: count) }
        public static func add(_ count: Int, action: String) -> String { count > 1 ? "\(action) \(count)" : action }
        public static func photo(_ index: Int?) -> String { index.map { L.native_library_photo(value: "\($0)") } ?? L.native_library_photo_2 }
        public static func video(_ length: String, index: Int?) -> String { index.map { L.native_library_video(length: length, value: "\($0)") } ?? L.native_library_video_2(length: length) }
    }
}
