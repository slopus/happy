import HappyCore

extension Strings {
    enum ServerPreview {
        static var open: String { L.native_preview_open }
        static var failed: String { L.native_preview_failed }

        static func message(_ failure: HappyCore.ServerPreview.Failure) -> String {
            switch failure {
            case .offline: L.native_preview_offline
            case .upgrade: L.native_preview_upgrade
            case .noCompute: L.native_preview_noCompute
            case .unavailable: L.native_preview_unavailable
            }
        }
    }
}
