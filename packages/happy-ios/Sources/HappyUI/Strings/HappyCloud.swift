import Foundation
import HappyCore

// Happy Cloud's account and servers have no screen in happy-app; these are
// this app's own.
extension Strings {
    enum HappyCloud {
        /// Settings' About footer on a Happy Cloud server.
        static var aboutFooter: String { L.native_happyCloud_aboutFooter }

        static var connectingBody: String { L.native_happyCloud_connectingBody }
        static var tryAgain: String { L.native_happyCloud_tryAgain }

        static func connecting(_ handle: String) -> String { L.native_happyCloud_connecting(handle: handle) }

        static var testLogin: String { L.native_happyCloud_testLogin }
        static var testPassword: String { L.native_happyCloud_testPassword }
        static var testSignIn: String { L.native_happyCloud_testSignIn }
        static var testMissing: String { L.native_happyCloud_testMissing }
        static var testWrong: String { L.native_happyCloud_testWrong }

        static func testLocked(retryAfter: TimeInterval?) -> String {
            let minutes = max(1, Int(((retryAfter ?? 60) / 60).rounded(.up)))
            return L.native_happyCloud_testLocked(minutes: minutes)
        }
        /// Happy Cloud out of reach: the network's doing, as the last check found it.
        static var unreachable: String { Connectivity.message(HappyCore.Connectivity.shared.latest ?? .unknown) }

        /// A name as typed, with the `@` people see in front of it dropped.
        static func bareName(_ text: String) -> String {
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            return trimmed.hasPrefix("@") ? String(trimmed.dropFirst()) : trimmed
        }

        static func failure(_ error: any Error) -> String {
            switch error {
            case CloudAccountError.refused(_, "invalid_credentials", _): return testWrong
            case CloudAccountError.locked(let retryAfter): return testLocked(retryAfter: retryAfter)
            case CloudAccountError.refused(_, "taken", _): return L.native_happyCloud_failure_CloudAccountError
            case CloudAccountError.refused(_, "invalid", _): return CloudConnect.invalidName
            // A gateway's answer (502, 503, 504) is never the server's fault
            // to show: Happy couldn't connect.
            case CloudAccountError.refused(let status, _, _) where Connectivity.gatewayStatuses.contains(status): return Connectivity.message(.unknown)
            case CloudAccountError.refused(_, _, let message?): return message
            case CloudAccountError.signInRequired: return L.native_happyCloud_failure_CloudAccountError_2
            case CloudAccountError.invalidResponse: return L.native_happyCloud_failure_CloudAccountError_3
            case OAuthError.network: return unreachable
            case is URLError: return Connectivity.message(for: error)
            default: return Strings.ServerSignIn.failure(error)
            }
        }

        /// `failure`, after the network was checked when it was the network
        /// that failed.
        @MainActor static func diagnosedFailure(_ error: any Error) async -> String {
            if case OAuthError.network = error { return await Connectivity.diagnosed(nil, probing: true) }
            guard ConnectivityDiagnosis.isTransport(error) else { return failure(error) }
            return await Connectivity.diagnosed(error)
        }
    }
}
