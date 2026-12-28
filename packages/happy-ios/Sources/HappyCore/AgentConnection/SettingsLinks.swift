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
    case profile
    /// The computer's Voice page.
    case voice
    /// Happy Cloud's servers.
    case servers
    /// Read-only Happy Cloud compute pools and machines.
    case computes
    case secrets
    /// Happy Cloud's Members and Teams (`roles`, the page's old name).
    case members
    case teams
    /// Happy Cloud's access policies, read-only.
    case policies
    /// The page in the web app, in Safari over the app.
    case web(URL)
    /// A Happy Cloud server's AI providers: the list, the chooser or one
    /// way of adding (`HappyLink.SettingsPage.providers…`).
    case providers(HappyLink.SettingsPage)

    /// `page` on a connection to `server`; nil where it's inert.
    public static func place(_ page: HappyLink.SettingsPage, server: String?) -> SettingsLinkPlace? {
        let cloud = HappyCloud.isCloud(server)
        switch page {
        case .general: return .general
        case .account: return .profile
        case .voice: return .voice
        case .servers: return cloud ? .servers : .general
        case .providers, .providersAdd, .providersAddOpenAI, .providersAddAnthropic, .providersAddAPIKey:
            return cloud ? .providers(page) : HappyCloud.webSettings(server: server, page: page).map(SettingsLinkPlace.web)
        // Reading this phone's files is the desktop's: here, the chooser.
        case .providersImport:
            return cloud ? .providers(.providersAdd) : HappyCloud.webSettings(server: server, page: page).map(SettingsLinkPlace.web)
        case .computes: return cloud ? .computes : nil
        case .secrets: return cloud ? .secrets : nil
        case .policy: return cloud ? .policies : HappyCloud.webSettings(server: server, page: page).map(SettingsLinkPlace.web)
        case .members: return cloud ? .members : HappyCloud.webSettings(server: server, page: page).map(SettingsLinkPlace.web)
        case .roles: return cloud ? .teams : HappyCloud.webSettings(server: server, page: page).map(SettingsLinkPlace.web)
        default: return HappyCloud.webSettings(server: server, page: page).map(SettingsLinkPlace.web)
        }
    }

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
