import Foundation
import HappyCore

// A connection to Happy Cloud, a Happy server or a relay that failed,
// explained as the network's doing (`ConnectivityProblem`). Never "the
// server is down": what the phone can't reach is the network's to explain.
extension Strings {
    enum Connectivity {
        static func message(_ problem: ConnectivityProblem) -> String {
            switch problem {
            case .offline: localized("native.connectivity.offline", "You’re offline. Happy will reconnect when you’re back online.")
            case .captivePortal: localized("native.connectivity.captivePortal", "This Wi-Fi needs you to sign in before Happy can connect.")
            case .blocked: localized("native.connectivity.blocked", "Your network is blocking Happy. Try cellular or another Wi-Fi, or turn off your VPN.")
            case .unknown: localized("native.connectivity.unknown", "Happy couldn’t connect. Check your internet connection and try again.")
            }
        }

        /// A gateway's answers: Happy Cloud's edge with nothing behind it,
        /// said as Happy not connecting, never as a server that is down.
        static let gatewayStatuses: Set<Int> = [502, 503, 504]

        /// What a failed request says when nothing can wait for a check:
        /// the error's own word, else the last check's (`Connectivity.current`).
        /// A check starts for the next message. An answer that wasn't the
        /// one wanted (a 502, a 503) is never said as the server's fault
        /// either: Happy couldn't connect.
        static func message(for error: (any Error)?) -> String {
            guard let error, ConnectivityDiagnosis.isTransport(error) else { return message(.unknown) }
            Task { _ = await HappyCore.Connectivity.shared.diagnose(after: error) }
            return message(HappyCore.Connectivity.shared.current(error))
        }

        /// After a check made for this failure, where the caller can wait.
        /// `probing` checks even without a transport error to go on (a
        /// sign-in's network failure that kept its error).
        @MainActor static func diagnosed(_ error: (any Error)?, probing: Bool = false) async -> String {
            guard probing || error.map(ConnectivityDiagnosis.isTransport) == true else { return message(.unknown) }
            return message(await HappyCore.Connectivity.shared.diagnose(after: error))
        }

        /// The button that opens the Wi-Fi's sign-in page.
        static var openPortal: String { localized("native.connectivity.openPortal", "Sign In to Wi-Fi") }

        /// What home says over its list while the network keeps the link
        /// away; nil while the header's "connecting…" says enough.
        static func notice(_ state: LinkState) -> String? {
            switch state {
            case .captivePortal: message(.captivePortal)
            case .networkBlocked: message(.blocked)
            default: nil
            }
        }
    }
}
