import Foundation
import HappyCore

extension Strings {
    enum CloudMetadata {
        static var secrets: String { localized("cloudSettings.secrets", "Secrets") }
        static var noSecrets: String { localized("cloudSettings.noSecrets", "No secrets to show") }
        static var failed: String { localized("cloudSettings.loadFailed", "Couldn’t load this list") }
        static var loading: String { localized("common.loading", "Loading...") }
        static var retry: String { localized("common.retry", "Retry") }

        static func owner(_ owner: String?) -> String? {
            switch owner {
            case "team": localized("cloudSettings.ownerTeam", "Server")
            case "me": localized("cloudSettings.ownerMine", "Mine")
            case "agent": localized("cloudSettings.ownerAgent", "Agent")
            default: nil
            }
        }
    }
}
