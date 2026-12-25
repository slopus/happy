#if canImport(UIKit)
import HappyCore
import UIKit

/// A sidebar folder's link, `happy://folders/<id>` or its share link: the
/// folder is joined on top of the shown space's recents (`entries/open`,
/// the only way in besides being given it), or shown in the space it
/// stands in already, unfolded, with home's sidebar in view.
@MainActor
enum FolderLinks {
    static func open(_ folderId: String, session: Session, shell: ShellViewController?) {
        let store = session.engine.arrangement
        Task { await store.folderOpen(folderId) }
        shell?.revealHome()
    }

    static func open(_ folderId: String, session: Session, from controller: UIViewController) {
        open(folderId, session: session, shell: controller.view.window?.rootViewController as? ShellViewController)
    }
}
#endif
