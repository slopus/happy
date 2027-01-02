#if canImport(UIKit)
import HappyCore
import HappyWire
import UIKit

/// Where feedback opens from: the drawer's and the sidebar's foot, a
/// chat's header on an iPad and its page on a phone, Settings, and the
/// menus of the screens before there is any of these. One report for the
/// app, whichever opens it.
@MainActor
enum FeedbackScreens {
    /// `os` is the system's own name, as in "iPadOS 26.1".
    private static let app = FeedbackStore(
        appVersion: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String,
        os: UIDevice.current.systemName + " " + UIDevice.current.systemVersion,
        draft: draft
    )
    private static let draft = FeedbackDraft.file(in: FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first)
    #if DEBUG || HAPPY_FIXTURES
    /// A test's or the harness's own, which sends nowhere.
    static var stand: FeedbackStore?
    static var store: FeedbackStore { stand ?? app }
    /// Starts a harness launch without what an earlier one wrote.
    static func forget() { draft?.write(nil) }
    #else
    static var store: FeedbackStore { app }
    #endif

    static func open(from controller: UIViewController) {
        let shell = controller.viewIfLoaded?.window?.rootViewController as? ShellViewController
        controller.present(FeedbackViewController(store: store, context: context(shell)).sheet(), animated: true)
    }

    /// The Happy Agent on screen and the page open there, by the link to
    /// it. Nothing of a Happy CLI account: no link opens its sessions, and
    /// its server is no Happy Agent.
    static func context(_ shell: ShellViewController?) -> FeedbackContext {
        guard let shell, let home = shell.agentHome, let session = Session.session(for: home.connectionID, context: shell.context) else { return .none }
        let connections = shell.context.account.agentConnections
        func place(_ kind: FeedbackPlace.Kind, _ link: String?) -> FeedbackPlace? {
            FeedbackPlace(kind: kind, link: link, server: connections.server(for: home.connectionID), instanceId: session.instanceId)
        }
        let open = switch ScreenPlace.screen(in: shell, home: home) {
        // A conversation's own page, and a tool call's, are about the conversation.
        case let page as SessionDetailViewController: place(.chat, HappyLink(.reference(.init(kind: .agent, id: page.agentId))).url)
        case let call as AgentToolViewController: place(.chat, HappyLink(.reference(.init(kind: .agent, id: call.agentId))).url)
        // A channel by the link its Share gives.
        case let channel as ChannelViewController: place(.chat, HappyLink(.reference(.init(kind: .surface, id: channel.channelId))).url)
        case let page as ChannelSettingsViewController: place(.chat, HappyLink(.reference(.init(kind: .surface, id: page.channelId))).url)
        default: {
            let view = ScreenPlace(session: session).top(in: shell, home: home)
            return place(view.kind == "conversation" ? .chat : .page, view.url)
        }()
        }
        return FeedbackContext(agentVersion: session.home.agentVersion, place: open)
    }

    /// Where a chat's header has room for a button: a phone's gives the
    /// room to the title, and the chat's own page has the row.
    static func fitsHeader(_ traits: UITraitCollection) -> Bool { traits.horizontalSizeClass == .regular }

    /// The bar's megaphone.
    static func barItem(from controller: UIViewController) -> UIBarButtonItem {
        let item = UIBarButtonItem(image: .icon(Glyphs.icon("feedback"), size: 20), primaryAction: UIAction { [weak controller] _ in
            if let controller { open(from: controller) }
        })
        item.accessibilityLabel = Strings.Feedback.title
        item.accessibilityIdentifier = "feedback-button"
        return item
    }

    /// A menu's.
    static func menuAction(from controller: UIViewController) -> UIAction {
        let action = UIAction(title: Strings.Feedback.title, image: .icon(Glyphs.icon("feedback"), size: 20)) { [weak controller] _ in
            if let controller { open(from: controller) }
        }
        action.accessibilityIdentifier = "feedback-button"
        return action
    }

    /// A page's, or Settings'.
    static func row(from controller: UIViewController) -> SettingsRow {
        SettingsRow(SettingsIndex.feedback, action: { [weak controller] in
            if let controller { open(from: controller) }
        })
    }
}
#endif
