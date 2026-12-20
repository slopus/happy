import Foundation
import HappyCore

// Who else looks at a conversation or Surface, in its header. English
// only, as the rest of V2 is.
extension Strings {
    public enum Viewers {
        public static var title: String { L.native_viewers_title }
        public static var someone: String { L.native_viewers_someone }

        /// "4m", on a face that was here minutes ago.
        public static func badge(_ minutes: Int) -> String { L.native_viewers_badge(minutes: minutes) }

        /// "Kirill · here now", "Anna · 6 min ago", "Max · Nov 12".
        public static func row(_ name: String, _ when: ViewerTiers.When, now: Date = Date(), calendar: Calendar = .current) -> String {
            "\(name) · \(self.when(when, now: now, calendar: calendar))"
        }

        /// "Anna · editing": a row with its own ending.
        public static func row(_ name: String, _ when: String) -> String { "\(name) · \(when)" }

        /// In a document, someone whose cursor is in it now.
        public static var editingNow: String { L.native_viewers_editingNow }

        /// "Anna is editing", "Anna and Max are editing".
        public static func editing(_ names: [String]) -> String {
            switch names.count {
            case 0: ""
            case 1: L.native_viewers_editing_1(names: "\(names[0])")
            default: L.native_viewers_editing(dropLast: "\(names.dropLast().joined(separator: ", "))", names: "\(names.last!)")
            }
        }

        public static func when(_ when: ViewerTiers.When, now: Date = Date(), calendar: Calendar = .current) -> String {
            switch when {
            case .now: return L.native_viewers_when_now
            case .minutes(let minutes): return L.native_viewers_when_minutes(minutes: minutes)
            case .hours(let hours): return L.native_viewers_when_hours(hours: hours)
            case .day(let date):
                let formatter = DateFormatter()
                formatter.calendar = calendar
                formatter.locale = Locale(identifier: "en_US")
                formatter.setLocalizedDateFormatFromTemplate(calendar.isDate(date, equalTo: now, toGranularity: .year) ? "MMMd" : "yMMMd")
                return formatter.string(from: date)
            }
        }

        /// The slot's spoken summary: "2 here now, 3 seen before".
        public static func summary(here: Int, others: Int) -> String {
            switch (here, others) {
            case (0, 0): return L.native_viewers_summary
            case (_, 0): return L.native_viewers_summary_2(here: here)
            case (0, _): return L.native_viewers_summary_3(others: others)
            default: return L.native_viewers_summary_4(here: here, others: others)
            }
        }
    }
}
