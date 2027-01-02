#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

extension UIViewController {
    /// A Happy link tapped in a message or a document, `happy://`, a share
    /// link or a Happy Cloud server's web link: what this conversation's installation holds opens here
    /// (a file through `file`, when given); anything else goes through
    /// instance-link routing, which opens it on its connection or says it
    /// can't. False for a link that is no Happy link.
    func openHappyLink(_ text: String, references: References, rows: [Row], session: Session,
                       file: ((HappyLink.File) -> Void)? = nil, contextFile: ((ContextFile) -> Void)? = nil) -> Bool {
        if SettingsLinks.openNotificationsOnTap(text) { return true }
        // A Happy Cloud invite, in either form, is neither this
        // installation's link nor a page for the browser: its invite.
        if let invite = CloudInviteLink(text) {
            openCloudInvite(invite)
            return true
        }
        let link: HappyLink
        switch ChatLinks.kind(text, references: references) {
        case .contextFile(let file):
            contextFile?(file)
            return true
        case .here(let local, _):
            link = local
            switch link.target {
            case .reference(let named) where named.kind == .space:
                present(SpaceViewController(session: session, id: named.id, preview: named.preview), animated: true)
                return true
            case .reference(let named) where named.kind == .folder:
                FolderLinks.open(named.id, session: session, from: self)
                return true
            case .reference(let named):
                openReference(.init(kind: named.kind.rawValue, id: named.id, version: named.version, workspaceId: named.workspaceId), references: references, rows: rows, session: session)
                return true
            case .settings(let page):
                SettingsLinks.open(page, options: link.providerOptions, setting: link.setting, session: session, from: self)
                return true
            case .file(let linked):
                // A vault's file opens in its vault.
                if let vault = linked.target.vaultId {
                    VaultLinks.open(surfaceId: vault, path: linked.path, session: session, from: self)
                    return true
                }
                if let file { file(linked); return true }
            case .message(let message):
                openMessage(message, rows: rows, session: session)
                return true
            }
        case .channel(let channel):
            guard case .reference(let named) = channel.target else { return true }
            navigationController?.pushViewController(ChannelViewController(session: session, channelId: named.id), animated: true)
            return true
        case .mention:
            // A person a shared link names: their profile, where the server has them.
            if !HappyLink.isHappyURL(text), let link = ChatLinks.happyLink(text), case .reference(let named) = link.target, named.kind == .user, UserProfileViewController.offered(session) {
                let name = references.users[named.id] ?? ""
                navigationController?.pushViewController(UserProfileViewController(session: session, user: TeamUser(id: named.id, name: name)), animated: true)
            }
            return true
        case .words:
            // An invalid task path must never fall through to a browser or computer.
            if references.contextAgentId != nil, text.hasPrefix("/") { return true }
            return HappyLink.isHappyURL(text) || ChatLinks.happyLink(text) != nil
        case .elsewhere(let remote):
            link = remote
        case .web:
            return false
        }
        // A server web link names its server: routed as written.
        if link.server != nil { openHappyLink(text); return true }
        // A link naming no installation is this conversation's.
        let instanceId = link.instanceId ?? session.instanceId
        openHappyLink(instanceId.flatMap { HappyLink(link.target, instanceId: $0, setting: link.setting).url } ?? text)
        return true
    }

    /// A link to one message: its conversation opens on it, the message in
    /// the middle and lit; one this screen shows already moves to it. A
    /// message that isn't there (deleted, or too far back) says so.
    func openMessage(_ message: HappyLink.Message, rows: [Row], session: Session) {
        if let here = self as? MessageFocusing, here.focus(message) { return }
        switch message.conversation {
        case .agent(let agentId):
            if ServerDocumentScreens.open(agentId, messageId: message.messageId, session: session, from: self) { return }
            let row = rows.first { ($0.kind == .space || $0.kind == .session) && $0.agentId == agentId }
            let intro: ChatViewController.Intro? = switch row?.mark {
            case .clay(let slug)?: .clay(slug)
            default: nil
            }
            let chat = ChatViewController(session: session, agentId: agentId, title: row?.label ?? "", spaceId: row?.spaceId, intro: intro, focusing: message.messageId)
            navigationController?.pushViewController(chat, animated: true)
        case .channel(let channelId):
            navigationController?.pushViewController(ChannelViewController(session: session, channelId: channelId, focusing: message.messageId), animated: true)
        }
    }

    /// What a message or a document names, opened over this screen: an
    /// artifact at the version the reference pinned, a Surface, or a
    /// conversation as its row in `rows` opens it. What `references`
    /// don't hold opens nothing.
    func openReference(_ reference: HappyReferences.Reference, references: References, rows: [Row], session: Session) {
        if reference.kind == "artifact" {
            // Still being read, the viewer reads it itself.
            var known: (title: String, type: String, latest: Int) = ("", "", 1)
            switch references.artifacts[reference.id] {
            case .active(let title, let type, let latest)?: known = (title, type, latest)
            case nil: let store = session.store; Task { await store.readArtifacts([reference.id]) }
            default: return
            }
            var artifact = Artifact(id: reference.id, version: reference.version ?? known.latest, type: known.type, title: known.title, followsLatest: reference.version == nil)
            artifact.pinned = reference.version != nil
            openArtifact(artifact, session: session)
            return
        }
        if reference.kind == "quest" {
            guard references.quests != nil else { return }
            ServerDocumentScreens.openQuest(reference.id, session: session, from: self)
            return
        }
        if reference.kind == "computer" {
            ComputeViewController.open(reference.id, session: session, from: self)
            return
        }
        if reference.kind == "repository" {
            // The app has no page of them: where a link to Settings › Repositories goes.
            SettingsLinks.open(.repositories, session: session, from: self)
            return
        }
        if reference.kind == "vault" {
            let screen = references.surfaces[reference.id].map { SurfaceScreens.make(session: session, surface: $0) }
                ?? SurfaceElsewhereViewController(title: Strings.Vaults.title, message: Strings.Surfaces.notAvailable, identifier: "vault-not-available")
            navigationController?.pushViewController(screen, animated: true)
            return
        }
        if reference.kind == "surface" {
            // A todo list, document or calendar kept its ID when it became
            // an artifact: a link naming no Surface opens the artifact.
            // A channel or DM is a Surface too: its conversation.
            if references.surfaces[reference.id] == nil, let channel = references.chats[reference.id] {
                let title = channel.isDM ? channel.name : "# " + channel.name
                navigationController?.pushViewController(ChannelViewController(session: session, channelId: reference.id, title: title), animated: true)
                return
            }
            guard let surface = references.surfaces[reference.id] else {
                return openReference(.init(kind: "artifact", id: reference.id), references: references, rows: rows, session: session)
            }
            navigationController?.pushViewController(SurfaceScreens.make(session: session, surface: surface), animated: true)
            return
        }
        guard let entity = references.entity(reference) else {
            // There, but not the reader's to see: said, and nothing opens.
            if references.isPrivate(reference) { (self as? NoAccessSaying)?.sayNoAccess() }
            return
        }
        if ServerDocumentScreens.open(entity.agentId, session: session, from: self) { return }
        // A bot's or task's own conversation opens as its row opens it: renamed in its bar, its mark in the intro.
        let row = rows.first { $0.kind == .space && $0.agentId == entity.agentId }
        let intro: ChatViewController.Intro? = switch row?.mark {
        case .clay(let slug)?: .clay(slug)
        default: nil
        }
        let title = references.view(reference).label
        let chat = ChatViewController(session: session, agentId: entity.agentId, title: title, spaceId: row?.spaceId, intro: intro)
        navigationController?.pushViewController(chat, animated: true)
    }
}

/// A screen that says a link names a conversation the reader may not see.
@MainActor
protocol NoAccessSaying: AnyObject {
    func sayNoAccess()
}

/// A conversation on screen, which a link to one of its own messages
/// moves within instead of opening it again.
@MainActor
protocol MessageFocusing: AnyObject {
    /// False when `message` is another conversation's.
    func focus(_ message: HappyLink.Message) -> Bool
}

extension UIViewController {
    /// "This message isn't available" (or `text`), over the top of this
    /// screen, until it is closed or the screen goes (`hideUnavailable`).
    func sayUnavailable(_ toast: WarningToastView, _ text: String = Strings.Chat.messageUnavailable) {
        if toast.superview !== view { view.addSubview(toast) }
        view.bringSubviewToFront(toast)
        toast.place(in: view.bounds, safeArea: view.safeAreaInsets)
        toast.show(text)
    }

    /// From the screen's layout: the toast keeps its place.
    func placeUnavailable(_ toast: WarningToastView) {
        guard toast.superview === view else { return }
        view.bringSubviewToFront(toast)
        toast.place(in: view.bounds, safeArea: view.safeAreaInsets)
    }
}
#endif
