import Foundation

// Pinning a message, and a heading's fold, in Happy Desktop's words.
// English only, as desktop is.
extension Strings {
    public enum Pins {
        public static var pin: String { L.native_pins_pin }
        public static var unpin: String { L.native_pins_unpin }
        public static var collapsed: String { L.native_pins_collapsed }
        public static var expanded: String { L.native_pins_expanded }
    }
}
