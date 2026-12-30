#if canImport(UIKit)
import HappyCore
import Network
import UIKit
import WebKit

/// Owns the proxy's lifetime, separately from the view (inline and fullscreen).
@MainActor
final class BrowserPage {
    let configuration: WKWebViewConfiguration
    let url: URL
    private(set) var isSpace = false
    /// An artifact's: it waits out a bad connection (`PageRetry`).
    private(set) var isArtifact = false
    private var port: UInt16
    let proxy: BrowserProxy
    /// Why the proxy refused tunnels, for the error page.
    var refusals: BrowserRefusals { proxy.refusals }

    private init(url: URL, proxy: BrowserProxy, port: UInt16, rules: WKContentRuleList) {
        self.url = url; self.proxy = proxy; self.port = port
        configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.userContentController.add(rules)
        PageGeolocation.deny(in: configuration.userContentController)
        configureProxy()
    }

    private func configureProxy() {
        var settings = ProxyConfiguration(httpCONNECTProxy: .hostPort(host: .ipv4(.loopback), port: NWEndpoint.Port(rawValue: port)!))
        settings.allowFailover = false
        settings.applyCredential(username: proxy.username, password: proxy.password)
        configuration.websiteDataStore.proxyConfigurations = [settings]
    }

    /// Listens again if the system took the proxy's listener away while the
    /// app was suspended, and points the page's own store at the new port:
    /// what it shows stays, and what it asks for next goes through.
    /// `anew`: even one that seems to listen.
    func revive(anew: Bool = false) async throws {
        let now = try await proxy.revive(anew: anew)
        guard now != port else { return }
        port = now
        configureProxy()
    }

    static func artifact(client: AgentClient, _ source: ArtifactSource, version: Int, entry: String) async throws -> BrowserPage {
        let page = try await html(client: client, entry: entry, source: source) { authority, workspaceID in
            .artifact(source, version: version, authority: authority, workspaceID: workspaceID)
        }
        page.isArtifact = true
        return page
    }

    static func space(client: AgentClient, edition: SpaceApp.Edition, preview: Bool) async throws -> BrowserPage {
        let page = try await html(client: client, entry: edition.version.entryPath, source: nil) { authority, workspaceID in
            .space(id: edition.space.id, version: edition.version.number, preview: preview, authority: authority, workspaceID: workspaceID)
        }
        page.isSpace = true
        return page
    }

    /// A Space has no source agent. Like a source-free HTML artifact it can
    /// use only a confirmed host workspace, or its own files and API alone.
    private static func html(client: AgentClient, entry: String, source: ArtifactSource?, scope: (BrowserPolicy.Authority, String?) -> BrowserProxy.Scope) async throws -> BrowserPage {
        let host = "a\(UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()).happy-artifact.invalid"
        let path = entry.split(separator: "/").map { String($0).addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? String($0) }.joined(separator: "/")
        guard let url = URL(string: "http://\(host)/\(path)"), let authority = BrowserPolicy.Authority(url: url) else { throw BrowserError.malformed }
        let workspaceID: String?
        do { workspaceID = try await client.browserWorkspace(of: source) } catch {
            // An artifact without a workspace shows on its files alone; one
            // whose workspace couldn't be asked for waits, or everything it
            // loads from outside would stay shut for good.
            if source != nil, PageAnswer.isConnection(error) { throw error }
            workspaceID = nil
        }
        try Task.checkCancellation()
        return try await start(url: url, proxy: BrowserProxy(client: client, scope: scope(authority, workspaceID)))
    }

    /// A vault's artifact entry at one version, on an origin of its own
    /// that serves its files and nothing else.
    static func vault(client: AgentClient, surfaceId: String, entryId: String, version: Int, entry: String) async throws -> BrowserPage {
        let host = "v\(UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()).happy-artifact.invalid"
        let path = entry.split(separator: "/").map { String($0).addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? String($0) }.joined(separator: "/")
        guard let url = URL(string: "http://\(host)/\(path)"), let authority = BrowserPolicy.Authority(url: url) else { throw BrowserError.malformed }
        let page = try await start(url: url, proxy: BrowserProxy(client: client, scope: .vaultArtifact(surfaceId: surfaceId, entryId: entryId, version: version, authority: authority)))
        page.isArtifact = true
        return page
    }

    /// A widget's web page on an origin of its own, with the page API and no
    /// other network.
    static func widget(client: AgentClient, id: String, document: Data) async throws -> BrowserPage {
        let host = "w\(UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()).happy-artifact.invalid"
        guard let url = URL(string: "http://\(host)/"), let authority = BrowserPolicy.Authority(url: url) else { throw BrowserError.malformed }
        return try await start(url: url, proxy: BrowserProxy(client: client, scope: .widget(id: id, document: document, authority: authority)))
    }

    static func workspace(client: AgentClient, url: URL, workspaceID: String) async throws -> BrowserPage {
        guard BrowserPolicy.Authority(url: url) != nil else { throw BrowserError.malformed }
        return try await start(url: url, proxy: BrowserProxy(client: client, scope: .workspace(id: workspaceID)))
    }

    /// A page from an agent's chat, in the network its commands run in.
    static func agent(client: AgentClient, url: URL, network: BrowserAgentNetwork) async throws -> BrowserPage {
        guard BrowserPolicy.Authority(url: url) != nil else { throw BrowserError.malformed }
        return try await start(url: url, proxy: BrowserProxy(client: client, scope: .agent(network)))
    }

    /// A live artifact at its version's URL, http or https, through the
    /// artifact's own proxy in the network it was made on. Its store is
    /// this page's alone, and nothing bridges its `/api/*` to the daemon.
    static func live(client: AgentClient, url: URL, artifactID: String) async throws -> BrowserPage {
        guard BrowserPolicy.Authority(url: url) != nil, BrowserNetwork.artifact(artifactID).path != nil else { throw BrowserError.malformed }
        let page = try await start(url: url, proxy: BrowserProxy(client: client, scope: .liveArtifact(id: artifactID)))
        page.isArtifact = true
        return page
    }

    /// A link to the loopback opens on its alias: the computer's loopback.
    private static func start(url: URL, proxy: BrowserProxy) async throws -> BrowserPage {
        do {
            let rules = try await phoneRules()
            return BrowserPage(url: BrowserPolicy.Loopback.alias(url) ?? url, proxy: proxy, port: try await proxy.start(), rules: rules)
        } catch { await proxy.stop(); throw error }
    }

    /// WebKit never proxies the phone's own loopback, so nothing a page
    /// loads may name it, in any spelling WebKit canonicalizes to. A page
    /// opened there is on its alias instead, which these leave alone.
    private static var compiledPhoneRules: WKContentRuleList?
    private static func phoneRules() async throws -> WKContentRuleList {
        if let compiledPhoneRules { return compiledPhoneRules }
        // Content blockers match without `|`: each spelling, then each after a user.
        let hosts = [#"127\.[0-9]+\.[0-9]+\.[0-9]+[:/]"#, #"localhost\.?[:/]"#, #"[^/:]*\.localhost\.?[:/]"#, #"0\.0\.0\.0[:/]"#, #"\[::1?\]"#,
                     #"\[::ffff:127\."#, #"\[::ffff:7f"#, #"\[::ffff:0:0\]"#]
        let rules = hosts.flatMap { [#"^[a-z]+://"# + $0, #"^[a-z]+://[^/]*@"# + $0] }.map { filter in
            #"{"trigger":{"url-filter":""# + filter.replacingOccurrences(of: "\\", with: "\\\\") + #""},"action":{"type":"block"}}"#
        }.joined(separator: ",")
        guard let list = try await WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "happy-phone-loopback", encodedContentRuleList: "[\(rules)]") else { throw BrowserError.unavailable }
        compiledPhoneRules = list
        return list
    }

    deinit { let proxy = proxy; Task { await proxy.stop() } }
}
#endif
