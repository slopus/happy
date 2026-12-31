#if canImport(UIKit)
@testable import HappyCore
@testable import HappyUI
import Network
import UIKit
import WebKit
import XCTest

/// What the phone's sleep leaves behind an open artifact on a server
/// signed in to (Happy Cloud): iOS takes the page's loopback listener, and
/// often its web process. Runs against real WebKit and a real listener;
/// only the server is made up.
@MainActor
final class HostedDeadProxyTests: XCTestCase {
    /// A client as one of Happy Cloud's: its transport signs requests in.
    static func cloudClient(_ base: any AgentTransport) -> AgentClient {
        let authorization = ServerAuthorization(grant: OAuthGrant(clientId: "ios"), access: OAuthAccess(token: "fake", expiresAt: nil)) { _ in }
        let signed = SignedInTransport(base: base, authorization: authorization, cloud: true) { _ in throw URLError(.badServerResponse) }
        return AgentClient(transport: signed, token: "", signsIn: true, cluster: true)
    }

    /// Cancels the listener as the system does, through what the page
    /// holds, so this runs on any version of it.
    static func dropListener(of page: BrowserPage) throws {
        func child(_ name: String, of value: Any) -> Any? { Mirror(reflecting: value).children.first { $0.label == name }?.value }
        let proxy = try XCTUnwrap(child("proxy", of: page))
        let optional = try XCTUnwrap(child("listener", of: proxy))
        let listener = try XCTUnwrap(Mirror(reflecting: optional).children.first?.value as? NWListener)
        listener.cancel()
    }

    /// Ends its web process from outside, as the system does. WebKit's own
    /// `_killWebContentProcess` often never tells the page's delegate.
    static func kill(_ web: WKWebView) throws {
        let id = try XCTUnwrap(web.value(forKey: "_webProcessIdentifier") as? Int32)
        try XCTSkipUnless(id > 0, "No web process")
        XCTAssertEqual(Darwin.kill(id, SIGKILL), 0, String(cString: strerror(errno)))
    }

    private final class Recorder: NSObject, WKNavigationDelegate {
        var errors: [NSError] = []
        var finished = 0
        var stopped = 0
        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { finished += 1 }
        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { errors.append(error as NSError) }
        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) { errors.append(error as NSError) }
        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { stopped += 1 }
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

    private func page(_ daemon: BrowserStateDaemon) async throws -> BrowserPage {
        try await BrowserPage.artifact(client: Self.cloudClient(daemon), .catalog("art1"), version: 1, entry: "index.html")
    }

    private func text(_ web: WKWebView?) async -> String? {
        try? await web?.evaluateJavaScript("document.querySelector('#result')?.textContent") as? String
    }

    /// The error WebKit itself gives, which the app only ever reads.
    func testWebKitsErrorForAListenerThatIsGone() async throws {
        let page = try await page(BrowserStateDaemon())
        let web = WKWebView(frame: CGRect(x: 0, y: 0, width: 300, height: 300), configuration: page.configuration)
        let host = UIViewController()
        host.view.addSubview(web)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: host)
        defer { window.isHidden = true }
        let recorder = Recorder()
        web.navigationDelegate = recorder
        web.load(URLRequest(url: page.url))
        try await until("the page") { recorder.finished == 1 }
        try Self.dropListener(of: page)
        try await Task.sleep(for: .milliseconds(200))
        web.reload()
        try await until("the reload's failure") { recorder.errors.count == 1 }
        try Self.kill(web)
        try await until("the process to stop") { recorder.stopped == 1 }
        web.reload()
        try await until("the failure after the crash") { recorder.errors.count == 2 }
        web.load(URLRequest(url: page.url))
        try await until("a new load's failure") { recorder.errors.count == 3 }
        for error in recorder.errors {
            XCTAssertEqual(error.domain, NSURLErrorDomain)
            XCTAssertEqual(error.code, NSURLErrorCannotConnectToHost)
            // The phone's own proxy is gone, though it reads as the server's silence.
            XCTAssertEqual(BrowserProblem.navigation(error, refusal: nil, link: .online), .serverNotResponding)
        }
    }

    private func sleep(killing: Bool) async throws {
        let page = try await page(BrowserStateDaemon())
        let browser = BrowserViewController(url: page.url, artifact: .catalog("art1"), page: page)
        let window = hostedKeyWindow(in: try await hostedActiveScene(), root: UINavigationController(rootViewController: browser))
        defer { window.isHidden = true }
        try await until("the page") { await text(browser.web) == "ready" && browser.web?.isLoading == false }
        let web = try XCTUnwrap(browser.web)
        _ = try await web.evaluateJavaScript("window.kept = 1; 0")

        try Self.dropListener(of: page)
        try await Task.sleep(for: .milliseconds(200))
        if killing { try Self.kill(web) } else { web.reload() }

        // An error page would be tapped away, as people did, before it fails here.
        var taps = 0
        let deadline = ContinuousClock.now + .seconds(15)
        while ContinuousClock.now < deadline {
            if browser.problem != nil {
                guard taps < 5 else { break }
                taps += 1
                browser.failureView.retried?()
                try await Task.sleep(for: .milliseconds(1500))
                continue
            }
            if await text(browser.web) == "ready", (try? await browser.web?.evaluateJavaScript("window.kept === undefined") as? Bool) == true { break }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTAssertNil(browser.problem, "The error page, after \(taps) taps on Try Again")
        XCTAssertEqual(taps, 0, "Nothing needs a tap")
        let words = await text(browser.web)
        XCTAssertEqual(words, "ready")
    }

    func testAPageWhoseListenerAndProcessWentWhileAsleepComesBack() async throws { try await sleep(killing: true) }
    func testAReloadAfterTheListenerWentComesBack() async throws { try await sleep(killing: false) }
}
#endif
