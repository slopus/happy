import Foundation
import HappyCore

extension Strings {
    /// Native header copy, shared by home and chat. Every shipped language
    /// has the same states; activity is shown only once the link is online.
    enum HeaderStatus {
        /// Telegram's: "updating…" while it catches up, "connecting…" while it
        /// reaches the server, "waiting for network…" with no way out at all;
        /// "agent restarting…" while the computer's daemon drains to restart;
        /// "Wi-Fi needs sign-in" or "network blocking Happy" when the
        /// network check found what keeps the link away (`Connectivity`).
        typealias State = LinkState

        /// Every state's words and activity's, in the screens' language:
        /// what the header measures its widest from.
        static var all: [String] {
            State.allCases.map(text) + [L.native_headerStatus_thinking, L.native_headerStatus_working, L.native_headerStatus_awaitingAnswer]
        }

        static func text(_ state: State) -> String {
            switch state {
            case .online: L.native_headerStatus_online
            case .syncing: L.native_headerStatus_syncing
            case .connecting: L.native_headerStatus_connecting
            case .waitingForNetwork: L.native_headerStatus_waitingForNetwork
            case .restarting: L.native_headerStatus_restarting
            case .captivePortal: L.native_headerStatus_captivePortal
            case .networkBlocked: L.native_headerStatus_networkBlocked
            }
        }

        /// The link on its way somewhere: said with the spinner before it.
        static func spins(_ state: State) -> Bool {
            state == .syncing || state == .connecting || state == .restarting || state.isNetworkProblem
        }

        /// The words said with the spinner, in the screens' language.
        static var spinning: [String] { State.allCases.filter { spins($0) }.map { text($0) } }

        /// What home's title says in the account's name's place, the same
        /// words begun with a capital as a title is ("Connecting…"); nil
        /// while the name stands.
        static func title(_ state: State) -> String? {
            guard spins(state) else { return nil }
            let text = text(state)
            let locale = Locale(identifier: AppLocalization.language)
            return text.prefix(1).uppercased(with: locale) + text.dropFirst()
        }
        static func text(_ state: State, activity: Activity?, loaded: Bool) -> String {
            guard state == .online else { return text(state) }
            guard loaded else { return text(.syncing) }
            guard let activity else { return text(.online) }
            return switch activity.phase {
            case .thinking, .waitingForModel: L.native_headerStatus_thinking
            case .awaitingAnswer: L.native_headerStatus_awaitingAnswer
            default: L.native_headerStatus_working
            }
        }
    }
}