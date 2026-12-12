import HappyCore

extension Strings {
    enum ServerPreview {
        static var open: String { localized("native.preview.open", "Open preview") }
        static var failed: String { localized("native.preview.failed", "Couldn’t open preview") }

        static func message(_ failure: HappyCore.ServerPreview.Failure) -> String {
            switch failure {
            case .offline: localized("native.preview.offline", "The computer is offline. Try again when it reconnects.")
            case .upgrade: localized("native.preview.upgrade", "Update the computer’s software to open previews.")
            case .noCompute: localized("native.preview.noCompute", "This conversation has no computer attached.")
            case .unavailable: localized("native.preview.unavailable", "The preview is unavailable. Try again or ask the agent for a new preview.")
            }
        }
    }
}
