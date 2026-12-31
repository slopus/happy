import Foundation
import HappyCore

extension Strings {
    /// The Handbook page and the pages it opens.
    enum Handbook {
        static var title: String { L.native_handbook_title }
        static var search: String { L.native_handbook_search }
        static var personal: String { L.native_handbook_private }
        static var alwaysInContext: String { L.native_handbook_alwaysInContext }
        static var security: String { L.native_handbook_security }
        static var loading: String { L.native_handbook_loading }
        static var empty: String { L.native_handbook_empty }
        static var emptyDetail: String { L.native_handbook_emptyDetail }
        static var noResults: String { L.native_handbook_noResults }
        static var failed: String { L.native_handbook_failed }
        static var unavailable: String { L.native_handbook_unavailable }
        /// Over a page whose latest text agents don't follow yet, with why where it's known.
        static func notFollowed(_ error: HandbookPublishError?) -> String {
            switch error?.code {
            case HandbookPublishError.handbookBudget: L.native_handbook_notFollowed_handbookBudget
            case HandbookPublishError.securityBudget: L.native_handbook_notFollowed_securityBudget
            default: L.native_handbook_notFollowed
            }
        }
        static var pageEmpty: String { L.native_handbook_pageEmpty }
        static var pageFailed: String { L.native_handbook_pageFailed }
    }

    /// The Memory page: its graph, its tables and an entry's own page.
    enum Memory {
        static var title: String { L.native_memory_title }
        static var graph: String { L.native_memory_graph }
        static var table: String { L.native_memory_table }
        static var loading: String { L.native_memory_loading }
        static var empty: String { L.native_memory_empty }
        static var emptyDetail: String { L.native_memory_emptyDetail }
        static var unavailable: String { L.native_memory_unavailable }
        static var failed: String { L.native_memory_failed }
        static var noRecords: String { L.native_memory_noRecords }
        static var pickClass: String { L.native_memory_class }
        static var links: String { L.native_memory_links }
        static var linkedFrom: String { L.native_memory_linkedFrom }
        static var history: String { L.native_memory_history }
        static var retracted: String { L.native_memory_retracted }
        static var bySystem: String { L.native_memory_bySystem }
        static var byAgent: String { L.native_memory_byAgent }
        static var byPerson: String { L.native_memory_byPerson }
        static var entityFailed: String { L.native_memory_entityFailed }
        static var entityGone: String { L.native_memory_entityGone }
        static var disabled: String { L.native_memory_disabled }
        /// A class in the table's picker, with how many records it has.
        static func kind(_ name: String, count: Int) -> String { "\(name) · \(count)" }
    }

    /// The Files page: the team's vaults.
    enum Files {
        static var title: String { L.native_files_title }
        static var loading: String { L.native_files_loading }
        static var empty: String { L.native_files_empty }
        static var emptyDetail: String { L.native_files_emptyDetail }
        static var readOnly: String { L.native_files_readOnly }
    }
}
