import HappyCore

extension Strings {
    public enum Scanner {
        public static var hint: String { localized("native.scanner.hint", "Center the colorful H or QR code in the frame.") }
        public static var explanation: String { localized("native.scanner.explanation", "Open Happy on your computer.") }
        static var reading: String { localized("native.scanner.reading", "Scanning the H") }
        static var checking: String { localized("native.scanner.checking", "Checking the H…") }
        static var fallback: String { localized("native.scanner.fallback", "Couldn’t verify the H. Scan the QR code on your computer.") }
        public static let openSettings = "Open Settings"
        public static let unavailable = "This device has no camera that can scan QR codes."
        public static let close = "Close"
    }
}
