import Foundation
import HappyCore

// happy-app has no artifact list, so en.ts has none of these words. They
// follow Happy Desktop's artifact words (its sidebar's Artifacts row, the
// artifact viewer's notices) and stay English in every language, as the
// agent screens' others do. Today and Yesterday are happy-app's session
// history's, translated as those are.
extension Strings {
    enum Artifacts {
        static var title: String { L.native_artifacts_title }
        static var search: String { L.native_artifacts_search }
        static var empty: String { L.native_artifacts_empty }
        static var noMatches: String { L.native_artifacts_noMatches }
        static var unsupported: String { L.native_artifacts_unsupported }
        static var unavailable: String { L.native_artifacts_unavailable }
        static var loading: String { L.native_artifacts_loading }
        static var open: String { L.native_artifacts_open }
        static var copyTitle: String { L.native_artifacts_copyTitle }
        static var new: String { L.native_artifacts_new }
        static var newDocument: String { L.native_artifacts_newDocument }
        static var newTodoList: String { L.native_artifacts_newTodoList }
        static var namePlaceholder: String { L.native_artifacts_namePlaceholder }
        static var create: String { L.native_artifacts_create }
        static var cancel: String { L.native_artifacts_cancel }
        static var save: String { L.native_artifacts_save }
        static var notMadeTitle: String { L.native_artifacts_notMadeTitle }
        static func notMade(_ reason: String) -> String { L.native_artifacts_notMade(reason: reason) }
        static var rename: String { L.native_artifacts_rename }
        static var renameTitle: String { L.native_artifacts_renameTitle }
        static var choosePicture: String { L.native_artifacts_choosePicture }
        static var removePicture: String { L.native_artifacts_removePicture }
        static var pictureFailedTitle: String { L.native_artifacts_pictureFailedTitle }
        static func pictureFailed(_ reason: String) -> String { L.native_artifacts_pictureFailed(reason: reason) }
        /// A calendar opens on the computer: the phone has no calendar.
        static var calendarElsewhere: String { L.native_artifacts_calendarElsewhere }

        /// A kind's name, as a row's subtitle says it.
        nonisolated static func kind(_ type: String, live: Bool = false) -> String {
            if live { return L.native_artifacts_kind }
            switch type {
            case "markdown": return "Markdown"
            case "html": return L.native_artifacts_kind_2
            case "image": return L.native_artifacts_kind_3
            case "image_series": return L.native_artifacts_kind_4
            case "video": return L.native_artifacts_kind_5
            case "document": return L.native_artifacts_kind_6
            case "gen_ui": return L.native_artifacts_kind_7
            case "rich_document": return L.native_artifacts_kind_8
            case "todo": return L.native_artifacts_kind_9
            case "calendar": return L.native_artifacts_kind_10
            case "model": return L.native_artifacts_kindModel
            default: return type.isEmpty ? L.native_artifacts_kind_11 : type.replacingOccurrences(of: "_", with: " ").capitalized
            }
        }

        /// The words a list's derivation says dates in, captured on the
        /// main thread when the screen is built (`localized` is the main
        /// thread's), so the work off it never reads the screens' language.
        struct DateWords: Sendable, Equatable {
            var language: String
            var today: String
            var yesterday: String

            @MainActor
            static var current: DateWords {
                DateWords(language: AppLocalization.language, today: Strings.SessionHistory.today, yesterday: Strings.SessionHistory.yesterday)
            }

            /// A date bucket's heading.
            nonisolated func bucket(_ bucket: DateBucket, now: Date, calendar: Calendar) -> String {
                switch bucket {
                case .today: return today
                case .yesterday: return yesterday
                case .previous7Days: return L.native_artifacts_dateWords_bucket_previous7Days
                case .previous30Days: return L.native_artifacts_dateWords_bucket_previous30Days
                case .month(let year, let month):
                    let thisYear = calendar.component(.year, from: now)
                    let formatter = formatter(calendar)
                    formatter.setLocalizedDateFormatFromTemplate(year == thisYear ? "MMMM" : "MMMM y")
                    let date = calendar.date(from: DateComponents(year: year, month: month, day: 1)) ?? now
                    return formatter.string(from: date)
                }
            }

            /// When a row last changed, as short as its bucket allows: the
            /// time today and yesterday, the weekday within the week, the
            /// day and month this year, the whole date before.
            nonisolated func time(_ date: Date, now: Date, calendar: Calendar) -> String {
                let formatter = formatter(calendar)
                switch DateBucket.of(date, now: now, calendar: calendar) {
                case .today, .yesterday:
                    formatter.timeStyle = .short
                    formatter.dateStyle = .none
                case .previous7Days:
                    formatter.setLocalizedDateFormatFromTemplate("EEEE")
                default:
                    let sameYear = calendar.component(.year, from: date) == calendar.component(.year, from: now)
                    formatter.setLocalizedDateFormatFromTemplate(sameYear ? "MMMd" : "yMMMd")
                }
                return formatter.string(from: date)
            }

            private nonisolated func formatter(_ calendar: Calendar) -> DateFormatter {
                let formatter = DateFormatter()
                formatter.locale = Locale(identifier: language)
                formatter.calendar = calendar
                formatter.timeZone = calendar.timeZone
                return formatter
            }
        }
    }
}
