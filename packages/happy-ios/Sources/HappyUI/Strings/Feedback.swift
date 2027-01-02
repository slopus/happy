import Foundation
import HappyCore

// Feedback to the Happy team: desktop's words (`FeedbackButton`).
extension Strings {
    enum Feedback {
        static var title: String { L.feedback_title }
        static var lead: String { L.feedback_lead }
        static var placeholder: String { L.feedback_placeholder }
        static var send: String { L.feedback_send }
        static var thanks: String { L.feedback_thanks }
        static var thanksDetail: String { L.feedback_thanksDetail }
        static var another: String { L.feedback_another }

        static let discord = (name: "Discord", url: URL(string: "https://discord.gg/fX9WBAhyfD")!)
        static let x = (name: "@happy__eng", url: URL(string: "https://x.com/intent/post?text=%40happy__eng%20")!)
        static var discordPurpose: String { L.feedback_discordPurpose }
        static var xPurpose: String { L.feedback_xPurpose }

        /// Everything that goes along with the words, by its real values,
        /// and that a chat's messages don't.
        static func sentAlong(appVersion: String?, os: String?, context: FeedbackContext) -> String {
            let details = [
                appVersion.map { L.feedback_appVersion(version: $0) }, os,
                context.agentVersion.map { L.feedback_agentVersion(version: $0) },
                context.place?.serverName.map { L.feedback_cloudServer(name: $0) },
            ]
            let place = switch context.place?.kind {
            case .chat: "chat"
            case .page: "page"
            case nil: "none"
            }
            return L.feedback_sentAlong(place: place, details: details.compactMap(\.self).joined(separator: " · "))
        }

        /// Why Send didn't, or can't.
        static func problem(_ state: FeedbackStore.State) -> String? {
            if state.tooLong { return L.feedback_tooLong }
            return switch state.failure {
            case nil: nil
            case .unreachable: L.feedback_failedUnreachable
            case .busy(let minutes): L.feedback_failedBusy(minutes: minutes)
            case .tooLong: L.feedback_tooLong
            case .refused: L.feedback_failed
            }
        }
    }
}
