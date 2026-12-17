import Foundation
import HappyCore

// Happy Cloud's account and servers have no screen in happy-app; these are
// this app's own.
extension Strings {
    enum HappyCloud {
        /// Settings' About footer on a Happy Cloud server.
        static let aboutFooter = "Happy Cloud runs your agents on your server in the cloud, where your conversations and files are kept. Not affiliated with Anthropic or OpenAI."

        static let connectingBody = "Signing you in…"
        static let tryAgain = "Try Again"

        static func connecting(_ handle: String) -> String { "Connecting to \(handle)" }

        static let testLogin = "Login"
        static let testPassword = "Password"
        static let testSignIn = "Sign In with a Test Account"
        static let testMissing = "Enter the test account’s login and password."
        static let testWrong = "That login or password is wrong."

        static func testLocked(retryAfter: TimeInterval?) -> String {
            let minutes = max(1, Int(((retryAfter ?? 60) / 60).rounded(.up)))
            return "Too many tries. Try again in \(minutes) min."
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
            case CloudAccountError.refused(_, "taken", _): return "That name is taken."
            case CloudAccountError.refused(_, "invalid", _): return CloudConnect.invalidName
            // A gateway's answer (502, 503, 504) is never the server's fault
            // to show: Happy couldn't connect.
            case CloudAccountError.refused(let status, _, _) where Connectivity.gatewayStatuses.contains(status): return Connectivity.message(.unknown)
            case CloudAccountError.refused(_, _, let message?): return message
            case CloudAccountError.signInRequired: return "Your Happy Cloud sign-in has ended. Sign in again."
            case CloudAccountError.invalidResponse: return "Happy Cloud answered something unexpected. Try again, or update Happy."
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
