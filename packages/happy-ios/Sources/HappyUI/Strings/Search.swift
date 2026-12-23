import Foundation
import HappyCore

// The headings over a narrowed search's results, as desktop's ⌘K palette
// words them (`palette.moreResults`, `palette.mentions`, `palette.archived`).
// The scopes' own names are `Search.Scope.label`, shared with Android.
extension Strings {
    enum Search {
        static var moreResults: String { L.native_search_moreResults }
        static var inMessagesAndDocuments: String { L.native_search_inMessagesAndDocuments }
        static var archived: String { L.native_searchShown_archived }
    }
}
