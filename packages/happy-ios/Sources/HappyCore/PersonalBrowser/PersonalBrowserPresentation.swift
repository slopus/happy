import Foundation

/// What the screen shows in place of the page, or `live` for the page.
public enum PersonalBrowserPhase: Equatable, Sendable {
    case live
    case connecting
    /// The stream broke; the last picture stays while another is tried.
    case reconnecting
    case starting
    case stopping
    case stopped
    case crashed(String, restarting: Bool)
    /// Open as an ordinary window on the computer: nothing is streamed.
    case window
    case noTabs
    case unavailable(String?)
    case unsupported
    case forbidden
    case revoked

    public init(_ snapshot: PersonalBrowserClient.Snapshot) {
        switch snapshot.connection {
        case .unsupported: self = .unsupported; return
        case .forbidden: self = .forbidden; return
        case .revoked: self = .revoked; return
        case .reconnecting: self = .reconnecting; return
        case .connecting: self = .connecting; return
        case .open: break
        }
        guard let browser = snapshot.browser else { self = .connecting; return }
        if let crash = browser.crash, browser.status != .running {
            self = .crashed(crash.message, restarting: crash.restarting)
            return
        }
        switch browser.status {
        case .running?: self = browser.tabs.isEmpty ? .noTabs : .live
        case .starting?, nil: self = .starting
        case .stopping?: self = .stopping
        case .stopped?: self = .stopped
        case .window?: self = .window
        case .unavailable?: self = .unavailable(browser.message)
        }
    }
}

/// Everything the screen renders, derived off the main thread from the
/// client's snapshot, so the main thread compares and applies only.
public struct PersonalBrowserPresentation: Equatable, Sendable {
    public struct Tab: Equatable, Sendable {
        public var id: String
        public var title: String
        public var active: Bool
    }

    public var phase: PersonalBrowserPhase
    public var activeTabId: String?
    public var url: String
    /// The address as the bar shows it while nobody edits it.
    public var host: String
    public var loading: Bool
    public var canGoBack: Bool
    public var canGoForward: Bool
    public var tabs: [Tab]
    /// The name of the viewer driving the page when it isn't this one;
    /// `.some(nil)` for one with no name.
    public var otherController: String??
    public var controlling: Bool
    public var focus: PersonalBrowserFocus?
    public var prompts: [PersonalBrowserPrompt]
    public var failure: PersonalBrowserClient.Failure?
    /// Whether the page takes input now.
    public var interactive: Bool

    public init(_ snapshot: PersonalBrowserClient.Snapshot) {
        phase = PersonalBrowserPhase(snapshot)
        let browser = snapshot.browser
        let active = browser?.activeTab
        activeTabId = active?.id
        url = active?.url ?? ""
        host = Self.host(url)
        loading = active?.loading ?? false
        canGoBack = active?.canGoBack ?? false
        canGoForward = active?.canGoForward ?? false
        tabs = (browser?.tabs ?? []).map { Tab(id: $0.id, title: Self.title($0), active: $0.id == active?.id) }
        otherController = snapshot.otherController.map { $0.name }
        controlling = snapshot.controlling
        interactive = snapshot.connection == .open && phase == .live
        focus = interactive ? snapshot.focus : nil
        prompts = snapshot.connection == .open ? snapshot.prompts : []
        failure = snapshot.failure
    }

    /// A tab as a list names it: its title, else its address, else new.
    static func title(_ tab: PersonalBrowserState.Tab) -> String {
        if !tab.title.trimmingCharacters(in: .whitespaces).isEmpty { return tab.title }
        let host = host(tab.url)
        return host.isEmpty ? "" : host
    }

    /// `https://www.example.com/a?b` reads `example.com`; a page that
    /// isn't on the web, such as `about:blank`, reads as nothing.
    public static func host(_ url: String) -> String {
        guard let components = URLComponents(string: url), let scheme = components.scheme?.lowercased(),
              scheme == "http" || scheme == "https", var host = components.host, !host.isEmpty else { return "" }
        if host.hasPrefix("www.") { host.removeFirst(4) }
        return host
    }
}
