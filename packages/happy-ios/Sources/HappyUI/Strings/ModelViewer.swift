import Foundation

// The 3D model viewer has no screen in happy-app; these are desktop's
// words (`ModelViewer.tsx`), and the phone's own where it has no reader.
extension Strings {
    public enum ModelViewer {
        public static let surface = "Surface"
        public static let lighting = "Lighting"
        public static let background = "Background"
        public static let turnModel = "Turn the model"
        public static let circleLights = "Circle the lights"
        public static let resetView = "Reset view"
        public static func opening(_ name: String) -> String { "Opening \(name)…" }
        public static func failed(_ name: String) -> String { "\(name) could not be opened" }
        public static func noPreview(_ name: String) -> String { "\(name) has no preview" }
        public static let noPreviewDetail = "This file is not a model Happy can show on this phone. Save it to open it in another app, or open it in Happy on your computer."
        public static let unreadable = "This model could not be read."
        public static let empty = "This model has nothing in it to show."
        public static let readFailed = "The file could not be read."
        /// "Surface, Clay": a picker's button, for VoiceOver.
        public static func picker(_ label: String, _ value: String) -> String { "\(label), \(value)" }
        public static let done = "Done"
    }

    public enum ArtifactFiles {
        /// A version's other files, each saved as its own.
        public static let allFiles = "All Files"
        public static let save = "Save"
    }
}
