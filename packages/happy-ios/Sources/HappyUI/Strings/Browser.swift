import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import HappyCore

// The in-app browser has no screen in happy-app; these are this app's own,
// in Safari's words where Safari says the same thing.
extension Strings {
    enum Browser {
        static var back: String { L.native_browser_back }
        static var forward: String { L.native_browser_forward }
        static var reload: String { L.native_browser_reload }
        static var stop: String { L.native_browser_stop }
        static var share: String { L.native_browser_share }
        static var shareLink: String { L.native_browser_shareLink }
        static var copyLink: String { L.native_browser_copyLink }
        static var openInSafari: String { L.native_browser_openInSafari }
        static var tryAgain: String { L.native_browser_tryAgain }
        static var cantOpenLink: String { L.native_browser_cantOpenLink }

        /// The error page's title and the sentence under it. `computer` is
        /// the agent connection's name; `host` the page's host.
        static func failure(_ problem: BrowserProblem, computer: String, host: String?) -> (title: String, message: String) {
            let site = host.map { "“\($0)”" } ?? L.native_browser_site
            switch problem {
            case .noNetwork:
                return (L.native_browser_failure, L.native_browser_failure_2)
            case .computerUnreachable:
                return (L.native_browser_failure_3(computer: computer), L.native_browser_failure_4(computer: computer))
            case .unavailable:
                return (L.native_browser_failure_5, L.native_browser_failure_6)
            case .liveUnavailable:
                return (L.native_browser_failure_7, L.native_browser_failure_8)
            case .computeDisconnected:
                return (L.native_browser_failure_9, L.native_browser_failure_10)
            case .computer(.gone):
                return (L.native_links_gone, L.native_links_goneDetail)
            case .computer(.forbidden(let message)):
                return (L.native_links_forbidden, message ?? L.native_links_forbiddenDetail)
            case .computer(.offline):
                return (L.native_links_offline, L.native_links_offlineDetail)
            case .computer(.noAgent):
                return (L.native_links_noAgent, L.native_links_noAgentDetail)
            case .computer(.changed):
                return (L.native_browser_failure_29, L.native_links_changedDetail)
            case .hostNotFound:
                return (L.native_browser_failure_11, L.native_browser_failure_12(computer: computer, site: "\(site)"))
            case .serverNotResponding:
                return (L.native_browser_failure_13, L.native_browser_failure_14(site: "\(site)"))
            case .timedOut:
                return (L.native_browser_failure_15, L.native_browser_failure_16(prefix: "\(site.prefix(1).uppercased() + site.dropFirst())"))
            case .insecure:
                return (L.native_browser_failure_17, L.native_browser_failure_18(site: "\(site)"))
            case .http(let status):
                return (L.native_browser_failure_19(status: "\(status)"), L.native_browser_failure_20(localizedString: "\(HTTPURLResponse.localizedString(forStatusCode: status).capitalized)"))
            case .crashed:
                return (L.native_browser_failure_21, L.native_browser_failure_22)
            case .unsupported(let scheme):
                return (cantOpenLink, scheme.isEmpty ? L.native_browser_failure_23 : L.native_browser_failure_24(scheme: "\(scheme)"))
            case .tunnelsBlocked:
                return (L.native_browser_failure_25, L.native_browser_failure_26)
            case .signInRequired:
                return (L.native_browser_failure_27, L.native_browser_failure_28(computer: computer))
            case .other(let description):
                return (L.native_browser_failure_29, description)
            }
        }
    }
}
