import Foundation
import HappyCore

// A Happy Cloud server's access policies: Settings › Policies, a policy's
// page, and what applies to a plugin or one of its tools.
extension Strings {
    enum Policies {
        static var title: String { L.native_policies_title }
        static var loading: String { L.native_policies_loading }
        static var empty: String { L.native_policies_empty }
        static var failed: String { L.native_policies_failed }
        static var forbidden: String { L.native_policies_forbidden }
        static var unavailable: String { L.native_policies_unavailable }
        static var hidden: String { L.native_policies_hidden }
        static var gone: String { L.native_policies_gone }
        static var policy: String { L.native_policies_policy }
        static var allow: String { L.native_policies_allow }
        static var deny: String { L.native_policies_deny }
        static var onUse: String { L.native_policies_onUse }
        static var allowed: String { L.native_policies_allowed }
        static var denied: String { L.native_policies_denied }
        static var off: String { L.native_policies_off }
        static var on: String { L.native_policies_on }
        static var notYou: String { L.native_policies_notYou }
        static var ignored: String { L.native_policies_ignored }
        static var ignoredWhy: String { L.native_policies_ignoredWhy }
        static var category: String { L.native_policies_category }
        static var state: String { L.native_policies_state }
        static var changed: String { L.native_policies_changed }
        static func agentFor(_ name: String) -> String { L.native_policies_agentFor(name: name) }
        static var anAgent: String { L.native_policies_anAgent }
        static var showJSON: String { L.native_policies_showJSON }
        static var hideJSON: String { L.native_policies_hideJSON }
        static var copyJSON: String { L.native_policies_copyJSON }
        static var applying: String { L.native_policies_applying }
        static var noneApply: String { L.native_policies_noneApply }
        static var outcomes: String { L.native_policies_outcomes }
        static var toolsUnavailable: String { L.native_policies_toolsUnavailable }
        static var tools: String { L.native_policies_tools }
        static var searchTools: String { L.native_policies_searchTools }
        static var noTools: String { L.native_policies_noTools }

        /// `at` (milliseconds) as a day and time, in the app's language.
        static func when(_ at: Double) -> String {
            Date(timeIntervalSince1970: at / 1000).formatted(.dateTime.month(.abbreviated).day().year().hour().minute().locale(AppLocalization.locale))
        }
    }
}
