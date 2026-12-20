import Foundation
import HappyCore

// Someone's profile on a Happy Cloud server, and the people search finds
// there. English only, as the rest of V2 is.
extension Strings {
    public enum UserProfile {
        public static var people: String { L.native_userProfile_people }
        public static var tasks: String { L.native_userProfile_tasks }
        public static var activeTasks: String { L.native_userProfile_activeTasks }
        public static var activeDays: String { L.native_userProfile_activeDays }
        public static var lastActive: String { L.native_userProfile_lastActive }
        public static var tokens: String { L.native_userProfile_tokens }
        public static var teams: String { L.native_userProfile_teams }
        public static var owner: String { L.native_userProfile_owner }
        public static var member: String { L.native_userProfile_member }
        public static var lastActivity: String { L.native_userProfile_lastActivity }
        public static var untitledTask: String { L.native_userProfile_untitledTask }
        public static var leftServer: String { L.native_userProfile_leftServer }
        public static var notAllowed: String { L.native_userProfile_notAllowed }
        public static var notFound: String { L.native_userProfile_notFound }
        public static var failed: String { L.native_userProfile_failed }

        /// "14 of 30".
        public static func activeDays(_ days: Int) -> String { L.native_userProfile_activeDays_2(days: days) }

        /// The window a token total counts over.
        public static func window(_ window: AgentWire.UsageWindow) -> String {
            switch window {
            case .hour: L.native_userProfile_window_hour
            case .day: L.native_userProfile_window_day
            case .week: L.native_userProfile_window_week
            case .month: L.native_userProfile_window_month
            }
        }

        /// Whether they are an owner of the server: `owner`, their flag
        /// from `GET /v0/members`, else the profile's `teamRole`, which is
        /// nil once they left.
        public static func standing(owner: Bool?, teamRole: String?) -> String {
            if let owner { return owner ? Self.owner : member }
            guard let teamRole else { return leftServer }
            return teamRole == "owner" ? Self.owner : member
        }

        /// "2 hours ago", "Just now".
        public static func ago(_ age: DetailFormat.Age) -> String {
            age == .justNow ? Strings.age(age) : L.native_userProfile_ago(age: "\(Strings.age(age))")
        }
    }
}
