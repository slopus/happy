import Foundation
import HappyCore

// happy-app has no todo lists, so en.ts has none of these words. They
// follow Happy Desktop's todo Surface (`happy-agent-todo-surface`: its
// field, rows, completed toggle and notices) and stay English in every
// language, as the agent screens' others do.
extension Strings {
    enum Todos {
        static var title: String { L.native_todos_title }

        // One list.
        static var add: String { L.native_todos_add }
        static var empty: String { L.native_todos_empty }
        static var loading: String { L.native_todos_loading }
        static var missing: String { L.native_todos_missing }
        static func showCompleted(_ count: Int) -> String { L.native_todos_showCompleted(count: count) }
        static func hideCompleted(_ count: Int) -> String { L.native_todos_hideCompleted(count: count) }
        static var completed: String { L.native_todos_completed }
        static var more: String { L.native_todos_more }
        static var showDeleted: String { L.native_todos_showDeleted }
        static var deletedTitle: String { L.native_todos_deletedTitle }
        static var deletedEmpty: String { L.native_todos_deletedEmpty }
        static var deletedLoading: String { L.native_todos_deletedLoading }
        static var restore: String { L.native_todos_restore }
        static var delete: String { L.native_todos_delete }
        static var history: String { L.native_todos_history }
        static var undo: String { L.native_todos_undo }
        static func deleted(_ text: String) -> String { L.native_todos_deleted(text: text) }
        static func failure(_ reason: String) -> String { L.native_todos_failure(reason: reason) }
        static var dismiss: String { L.native_todos_dismiss }
        static var todoText: String { L.native_todos_todoText }
        static var notSent: String { L.native_todos_notSent }
        static var moveUp: String { L.native_todos_moveUp }
        static var moveDown: String { L.native_todos_moveDown }
        static var someone: String { L.native_todos_someone }

        static func markDone(_ text: String) -> String { L.native_todos_markDone(text: text) }
        static func markNotDone(_ text: String) -> String { L.native_todos_markNotDone(text: text) }
        static func deleteLabel(_ text: String) -> String { L.native_todos_deleteLabel(text: text) }
        static func deleteHeading(_ text: String) -> String { L.native_todos_deleteHeading(text: text) }
        static func addedBy(_ name: String) -> String { L.native_todos_addedBy(name: name) }
        static var done: String { L.native_todos_done }
        static var notDone: String { L.native_todos_notDone }
        static var heading: String { L.native_todos_heading }

        // A todo's history.
        static var historyTitle: String { L.native_todos_historyTitle }
        static var historyEmpty: String { L.native_todos_historyEmpty }
        static var historyUnavailable: String { L.native_todos_historyUnavailable }
        static var historyLoading: String { L.native_todos_historyLoading }
        static var agent: String { L.native_todos_agent }

        /// What a revision did, as its row says it.
        static func change(_ change: TodoRevision.Change) -> String {
            switch change {
            case .created: L.native_todos_change_created
            case .edited(let from): L.native_todos_change_edited(from: "\(from)")
            case .completed: L.native_todos_change_completed
            case .reopened: L.native_todos_change_reopened
            case .deleted: L.native_todos_change_deleted
            case .restored: L.native_todos_change_restored
            case .moved: L.native_todos_change_moved
            case .editedAnd(let state): L.native_todos_change_editedAnd(change: "\(Self.change(state).lowercased())")
            }
        }

        // Another kind of Surface, which the phone doesn't open.
        static var openOnComputer: String { L.native_todos_openOnComputer }
    }
}
