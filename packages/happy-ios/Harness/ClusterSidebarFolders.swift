#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit

/// Sidebar folders with pictures on `ClusterServer` (`-sidebar -folders
/// -entityicons`): one in an icon, one in a photo, one in art, one in an
/// emoji, one with none (its first item's stands in) and one with nothing
/// to wear but the glyph. An Edit is taken as the server takes it, answered
/// with the whole sidebar. `-nofolderavatars`: a server from before the
/// pictures, whose folders are only renamed.
/// `-open folderedit -holdrow <folder>` opens its Edit; `-pick <name>` and
/// `-tab icons|art|emoji` tap a tile in it, `-done` its Done.
/// `-unsavedfolder`: `folderedit` opens on a folder just made here, called
/// `-holdrow`'s name, which the server never gets round to answering.
/// `-open hold -holdrow <row> -holdpick <item>` picks an item of the held
/// row's menu, such as Add to folder.
enum ClusterSidebarFolders {
    static let served = ProcessInfo.processInfo.arguments.contains("-folders")
    static let pictured = !ProcessInfo.processInfo.arguments.contains("-nofolderavatars")

    struct Folder {
        var id: String
        var name: String
        var items: [String]
        var pick: EntityPick?
        var photo = false
    }

    nonisolated(unsafe) static var folders = [
        Folder(id: "mobile", name: "Mobile launch", items: ["task:t1", "channel:launch"], pick: .icon(EntityIcon(name: "rocket", color: "#1a73e8"))),
        Folder(id: "trip", name: "Team trip", items: ["channel:trio"], photo: true),
        Folder(id: "brand", name: "Brand", items: ["channel:design"], pick: .art("sunrise")),
        Folder(id: "ideas", name: "Ideas", items: ["channel:seven"], pick: .emoji("💡")),
        Folder(id: "people", name: "People", items: ["channel:humans"]),
        Folder(id: "later", name: "Follow-ups", items: ["channel:spec"]),
    ]
    nonisolated(unsafe) static var changes = 0

    static var items: [String] { folders.map { "folder:" + $0.id } }
    static var held: Set<String> { Set(folders.flatMap(\.items)) }
    static var capabilities: [String] { ["\"sidebarFolders\":true"] + (pictured ? ["\"sidebarFolderAvatars\":true"] : []) + (ClusterPeopleShares.served ? ClusterPeopleShares.capabilities : []) }

    /// The bootstrap of a server with folders: its health lays the sidebar out and names them.
    static func capable(_ bootstrap: String) -> String {
        guard served, bootstrap.contains(#""capabilities":{"#) else { return bootstrap }
        let layout = bootstrap.contains(#""sidebarLayout":true"#) ? [] : [#""sidebarLayout":true"#]
        return bootstrap.replacingOccurrences(of: #""capabilities":{"#, with: #""capabilities":{"# + (layout + capabilities).joined(separator: ",") + ",")
    }

    /// The read's `folders`.
    static var json: String {
        let list = folders.map { folder -> String in
            let avatar: AgentWire.Avatar? = if folder.photo { AgentWire.Avatar(thumbhash: ClusterEntityIcons.thumbhash(ClusterEntityIcons.photo), kind: "image", source: "user") }
                else { folder.pick.map { ClusterEntityIcons.avatar($0, thumbhash: nil) } }
            let items = folder.items.map { "\"\($0)\"" }.joined(separator: ",")
            return #"{"id":"\#(folder.id)","name":"\#(folder.name)","items":[\#(items)],"createdBy":"steve","revision":1,"shared":\#(!ClusterPeopleShares.served || folder.id == "mobile"),"avatar":\#(pictured ? ClusterEntityIcons.json(avatar) : "null")}"#
        }
        return "[" + list.joined(separator: ",") + "]"
    }

    /// `/v0/sidebar/folders/:id` and its picture; `sidebar` is what a change answers.
    static func answer(_ method: String, _ path: String, sent: JSONValue?, sidebar: () -> String) -> HTTP1Response? {
        // Busy for good: the folder stays the phone's own.
        if served, method == "POST", path == "/v0/sidebar/folders" { return HTTP1Response(status: 503, headers: [:], body: Data()) }
        let parts = (path.split(separator: "?", maxSplits: 1).first ?? "").split(separator: "/").map(String.init)
        guard served, parts.count >= 4, parts[..<3] == ["v0", "sidebar", "folders"], let at = folders.firstIndex(where: { $0.id == parts[3] }) else { return nil }
        switch (method, parts.count > 4 ? parts[4] : "") {
        case ("GET", "avatar"):
            let png = folders[at].photo ? ClusterEntityIcons.photo : folders[at].pick.flatMap { ClusterEntityIcons.picture($0, path: path) }
            return png.map { HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: $0) }
        case ("PATCH", ""):
            if let name = sent?["name"]?.stringValue { folders[at].name = name }
        case ("DELETE", "avatar"):
            (folders[at].photo, folders[at].pick) = (false, nil)
        case ("PUT", "avatar"):
            folders[at].pick = sent.flatMap { try? JSONDecoder().decode(EntityPick.self, from: JSONEncoder().encode($0)) }
            folders[at].photo = folders[at].pick == nil
        default: return nil
        }
        changes += 1
        return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(sidebar().utf8))
    }

    /// The Edit of the folder named `name`, as its menu opens it.
    @MainActor static func edit(_ name: String, session: Session, host: UIViewController, arguments: [String]) async {
        session.link.want(.online)
        if arguments.contains("-unsavedfolder") {
            await session.engine.arrangement.folderCreate(name: name)
            for _ in 0..<40 where session.home.arranged?.contains(where: { $0.label == name }) != true { try? await Task.sleep(for: .milliseconds(50)) }
        }
        guard let row = session.home.arranged?.first(where: { $0.label == name }), let subject = EntityIconActions.subject(row, session: session) else { return }
        let actions = EntityIconActions(session: session, controller: host)
        ClusterEntityIcons.keep(actions)
        actions.choose(subject)
        try? await Task.sleep(for: .seconds(1.5))
        guard let picker = (host.presentedViewController as? UINavigationController)?.viewControllers.first as? EntityIconPickerViewController else { return }
        func value(_ flag: String) -> String? { arguments.firstIndex(of: flag).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil } }
        let tab: EntityIconPickerViewController.Tab? = switch value("-tab") { case "icons": .icons; case "art": .art; case "emoji": .emoji; default: nil }
        picker.drive(tab: tab, pick: value("-pick"), color: nil)
        guard arguments.contains("-done"), let done = picker.navigationItem.rightBarButtonItem else { return }
        try? await Task.sleep(for: .seconds(1))
        if let action = done.primaryAction { action.performWithSender(done, target: nil) }
        else if let selector = done.action { UIApplication.shared.sendAction(selector, to: done.target, from: done, for: nil) }
    }

    /// Picks the item called `title` in the menu that is up.
    @MainActor static func pick(_ title: String, in window: UIView) {
        func all(_ view: UIView) -> [UIView] { view.subviews + view.subviews.flatMap(all) }
        all(window).compactMap { $0 as? UIControl }.first { $0.accessibilityLabel == title }?.sendActions(for: .touchUpInside)
    }
}
#endif
