import Foundation

// The "+" menu's photo editor, as Telegram's says it (`PhotoEditor.*`,
// `Paint_*`, `Media.*`).
extension Strings {
    public enum PhotoEditor {
        public static var crop: String { L.native_photoEditor_crop }
        public static var draw: String { L.native_photoEditor_draw }
        public static var applied: String { L.native_photoEditor_applied }
        public static var cancel: String { L.native_photoEditor_cancel }
        public static var done: String { L.native_photoEditor_done }
        /// The crop's (`PhotoEditor.CropReset`, `CropAspectRatio*`).
        public static var reset: String { L.native_photoEditor_reset }
        public static var rotate: String { L.native_photoEditor_rotate }
        public static var mirror: String { L.native_photoEditor_mirror }
        public static var aspect: String { L.native_photoEditor_aspect }
        public static var original: String { L.native_photoEditor_original }
        public static var square: String { L.native_photoEditor_square }
        public static var discard: String { L.native_photoEditor_discard }
        /// The drawing's (`Paint_*`).
        public static var undo: String { L.native_photoEditor_undo }
        public static var redo: String { L.native_photoEditor_redo }
        public static var clear: String { L.native_photoEditor_clear }
        public static var clearAll: String { L.native_photoEditor_clearAll }
        public static var zoomOut: String { L.native_photoEditor_zoomOut }
        public static var size: String { L.native_photoEditor_size }
        public static var color: String { L.native_photoEditor_color }
        public static func tool(_ tool: String) -> String {
            switch tool {
            case "pen": return L.native_photoEditor_tool
            case "arrow": return L.native_photoEditor_tool_2
            case "marker": return L.native_photoEditor_tool_3
            case "neon": return L.native_photoEditor_tool_4
            case "blur": return L.native_photoEditor_tool_5
            default: return L.native_photoEditor_tool_6
            }
        }
        /// The colour sheet's (`Paint_Color*`).
        public static var colors: String { L.native_photoEditor_colors }
        public static var grid: String { L.native_photoEditor_grid }
        public static var spectrum: String { L.native_photoEditor_spectrum }
        public static var opacity: String { L.native_photoEditor_opacity }
        public static var eyedropper: String { L.native_photoEditor_eyedropper }
        public static var close: String { L.native_photoEditor_close }
        /// The camera's shots, counted at its top right.
        public static func shots(_ count: Int) -> String { L.native_photoEditor_shots(count: count) }
    }
}
