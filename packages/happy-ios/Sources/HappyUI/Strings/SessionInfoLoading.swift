import Foundation

extension Strings {
    /// Native Details recovery and the report copied explicitly from its
    /// header. These controls do not yet have a happy-app equivalent.
    enum SessionInfoLoading {
        static var failed: String { L.native_sessionInfoLoading_failed }
        static var delayed: String { L.native_sessionInfoLoading_delayed }
        static var copyDiagnostics: String { L.native_sessionInfoLoading_copyDiagnostics }
        static var actions: String { L.session_actionsTitle }
        static var retry: String { L.common_retry }
    }
}