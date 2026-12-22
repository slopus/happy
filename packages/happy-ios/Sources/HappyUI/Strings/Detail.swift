import Foundation
import HappyCore

// A conversation's detail, opened from its header: its numbers, where it
// sits in the sidebar's tree, and desktop's Activity. English only, as the
// rest of V2 is.
extension Strings {
    public static var detailsHint: String { L.native_detail_detailsHint }
    public static var rename: String { L.native_detail_rename }
    public static var started: String { L.native_detail_started }
    public static var media: String { L.native_detail_media }
    public static var links: String { L.native_detail_links }
    public static var showMore: String { L.native_detail_showMore }
    public static var family: String { L.native_detail_family }
    public static var activity: String { L.native_detail_activity }
    public static var completed: String { L.native_detail_completed }
    public static var expanded: String { L.native_detail_expanded }
    public static var collapsed: String { L.native_detail_collapsed }
    public static var bot: String { L.native_detail_bot }
    public static var task: String { L.native_detail_task }
    public static var subtask: String { L.native_detail_subtask }
    public static var conversation: String { L.native_detail_conversation }
    /// Who started it, under its name: "Created by Ann".
    public static func createdBy(_ name: String) -> String { L.native_detail_createdBy(name: name) }
    /// Nothing recorded yet.
    public static let none = "—"

    /// "Today, 3:41 AM", "Yesterday, 9:12 PM", "Mon, 9:12 PM", "Oct 3", "Oct 3, 2025".
    public static func started(_ started: DetailFormat.Started) -> String {
        switch started {
        case .today(let date): L.native_detail_started_today(formatted: "\(date.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(AppLocalization.locale)))")
        case .yesterday(let date): L.native_detail_started_yesterday(formatted: "\(date.formatted(Date.FormatStyle(date: .omitted, time: .shortened).locale(AppLocalization.locale)))")
        case .weekday(let date): date.formatted(.dateTime.weekday(.abbreviated).hour().minute().locale(AppLocalization.locale))
        case .thisYear(let date): date.formatted(.dateTime.month(.abbreviated).day().locale(AppLocalization.locale))
        case .date(let date): date.formatted(.dateTime.month(.abbreviated).day().year().locale(AppLocalization.locale))
        }
    }

    /// A recording in the shared media, for VoiceOver.
    public static var sharedVideo: String { L.native_detail_sharedVideo }

    public static func age(_ age: DetailFormat.Age) -> String {
        switch age {
        case .justNow: L.native_detail_age_justNow
        case .minutes(let n): L.native_detail_age_minutes(n: n)
        case .hours(let n): L.native_detail_age_hours(n: n)
        case .days(let n): L.native_detail_age_days(n: n)
        case .months(let n): L.native_detail_age_months(n: n)
        case .years(let n): L.native_detail_age_years(n: n)
        }
    }

    /// A child's or a terminal's state, as desktop's Activity words it.
    public static func activityStatus(_ status: String, archived: Bool) -> String {
        if archived { return L.native_detail_activityStatus }
        return switch status {
        case "idle": L.native_detail_activityStatus_2
        case "thinking": L.native_detail_activityStatus_3
        case "generating_tools", "running_tools": L.native_detail_activityStatus_4
        default: L.native_detail_activityStatus_5
        }
    }

    public static var terminalRunning: String { L.native_detail_terminalRunning }

    /// "1.2M tokens".
    public static func tokenCount(_ count: Int) -> String { L.native_detail_tokenCount(count: "\(DetailFormat.tokens(count))") }
}
