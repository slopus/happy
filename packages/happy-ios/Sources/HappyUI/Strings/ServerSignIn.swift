import Foundation
import HappyCore

// Signing in to a team server has no screen in happy-app; these are this
// app's own.
extension Strings {
    enum ServerSignIn {
        static var title: String { L.native_serverSignIn_title }
        static var signInAgain: String { L.native_serverSignIn_signInAgain }
        static var invalidCodeTitle: String { L.native_serverSignIn_invalidCodeTitle }
        static var invalidCode: String { L.native_serverSignIn_invalidCode }
        static var scanOnlyTitle: String { L.native_serverSignIn_scanOnlyTitle }
        static var scanOnly: String { L.native_serverSignIn_scanOnly }
        static var cantAddTitle: String { L.native_serverSignIn_cantAddTitle }
        static var pathPrefix: String { L.native_serverSignIn_pathPrefix }
        static var continueAction: String { L.native_serverSignIn_continueAction }
        static var footer: String { L.native_serverSignIn_footer }
        static var server: String { L.native_serverSignIn_server }
        static var signsInAt: String { L.native_serverSignIn_signsInAt }
        static var signOut: String { L.native_serverSignIn_signOut }
        static var signOutTitle: String { L.native_serverSignIn_signOutTitle }
        static var signOutDetail: String { L.native_serverSignIn_signOutDetail }
        static var needsSignIn: String { L.native_serverSignIn_needsSignIn }
        static func signedOutTitle(_ server: String) -> String { L.native_serverSignIn_signedOutTitle(server: server) }
        static var signedOutBody: String { L.native_serverSignIn_signedOutBody }
        static var signIn: String { L.native_serverSignIn_signIn }
        static var nameTitle: String { L.native_serverSignIn_nameTitle }
        static var nameMessage: String { L.native_serverSignIn_nameMessage }
        static var namePlaceholder: String { L.native_serverSignIn_namePlaceholder }
        static var nameLater: String { L.native_serverSignIn_nameLater }
        static var nameNeeded: String { L.native_serverSignIn_nameNeeded }

        static func failure(_ error: any Error) -> String {
            switch error {
            case ServerSignInError.invalidURL: return L.native_serverSignIn_failure_ServerSignInError
            case ServerSignInError.unreachable: return L.native_serverSignIn_failure_ServerSignInError_2
            case ServerSignInError.discoveryUnavailable: return L.native_serverSignIn_failure_ServerSignInError_3
            case ServerSignInError.discoveryBlocked: return L.native_serverSignIn_failure_ServerSignInError_4
            case ServerSignInError.noSupportedMethod: return L.native_serverSignIn_failure_ServerSignInError_5
            case ServerSignInError.wrongServer: return L.native_serverSignIn_failure_ServerSignInError_6
            case ServerSignInError.rejected: return L.native_serverSignIn_failure_ServerSignInError_7
            case OAuthError.crossOrigin: return L.native_serverSignIn_failure_OAuthError
            case OAuthError.wrongAudience: return L.native_serverSignIn_failure_OAuthError_2
            case OAuthError.cancelled: return L.native_serverSignIn_failure_OAuthError_3
            case OAuthError.stateMismatch: return L.native_serverSignIn_failure_OAuthError_4
            case OAuthError.network: return L.native_serverSignIn_failure_OAuthError_5
            case OAuthError.insecureURL: return L.native_serverSignIn_failure_OAuthError_6
            case OAuthError.server(let code, let description): return description ?? L.native_serverSignIn_failure_OAuthError_7(code: "\(code)")
            case OAuthError.invalidResponse, OAuthError.refreshUnavailable: return L.native_serverSignIn_failure_OAuthError_8
            case AgentClientError.status(let status, _, _) where Connectivity.gatewayStatuses.contains(status): return Connectivity.message(.unknown)
            case AgentClientError.status(_, _, let message?): return message
            case let error where ConnectivityDiagnosis.isTransport(error): return Connectivity.message(for: error)
            default: return error.localizedDescription
            }
        }
    }
}
