import Foundation
import HappyCore

extension Strings {
    /// Private tasks: new work's Private, a private task's self-destruct
    /// timer, and deleting one. Not in happy-app's catalogs: every
    /// language's are in `TranslationCatalog.nativeSources`
    /// (`privateTasksSources`).
    enum PrivateTasks {

        /// New work's two modes at the bar's right: everyone it is shared
        /// with may read it, or only its owner.
        static var shared: String { L.native_privateTasks_shared }
        static var toggle: String { L.native_privateTasks_toggle }
        static var off: String { L.native_privateTasks_off }
        /// New work's words while Private is on.
        static var title: String { L.native_privateTasks_title }
        static var lede: String { L.native_privateTasks_lede }
        static var selfDestruct: String { L.native_privateTasks_selfDestruct }
        /// When a private task deletes itself, as its detail says it.
        static func deletesAt(_ time: String) -> String {
            L.native_privateTasks_deletesAt(time: time)
        }
        static var delete: String { L.native_privateTasks_delete }
        static var deleteTitle: String { L.native_privateTasks_deleteTitle }
        static var deleteMessage: String { L.native_privateTasks_deleteMessage }
        static var deleteFailed: String { L.native_privateTasks_deleteFailed }
        static var changeFailed: String { L.native_privateTasks_changeFailed }

        /// The self-destruct picker's choice, by its length.
        static func timer(_ timer: SelfDestructTimer) -> String {
            switch timer {
            case .off: off
            case .hour: L.native_privateTasks_hour
            case .day: L.native_privateTasks_day
            case .week: L.native_privateTasks_week
            case .month: L.native_privateTasks_month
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
