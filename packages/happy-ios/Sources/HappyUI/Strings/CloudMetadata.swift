import Foundation
import HappyCore

extension Strings {
    enum CloudMetadata {
        static var secrets: String { L.cloudSettings_secrets }
        static var noSecrets: String { L.cloudSettings_noSecrets }
        static var failed: String { L.cloudSettings_loadFailed }
        static var loading: String { L.common_loading }
        static var retry: String { L.common_retry }

        static func owner(_ owner: String?) -> String? {
            switch owner {
            case "team": L.cloudSettings_ownerTeam
            case "me": L.cloudSettings_ownerMine
            case "agent": L.cloudSettings_ownerAgent
            default: nil
            }
        }
    }
}
