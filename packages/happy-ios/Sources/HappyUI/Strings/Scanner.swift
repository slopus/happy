import HappyCore

extension Strings {
    public enum Scanner {
        public static var hint: String { L.native_scanner_hint }
        public static var explanation: String { L.native_scanner_explanation }
        static var reading: String { L.native_scanner_reading }
        static var checking: String { L.native_scanner_checking }
        static var fallback: String { L.native_scanner_fallback }
        public static var openSettings: String { L.native_scanner_openSettings }
        public static var unavailable: String { L.native_scanner_unavailable }
        public static var close: String { L.native_scanner_close }
    }
}
