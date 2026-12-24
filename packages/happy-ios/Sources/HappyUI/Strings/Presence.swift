import Foundation
import HappyCore

// Who is online and when someone was last in the app, a person's own
// status, and the mark on what an agent wrote as them.
extension Strings {
    enum PresenceLine {
        static var online: String { L.native_headerStatus_online }

        /// "last seen 5 minutes ago", "last seen at 3:42 PM", "last seen Dec 12".
        static func lastSeen(_ seen: LastSeen, locale: Locale = AppLocalization.locale, timeZone: TimeZone = .autoupdatingCurrent) -> String {
            func time(_ date: Date) -> String { format("jmm", date, locale, timeZone) }
            return switch seen {
            case .justNow: L.native_presence_lastSeenJustNow
            case .minutes(let count): L.native_presence_lastSeenMinutes(count: count)
            case .today(let date): L.native_presence_lastSeenToday(time: time(date))
            case .yesterday(let date): L.native_presence_lastSeenYesterday(time: time(date))
            case .day(let date): L.native_presence_lastSeenDay(date: format("MMMd", date, locale, timeZone))
            }
        }

        private static func format(_ template: String, _ date: Date, _ locale: Locale, _ timeZone: TimeZone) -> String {
            let formatter = DateFormatter()
            formatter.locale = locale
            formatter.timeZone = timeZone
            formatter.setLocalizedDateFormatFromTemplate(template)
            return formatter.string(from: date)
        }

        /// "online" or when they were last here; nil for someone never seen,
        /// or whose presence isn't told.
        static func words(_ presence: HappyCore.Presence?, now: Date = Date(), calendar: Calendar = .autoupdatingCurrent, locale: Locale = AppLocalization.locale) -> String? {
            guard let presence else { return nil }
            if presence.online { return online }
            return presence.lastSeenAt.map { lastSeen(.of($0, now: now, calendar: calendar), locale: locale, timeZone: calendar.timeZone) }
        }
    }

    enum OwnStatus {
        static var title: String { L.native_status_title }
        static var set: String { L.native_status_set }
        static var placeholder: String { L.native_status_placeholder }
        static var save: String { L.native_status_save }
        static var clear: String { L.native_status_clear }
        static var removeEmoji: String { L.native_status_removeEmoji }
        static var couldNotSave: String { L.native_status_couldNotSave }

        /// "🌴 On holiday"; either alone.
        static func line(_ status: UserStatus?) -> String? {
            let line = [status?.emoji, status?.text].compactMap { $0?.isEmpty == false ? $0 : nil }.joined(separator: " ")
            return line.isEmpty ? nil : line
        }
    }

    /// On what a person's agent wrote as them; safe off the main thread.
    enum WithAI {
        static var mark: String { L.native_messaging_withAI }
        /// Who wrote a message quoted or forwarded. On one line it is cut in
        /// its middle, so a long name gives way before the mark.
        static func name(_ name: String) -> String { L.native_messaging_nameWithAI(name: name) }
    }
}
