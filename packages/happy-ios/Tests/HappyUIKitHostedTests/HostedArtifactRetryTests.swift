#if canImport(UIKit)
@testable import HappyCore
@testable import HappyUI
import HappyWire
import Network
import UIKit
import WebKit
import XCTest

/// A computer whose link a test takes away: with it down, every request
/// and every connection to it fails as the transport's do.
private actor WeakDaemon: AgentTransport {
    enum Kind { case page, app, live, markdown, picture }

    let pages = BrowserStateDaemon()
    let kind: Kind
    private var up: Bool
    /// The API's status for the version while up, 200 for its answer.
    private var status = 200
    /// Only the version is served; every file's read fails.
    private var filesDown = false
    private var underWay = 0
    private(set) var tries = 0
    private(set) var fileTries = 0
    private(set) var mostAtOnce = 0

    init(_ kind: Kind = .page, up: Bool = false) { self.kind = kind; self.up = up }

    func set(up: Bool) async { self.up = up; await pages.setDown(!up) }
    func set(status: Int) { self.status = status }
    func set(filesDown: Bool) { self.filesDown = filesDown }

    func browserConnection() async throws -> any BrowserStream {
        guard up else { tries += 1; throw URLError(.networkConnectionLost) }
        return try await pages.browserConnection()
    }
    func close() async {}

    static let html = BrowserStateDaemon.page(title: "Report", text: "ready")
    static let appHTML = #"<!doctype html><html><head><meta name="happy-page-mode" content="app"></head><body style="background:#124;color:#fff"><p id="result">ready</p></body></html>"#

    private var file: ArtifactDaemon.File {
        switch kind {
        case .page, .live: .init(path: "index.html", mimeType: "text/html", data: Data(Self.html.utf8))
        case .app: .init(path: "index.html", mimeType: "text/html", data: Data(Self.appHTML.utf8))
        case .markdown: .init(path: "report.md", mimeType: "text/markdown", data: Data("# Report\n\nWritten on the computer.".utf8))
        case .picture: .init(path: "chart.png", mimeType: "image/png", data: UIGraphicsImageRenderer(size: CGSize(width: 60, height: 40)).pngData { UIColor.systemTeal.setFill(); $0.fill(CGRect(x: 0, y: 0, width: 60, height: 40)) })
        }
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        guard path.hasPrefix("/v0/artifacts/art1") else { return HTTP1Response(status: 200, body: Data((path == "/v0/config" ? #"{"config":{"node":{"name":"Studio Mac"}}}"# : "{}").utf8)) }
        if path.contains("/files/") {
            fileTries += 1
            guard up, !filesDown else { throw URLError(.networkConnectionLost) }
            return ArtifactDaemon.serve(file, range: headers["Range"])
        }
        guard path.contains("/versions/") else {
            guard up else { throw URLError(.networkConnectionLost) }
            return HTTP1Response(status: 200, body: Data(#"{"artifact":{"id":"art1","type":"html"}}"#.utf8))
        }
        tries += 1
        underWay += 1
        mostAtOnce = max(mostAtOnce, underWay)
        try? await Task.sleep(for: .milliseconds(20))
        underWay -= 1
        guard up else { throw URLError(.networkConnectionLost) }
        guard status == 200 else {
            // Happy's own refusals say so; a 401 here is the edge's, for a token it won't have.
            return HTTP1Response(status: status, headers: status == 401 ? [:] : ["content-type": "application/json"], body: Data(#"{"error":"no","code":"no"}"#.utf8))
        }
        let entry = #"{"path":"\#(file.path)","mimeType":"\#(file.mimeType)","size":\#(file.data.count)}"#
        let live = kind == .live ? #","live":{"url":"http://localhost:4100/","networkId":"c-agent1"}"# : ""
        return HTTP1Response(status: 200, body: Data(#"{"version":{"artifactId":"art1","number":3,"title":"Report","entry":\#(entry),"files":[\#(entry)]\#(live)}}"#.utf8))
    }
}

/// Happy Cloud's accounts service: refreshes a token, can't be reached, or
/// refuses the grant.
private final class Accounts: HTTPTransport, @unchecked Sendable {
    enum Way { case answers, unreachable, refuses }
    private let lock = NSLock()
    private var way: Way
    private var count = 0
    init(_ way: Way = .refuses) { self.way = way }
    var asked: Int { lock.withLock { count } }
    func set(_ next: Way) { lock.withLock { way = next } }

    /// Says it is for the test's server, which is all the app reads of it.
    static let token: String = {
        func part(_ json: String) -> String { Data(json.utf8).base64EncodedString().replacingOccurrences(of: "=", with: "").replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_") }
        return [part("{}"), part(#"{"aud":"\#(HappyCloud.server(named: "retry-test"))/"}"#), "s"].joined(separator: ".")
    }()

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        switch lock.withLock({ count += 1; return way }) {
        case .unreachable: throw URLError(.networkConnectionLost)
        case .refuses: return HTTPResponse(status: 400, body: Data(#"{"error":"invalid_grant"}"#.utf8), headers: ["Content-Type": "application/json"])
        case .answers: return HTTPResponse(status: 200, body: Data(#"{"access_token":"\#(Self.token)","token_type":"Bearer","expires_in":900}"#.utf8), headers: ["Content-Type": "application/json"])
        }
    }
}

/// An artifact opened, and kept open, over a connection that isn't there:
/// it waits and tries again for as long as it is on screen, never on an
/// error page, and opens by itself. Nothing here is ever tapped.
@MainActor
final class HostedArtifactRetryTests: XCTestCase {
    override func setUp() async throws {
        LegacyFonts.registerBundledFonts()
        // A minute of a person's waiting in a few seconds.
        PageRetrier.pace = 10
        NetworkPath.shared.force(true)
    }

    override func tearDown() async throws {
        PageRetrier.pace = 1
        NetworkPath.shared.force(nil)
    }

    private func until(_ what: String, timeout: Duration = .seconds(20), file: StaticString = #filePath, line: UInt = #line, _ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + timeout
        while ContinuousClock.now < deadline {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("Timed out waiting for \(what)", file: file, line: line)
        throw BrowserError.timeout
    }

    /// A Happy Cloud server signed in to, `access` its token.
    private func session(_ daemon: WeakDaemon, accounts: Accounts = Accounts(), expired: Bool = false) async throws -> Session {
        let account = AccountController(serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "retry-test", credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
                                        agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in daemon })
        account.agentConnections.tokens = OAuthTokenClient(http: accounts)
        await account.agentConnections.setForeground(false)
        let server = HappyCloud.server(named: "retry-test"), method = HappyCloud.method(server: server)
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: server + "/")
        let connection = try await account.agentConnections.addServer(AgentOrigin(server), signIn: .init(method: method, grant: grant, userId: "u1"),
                                                                      access: .init(token: Accounts.token, expiresAt: expired ? .distantPast : .distantFuture), name: "Retry")
        let context = AppContext(account: account, variant: .preview, version: "test")
        let session = try XCTUnwrap(Session.session(for: connection.id, context: context))
        XCTAssertTrue(session.client.cluster, "Not a Happy Cloud client")
        addTeardownBlock { @MainActor [context] in
            await session.engine.stop()
            Session.forget(connection.id)
            try? await context.account.agentConnections.remove(connection.id)
        }
        return session
    }

    private func open(_ daemon: WeakDaemon, type: String = "html", accounts: Accounts = Accounts(), expired: Bool = false) async throws -> (UIWindow, UINavigationController, ArtifactViewController) {
        let session = try await session(daemon, accounts: accounts, expired: expired)
        let screen = ArtifactViewController(session: session, artifact: Artifact(id: "art1", version: 3, type: type, title: "Report", followsLatest: true))
        let navigation = UINavigationController(rootViewController: UIViewController())
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: navigation)
        navigation.pushViewController(screen, animated: false)
        window.layoutIfNeeded()
        return (window, navigation, screen)
    }

    private func find(_ id: String, in view: UIView) -> UIView? {
        if view.accessibilityIdentifier == id { return view }
        for child in view.subviews { if let found = find(id, in: child) { return found } }
        return nil
    }

    /// The words of the wait on screen now, nil while none show.
    private func words(_ window: UIWindow) -> String? {
        func shown(_ view: UIView) -> ConnectionWaitView? {
            guard !view.isHidden else { return nil }
            if let wait = view as? ConnectionWaitView { return wait }
            for child in view.subviews.reversed() { if let found = shown(child) { return found } }
            return nil
        }
        return shown(window)?.text
    }

    private func checkNoError(_ window: UIWindow, file: StaticString = #filePath, line: UInt = #line) {
        if let error = find("browser-error", in: window) { XCTAssertTrue(error.isHidden, "An error page shows", file: file, line: line) }
        XCTAssertNil((find("artifact-message", in: window) as? UILabel)?.text, "An error message shows", file: file, line: line)
    }

    private func browser(in controller: UIViewController) -> BrowserViewController? {
        controller.children.compactMap { $0 as? BrowserViewController }.first
    }

    private func text(_ web: WKWebView?) async -> String? {
        try? await web?.evaluateJavaScript("document.querySelector('#result')?.textContent") as? String
    }

    // MARK: Opening

    func testAnArtifactOpensByItselfAfterManyFailures() async throws {
        let daemon = WeakDaemon()
        let (window, _, screen) = try await open(daemon)
        defer { window.isHidden = true }
        XCTAssertNil(words(window), "At first it looks like any load")
        try await until("the wait to be said") { words(window) != nil }
        XCTAssertEqual(words(window), "Connecting…")
        try await until("many tries") { checkNoError(window); return await daemon.tries >= 9 }
        XCTAssertEqual(words(window), "Connecting…", "Still waiting, still calm")
        let most = await daemon.mostAtOnce
        XCTAssertEqual(most, 1, "One try at a time")
        try await shots(window, "artifact-connecting")

        NetworkPath.shared.force(false)
        try await until("the network's words") { words(window) == "Waiting for network…" }
        try await shots(window, "artifact-waiting-for-network")

        await daemon.set(up: true)
        try await until("the page") { await text(browser(in: screen)?.web) == "ready" }
        XCTAssertNil(words(window))
        checkNoError(window)
        try await shots(window, "artifact-opened")
    }

    func testAPageWhoseOwnLoadFailsWaitsAndLoads() async throws {
        let daemon = BrowserStateDaemon()
        await daemon.setDown(true)
        let page = try await BrowserPage.artifact(client: HostedDeadProxyTests.cloudClient(daemon), .catalog("art1"), version: 1, entry: "index.html")
        let browser = BrowserViewController(url: page.url, artifact: .catalog("art1"), page: page)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: browser))
        defer { window.isHidden = true }
        try await until("many tries") { checkNoError(window); return browser.retryState.failures >= 6 }
        XCTAssertNil(browser.problem)
        XCTAssertEqual(words(window), "Connecting…")
        try await shots(window, "artifact-page-connecting")
        await daemon.setDown(false)
        try await until("the page") { await text(browser.web) == "ready" }
        try await until("the wait to be over") { browser.retryState.phase == .idle && browser.retryState.failures == 0 }
        XCTAssertNil(words(window))
    }

    func testAGatewaysPassingStatusIsWaitedOutToo() async throws {
        let daemon = BrowserStateDaemon()
        await daemon.set("/index.html", .init(status: 503, body: "<p id='result'>upstream connect error</p>"))
        let page = try await BrowserPage.artifact(client: HostedDeadProxyTests.cloudClient(daemon), .catalog("art1"), version: 1, entry: "index.html")
        let browser = BrowserViewController(url: page.url, artifact: .catalog("art1"), page: page)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: browser))
        defer { window.isHidden = true }
        try await until("a few tries") { checkNoError(window); return browser.retryState.failures >= 3 }
        await daemon.set("/index.html", .init(body: BrowserStateDaemon.page(title: "Report", text: "ready")))
        try await until("the page") { await text(browser.web) == "ready" }
    }

    /// The way to the server takes the load and says nothing.
    func testAHungLoadIsStartedOver() async throws {
        PageRetrier.pace = 30
        let daemon = BrowserStateDaemon()
        await daemon.set("/index.html", .init(body: BrowserStateDaemon.page(title: "Report", text: "late"), delay: .seconds(600)))
        let page = try await BrowserPage.artifact(client: HostedDeadProxyTests.cloudClient(daemon), .catalog("art1"), version: 1, entry: "index.html")
        let browser = BrowserViewController(url: page.url, artifact: .catalog("art1"), page: page)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: browser))
        defer { window.isHidden = true }
        try await until("a load given up on") { checkNoError(window); return browser.retryState.failures >= 1 }
        XCTAssertEqual(words(window), "Connecting…")
        await daemon.set("/index.html", .init(body: BrowserStateDaemon.page(title: "Report", text: "ready")))
        try await until("the page") { await text(browser.web) == "ready" }
    }

    func testEveryThirdFailureMakesTheWebViewAnew() async throws {
        let daemon = BrowserStateDaemon()
        await daemon.setDown(true)
        let page = try await BrowserPage.artifact(client: HostedDeadProxyTests.cloudClient(daemon), .catalog("art1"), version: 1, entry: "index.html")
        let port = try await page.proxy.revive()
        let browser = BrowserViewController(url: page.url, artifact: .catalog("art1"), page: page)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: browser))
        defer { window.isHidden = true }
        try await until("the first web view") { browser.web != nil }
        let first = browser.web
        try await until("more than three failures") { checkNoError(window); return browser.retryState.failures >= 4 }
        XCTAssertNotNil(browser.web)
        XCTAssertFalse(browser.web === first)
        let now = try await page.proxy.revive()
        XCTAssertNotEqual(now, port)
        await daemon.setDown(false)
        try await until("the page") { await text(browser.web) == "ready" }
    }

    /// A bundled page's 500 is Happy's; a live one's is the site's own page.
    func testA500IsWaitedOutUnlessItIsTheSitesOwn() async throws {
        let broken = BrowserStateDaemon.Page(status: 500, body: BrowserStateDaemon.page(title: "Broken", text: "its own error"))
        let daemon = BrowserStateDaemon()
        await daemon.set("/index.html", broken)
        let page = try await BrowserPage.artifact(client: HostedDeadProxyTests.cloudClient(daemon), .catalog("art1"), version: 1, entry: "index.html")
        let bundled = BrowserViewController(url: page.url, artifact: .catalog("art1"), page: page)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: bundled))
        defer { window.isHidden = true }
        try await until("a few tries") { checkNoError(window); return bundled.retryState.failures >= 2 }
        await daemon.set("/index.html", .init(body: BrowserStateDaemon.page(title: "Report", text: "ready")))
        try await until("the page") { await text(bundled.web) == "ready" }

        let site = WeakDaemon(.live, up: true)
        await site.pages.set("/", broken)
        let (second, _, screen) = try await open(site)
        defer { second.isHidden = true }
        try await until("the site's own page") { await text(browser(in: screen)?.web) == "its own error" }
        XCTAssertEqual(browser(in: screen)?.retryState.failures, 0)
    }

    func testALiveArtifactWaitsForItsServer() async throws {
        let daemon = WeakDaemon(.live)
        let (window, _, screen) = try await open(daemon)
        defer { window.isHidden = true }
        try await until("a few tries") { checkNoError(window); return await daemon.tries >= 4 }
        // The computer is back before the page's own server is.
        await daemon.pages.refuse("localhost:4100", 502)
        await daemon.set(up: true)
        try await until("the page's tries") { checkNoError(window); return (browser(in: screen)?.retryState.failures ?? 0) >= 3 }
        await daemon.pages.refuse("localhost:4100", nil)
        try await until("the page") { await text(browser(in: screen)?.web) == "ready" }
    }

    func testAnAppWaitsOnItsOwnBlackPage() async throws {
        let daemon = WeakDaemon(.app)
        let session = try await session(daemon)
        let host = UIViewController()
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: host)
        defer { window.isHidden = true }
        await daemon.pages.set("/index.html", .init(body: WeakDaemon.appHTML))
        let app = AppPageViewController(session: session, artifact: .catalog("art1"), version: 3, entry: "index.html", title: "Game")
        host.present(app, animated: false)
        try await until("the wait to be said") { words(window) != nil }
        checkNoError(window)
        XCTAssertEqual(find("connection-wait", in: app.view)?.backgroundColor, .black)
        XCTAssertFalse(try XCTUnwrap(find("artifact-app-close", in: app.view)).isHidden, "The way out stays")
        try await shots(window, "artifact-app-connecting")
        await daemon.set(up: true)
        try await until("the app") { await text(browser(in: app)?.web) == "ready" }
        XCTAssertNil(words(window))
        host.dismiss(animated: false)
    }

    func testADocumentAndAPictureWaitToo() async throws {
        let written = WeakDaemon(.markdown)
        let (first, _, _) = try await open(written, type: "markdown")
        defer { first.isHidden = true }
        try await until("a few tries") { checkNoError(first); return await written.tries >= 4 }
        await written.set(up: true)
        try await until("the document") { find("artifact-document", in: first) != nil }
        XCTAssertNil(words(first))

        // The version came; its picture is what the connection keeps away.
        let drawn = WeakDaemon(.picture, up: true)
        await drawn.set(filesDown: true)
        let (second, _, _) = try await open(drawn, type: "image")
        defer { second.isHidden = true }
        try await until("the wait to be said") { words(second) == "Connecting…" }
        checkNoError(second)
        await drawn.set(filesDown: false)
        try await until("the picture") {
            let tile = find("artifact-tile-0", in: second) as? ChatMediaView
            return tile?.accessibilityValue == Strings.mediaLoaded && words(second) == nil
        }
    }

    // MARK: Definite answers

    func testDefiniteAnswersAreSaidAndNotAskedAgain() async throws {
        for (status, words) in [(404, Strings.artifactDeleted), (403, Strings.artifactUnavailable), (401, Strings.artifactUnavailable)] {
            let daemon = WeakDaemon(up: true)
            await daemon.set(status: status)
            let (window, _, _) = try await open(daemon)
            defer { window.isHidden = true }
            try await until("the answer to \(status)") { (find("artifact-message", in: window) as? UILabel)?.text == words }
            let tries = await daemon.tries
            try await Task.sleep(for: .seconds(1))
            let after = await daemon.tries
            XCTAssertEqual(tries, after, "\(status) is asked again")
            XCTAssertNil(self.words(window))
        }
    }

    // MARK: Happy Cloud's token

    func testAnExpiredTokenIsRefreshedOnceTheAccountsServiceIsReached() async throws {
        let accounts = Accounts(.unreachable)
        let (window, _, screen) = try await open(WeakDaemon(up: true), accounts: accounts, expired: true)
        defer { window.isHidden = true }
        try await until("a few tries") { checkNoError(window); return accounts.asked >= 5 }
        accounts.set(.answers)
        try await until("the page") { await text(browser(in: screen)?.web) == "ready" }
    }

    func testARefusedSignInIsSaidAtOnce() async throws {
        let accounts = Accounts(.refuses)
        let (window, _, _) = try await open(WeakDaemon(up: true), accounts: accounts, expired: true)
        defer { window.isHidden = true }
        try await until("the answer") { (find("artifact-message", in: window) as? UILabel)?.text == Strings.artifactUnavailable }
        XCTAssertNil(words(window))
    }

    // MARK: Off screen, in the background, back

    func testItStopsOffScreenAndInTheBackgroundAndTriesAtOnceWhenBack() async throws {
        let daemon = WeakDaemon()
        let (window, navigation, _) = try await open(daemon)
        defer { window.isHidden = true }
        try await until("a few tries") { await daemon.tries >= 3 }

        navigation.pushViewController(UIViewController(), animated: false)
        try await Task.sleep(for: .milliseconds(200))
        var tries = await daemon.tries
        try await Task.sleep(for: .seconds(2))
        var after = await daemon.tries
        XCTAssertEqual(after, tries, "Tried under another screen")
        navigation.popViewController(animated: false)
        try await until("a try at once", timeout: .seconds(1)) { await daemon.tries > tries }

        let scene = try XCTUnwrap(window.windowScene)
        NotificationCenter.default.post(name: UIScene.didEnterBackgroundNotification, object: scene)
        try await Task.sleep(for: .milliseconds(200))
        tries = await daemon.tries
        try await Task.sleep(for: .seconds(2))
        after = await daemon.tries
        XCTAssertEqual(after, tries, "Tried in the background")
        await daemon.set(up: true)
        NotificationCenter.default.post(name: UIScene.willEnterForegroundNotification, object: scene)
        try await until("a try at once", timeout: .seconds(1)) { await daemon.tries > tries }
        checkNoError(window)
    }

    func testTheLinkComingBackTriesAtOnce() async throws {
        PageRetrier.pace = 1
        let daemon = BrowserStateDaemon()
        await daemon.setDown(true)
        let page = try await BrowserPage.artifact(client: HostedDeadProxyTests.cloudClient(daemon), .catalog("art1"), version: 1, entry: "index.html")
        let browser = BrowserViewController(url: page.url, artifact: .catalog("art1"), page: page)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: browser))
        defer { window.isHidden = true }
        browser.linkChanged(.connecting)
        // Into the 4 s wait.
        try await until("three failures") { browser.retryState.failures == 3 && browser.retryState.phase == .waiting }
        await daemon.setDown(false)
        browser.linkChanged(.online)
        try await until("the page, well before its wait was over", timeout: .seconds(2)) { await text(browser.web) == "ready" }
    }

    // MARK: The proxy's listener

    func testALostListenerIsBackForTheNextTry() async throws {
        let daemon = BrowserStateDaemon()
        await daemon.setDown(true)
        let page = try await BrowserPage.artifact(client: HostedDeadProxyTests.cloudClient(daemon), .catalog("art1"), version: 1, entry: "index.html")
        let port = try await page.proxy.revive()
        let browser = BrowserViewController(url: page.url, artifact: .catalog("art1"), page: page)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: browser))
        defer { window.isHidden = true }
        try await until("a failure") { browser.retryState.failures >= 1 }
        await page.proxy.dropped()
        await daemon.setDown(false)
        try await until("the page through a new listener") { checkNoError(window); return await text(browser.web) == "ready" }
        let now = try await page.proxy.revive()
        XCTAssertNotEqual(now, port, "It listens anew, never on a port another app may have")
    }

    /// The page stays, and what it asks for next goes through.
    func testAPageThatShowsIsNeitherBlankedNorReloaded() async throws {
        let daemon = BrowserStateDaemon()
        let page = try await BrowserPage.artifact(client: HostedDeadProxyTests.cloudClient(daemon), .catalog("art1"), version: 1, entry: "index.html")
        let browser = BrowserViewController(url: page.url, artifact: .catalog("art1"), page: page)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: browser))
        defer { window.isHidden = true }
        try await until("the page") { await text(browser.web) == "ready" && browser.web?.isLoading == false }
        let web = try XCTUnwrap(browser.web)
        _ = try await web.evaluateJavaScript("window.kept = 1; 0")

        await daemon.setDown(true)
        await page.proxy.dropped()
        browser.linkChanged(.online)
        browser.linkChanged(.waitingForNetwork)
        let scene = try XCTUnwrap(window.windowScene)
        NotificationCenter.default.post(name: UIScene.didEnterBackgroundNotification, object: scene)
        NotificationCenter.default.post(name: UIScene.willEnterForegroundNotification, object: scene)
        try await Task.sleep(for: .seconds(1))
        XCTAssertNil(words(window))
        checkNoError(window)

        await daemon.setDown(false)
        browser.linkChanged(.online)
        let fetched = try await web.callAsyncJavaScript("return (await fetch('/second')).status", arguments: [:], in: nil, contentWorld: .page) as? Int
        XCTAssertEqual(fetched, 200, "Its next request goes through the new listener")
        let kept = try await web.evaluateJavaScript("window.kept") as? Int
        XCTAssertEqual(kept, 1, "The same document")
        let loads = await daemon.gets("/index.html")
        XCTAssertLessThanOrEqual(loads, 1)

        // A link in it that can't load leaves it there too, and opens in time.
        await daemon.setDown(true)
        _ = try await web.evaluateJavaScript("document.querySelector('#next').click()")
        try await until("the link's tries") { browser.retryState.failures >= 4 }
        XCTAssertNil(words(window), "The page isn't covered")
        let still = await text(web)
        XCTAssertEqual(still, "ready")
        await daemon.setDown(false)
        try await until("the second page") { web.url?.path == "/second" && !web.isLoading }
    }

    /// The system may take the web process each time the app is away: the
    /// page comes back each time, never as one that keeps stopping.
    func testAPageTakenOnEverySleepComesBackEveryTime() async throws {
        let daemon = BrowserStateDaemon()
        let page = try await BrowserPage.artifact(client: HostedDeadProxyTests.cloudClient(daemon), .catalog("art1"), version: 1, entry: "index.html")
        let browser = BrowserViewController(url: page.url, artifact: .catalog("art1"), page: page)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: browser))
        defer { window.isHidden = true }
        try await until("the page") { await text(browser.web) == "ready" && browser.web?.isLoading == false }
        let web = try XCTUnwrap(browser.web), scene = try XCTUnwrap(window.windowScene)
        for sleep in 1...3 {
            _ = try await web.evaluateJavaScript("window.kept = 1; 0")
            NotificationCenter.default.post(name: UIScene.didEnterBackgroundNotification, object: scene)
            // Offline for a while when it wakes.
            await daemon.setDown(true)
            await page.proxy.dropped()
            try HostedDeadProxyTests.kill(web)
            NotificationCenter.default.post(name: UIScene.willEnterForegroundNotification, object: scene)
            try await until("the wait after sleep \(sleep)") { checkNoError(window); return browser.retryState.failures >= 3 }
            await daemon.setDown(false)
            try await until("the page after sleep \(sleep)") {
                checkNoError(window)
                return (try? await web.evaluateJavaScript("document.querySelector('#result')?.textContent === 'ready' && window.kept === undefined") as? Bool) == true
            }
            XCTAssertNil(browser.problem)
        }
    }

    /// Light and dark, settled.
    private func shots(_ window: UIWindow, _ name: String) async throws {
        for style in [UIUserInterfaceStyle.light, .dark] {
            window.overrideUserInterfaceStyle = style
            try await Task.sleep(for: .milliseconds(350))
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
            let label = "\(name)-\(style == .light ? "light" : "dark")"
            let attachment = XCTAttachment(image: image); attachment.name = label; attachment.lifetime = .keepAlways; add(attachment)
            if let directory = ProcessInfo.processInfo.environment["HAPPY_PREVIEW_DIR"] {
                try image.pngData()?.write(to: URL(fileURLWithPath: directory).appendingPathComponent("\(label).png"))
            }
        }
        window.overrideUserInterfaceStyle = .unspecified
    }
}
#endif
