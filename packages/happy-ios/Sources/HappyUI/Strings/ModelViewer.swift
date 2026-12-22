import Foundation

// The 3D model viewer has no screen in happy-app; these are desktop's
// words (`ModelViewer.tsx`), and the phone's own where it has no reader.
extension Strings {
    public enum ModelViewer {
        public static var surface: String { L.native_modelViewer_surface }
        public static var lighting: String { L.native_modelViewer_lighting }
        public static var background: String { L.native_modelViewer_background }
        public static var turnModel: String { L.native_modelViewer_turnModel }
        public static var circleLights: String { L.native_modelViewer_circleLights }
        public static var resetView: String { L.native_modelViewer_resetView }
        public static func opening(_ name: String) -> String { L.native_modelViewer_opening(name: name) }
        public static func failed(_ name: String) -> String { L.native_modelViewer_failed(name: name) }
        public static func noPreview(_ name: String) -> String { L.native_modelViewer_noPreview(name: name) }
        public static var noPreviewDetail: String { L.native_modelViewer_noPreviewDetail }
        public static var unreadable: String { L.native_modelViewer_unreadable }
        public static var empty: String { L.native_modelViewer_empty }
        public static var readFailed: String { L.native_modelViewer_readFailed }
        /// "Surface, Clay": a picker's button, for VoiceOver.
        public static func picker(_ label: String, _ value: String) -> String { "\(label), \(value)" }
        public static var done: String { L.native_modelViewer_done }
    }

    public enum ArtifactFiles {
        /// A version's other files, each saved as its own.
        public static var allFiles: String { L.native_artifactFiles_allFiles }
        public static var save: String { L.native_artifactFiles_save }
    }
}
