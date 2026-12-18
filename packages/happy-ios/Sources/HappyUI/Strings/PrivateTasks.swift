import Foundation
import HappyCore

extension Strings {
    /// Private tasks: new work's Private, a private task's self-destruct
    /// timer, and deleting one. Not in happy-app's catalogs: every
    /// language's are in `TranslationCatalog.nativeSources`
    /// (`privateTasksSources`).
    enum PrivateTasks {
        private static func word(_ key: String, _ english: String) -> String {
            localized("native.privateTasks.\(key)", english)
        }

        /// New work's two modes at the bar's right: everyone it is shared
        /// with may read it, or only its owner.
        static var shared: String { word("shared", "Shared") }
        static var toggle: String { word("toggle", "Private") }
        static var off: String { word("off", "Off") }
        /// New work's words while Private is on.
        static var title: String { word("title", "Create a private thread") }
        static var lede: String { word("lede", "Only you can read it. It stays out of memory, and you can set it to delete itself.") }
        static var selfDestruct: String { word("selfDestruct", "Self-destruct") }
        /// When a private task deletes itself, as its detail says it.
        static func deletesAt(_ time: String) -> String {
            localized("native.privateTasks.deletesAt", ["time": .text(time)], "Deletes \(time)")
        }
        static var delete: String { word("delete", "Delete") }
        static var deleteTitle: String { word("deleteTitle", "Delete this thread?") }
        static var deleteMessage: String { word("deleteMessage", "It is deleted for good, with everything in it. This can’t be undone.") }
        static var deleteFailed: String { word("deleteFailed", "Couldn’t delete this thread") }
        static var changeFailed: String { word("changeFailed", "Couldn’t change this thread") }

        /// The self-destruct picker's choice, by its length.
        static func timer(_ timer: SelfDestructTimer) -> String {
            switch timer {
            case .off: off
            case .hour: word("hour", "1 hour")
            case .day: word("day", "1 day")
            case .week: word("week", "7 days")
            case .month: word("month", "30 days")
            }
        }
    }
}

/// The self-destruct timers every client offers a private task.
enum SelfDestructTimer: CaseIterable, Equatable {
    case off, hour, day, week, month

    /// How long after it is set the task deletes itself (ms); nil for off.
    var afterMs: Double? {
        switch self {
        case .off: nil
        case .hour: 3_600_000
        case .day: 86_400_000
        case .week: 7 * 86_400_000
        case .month: 30 * 86_400_000
        }
    }

    init(afterMs: Double?) {
        self = Self.allCases.first { $0.afterMs == afterMs } ?? .off
    }
}
