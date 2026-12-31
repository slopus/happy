import Foundation
import HappyWire

/// Where a settings link (`happy://settings/<page>`, API.md "Settings
/// links") goes on this phone: the app's own page where it has one, a
/// Happy Cloud server's web settings for the rest, and nothing on any
/// other connection. Opening one only navigates. Android maps the pages
/// the same way, but for Sharing, which it has a screen for and this app
/// doesn't.
public enum SettingsLinkPlace: Equatable, Sendable {
    /// The connection's Settings.
    case general
    case systemNotifications
    case profile
    /// The computer's Voice page.
    case voice
    /// Happy Cloud's servers.
    case servers
    /// Read-only Happy Cloud compute pools and machines.
    case computes
    case secrets
    /// Happy Cloud's Members and Teams (`teams`, or `roles`, its old name).
    case members
    case teams
    /// Everywhere the person's Happy account is signed in, on Happy Cloud.
    case devices
    /// What the accounts spent; every agent connection has it.
    case usage
    /// The plugins store, where the server serves plugins.
    case plugins
    /// The machine the agent runs on, where the server serves it.
    case systemMonitor
    /// The server's own settings, for its owner (desktop's Administration).
    case administration
    /// Billing (desktop's `payments`), for who may manage payments; its
    /// own opening says where it goes for anyone else.
    case billing
    /// Happy Cloud's access policies, read-only.
    case policies
    /// The page in the web app, in Safari over the app.
    case web(URL)
    /// A Happy Cloud server's AI providers: the list, the chooser or one
    /// way of adding (`HappyLink.SettingsPage.providers…`).
    case providers(HappyLink.SettingsPage)

    /// `page` on a connection to `server`; nil where it's inert. `setting`,
    /// the one the link names, goes along to the web app; Settings
    /// finds its row for it (`settingRows`).
    public static func place(_ page: HappyLink.SettingsPage, server: String?, setting: String? = nil) -> SettingsLinkPlace? {
        let cloud = HappyCloud.isCloud(server)
        let web = HappyCloud.webSettings(server: server, page: page, setting: setting).map(SettingsLinkPlace.web)
        switch page {
        case .general: return .general
        case .notifications: return .systemNotifications
        case .account: return .profile
        case .voice: return .voice
        case .servers: return cloud ? .servers : .general
        case .providers, .providersAdd, .providersAddOpenAI, .providersAddAnthropic, .providersAddAPIKey:
            return cloud ? .providers(page) : web
        // Reading this phone's files is the desktop's: here, the chooser.
        case .providersImport:
            return cloud ? .providers(.providersAdd) : web
        case .compute, .computes: return cloud ? .computes : nil
        case .secrets: return cloud ? .secrets : nil
        case .policies, .policy: return cloud ? .policies : web
        case .members: return cloud ? .members : web
        case .teams, .roles: return cloud ? .teams : web
        case .devices: return cloud ? .devices : nil
        case .usage: return .usage
        case .plugins, .mcp: return .plugins
        case .systemMonitor: return .systemMonitor
        case .administration: return .administration
        case .payments: return .billing
        // No page of the app's: the web app's, on Happy Cloud.
        case .sharing, .instructions, .mobileAccess, .permissions, .browser, .tunnels, .repositories, .skills, .danger, .fileTiers, .experimental, .debug: return web
        }
    }

    /// The desktop's General settings the phone has, by their rows in
    /// Settings or on the page under it that holds each; the rest just
    /// open Settings.
    public static let settingRows = [
        "theme": "theme-adaptive",
        "theme-this-device-only": "theme-only-this-device",
        "group-tool-calls": "group-tool-calls",
        "hide-projects": "hide-projects",
        "hide-subtasks": "hide-subtasks",
        "message-sound": "notifications",
        "new-sessions-start-on": "agents-start",
        "default-model": "agents-model",
        "default-access": "agents-access",
        "native-app-version": "version",
        "share-analytics": "device-analytics",
        "always-allowed-tools": "agent-actions",
    ]

    /// The page `url` is a settings link to, when it names no other
    /// installation.
    public static func page(_ url: String) -> HappyLink.SettingsPage? {
        guard let link = HappyLink(url), link.instanceId == nil, case .settings(let page) = link.target else { return nil }
        return page
    }

    /// Whether a tap on `url`, a link in a conversation on `server`, opens
    /// anything: a settings page the phone has somewhere to show. The chat
    /// opens no other Happy link.
    public static func opens(_ url: String, server: String?) -> Bool {
        page(url).flatMap { place($0, server: server) } != nil
    }
}
