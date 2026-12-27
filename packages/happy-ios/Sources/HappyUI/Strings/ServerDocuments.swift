import HappyCore

extension Strings {
    /// Tasks with content, documents and todo lists (`ServerDocument`).
    enum ServerDocuments {
        static var newDocument: String { L.native_serverDocuments_newDocument }
        static var newTodoList: String { L.native_serverDocuments_newTodoList }
        static var documentDetail: String { L.native_serverDocuments_documentDetail }
        static var todoListDetail: String { L.native_serverDocuments_todoListDetail }
        static var viewOnly: String { L.native_serverDocuments_viewOnly }
        static var title: String { L.native_serverDocuments_title }
        static var changePicture: String { L.native_serverDocuments_changePicture }
        static var rename: String { L.native_serverDocuments_rename }
        static var renameFailed: String { L.native_serverDocuments_renameFailed }
        static var createFailed: String { L.native_serverDocuments_createFailed }
        static var lost: String { L.native_serverDocuments_lost }
        static var lostBody: String { L.native_serverDocuments_lostBody }
        static func unsaved(_ title: String) -> String { L.native_serverDocuments_unsaved(title: title) }
        static var unsavedBody: String { L.native_serverDocuments_unsavedBody }
        static var copyText: String { L.native_serverDocuments_copyText }
        static var discard: String { L.native_serverDocuments_discard }
        static var openSidebar: String { L.native_serverDocuments_openSidebar }
        static var closeSidebar: String { L.native_serverDocuments_closeSidebar }
        static var chat: String { L.native_serverDocuments_chat }
    }
}
