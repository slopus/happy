#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyCrypto
@testable import HappyUI
import HappyWire
import Network
import UIKit
import WebKit
import XCTest

/// A server of widgets' pages: their files, the base styles, and a page API
/// that keeps what `happy.kv` writes, down to the bytes of its connections.
private final class PageServer: AgentTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var held: [String: Data] = [:]
    private var asked: [String] = []
    private var values: [String: JSONValue] = [:]
    private var credentials: Set<String> = []
    private var stylesDown = false

    static func hash(_ data: Data) -> String { Hashing.sha256(data).map { String(format: "%02x", $0) }.joined() }

    func put(_ text: String) -> String {
        let data = Data(text.utf8), hash = Self.hash(data)
        lock.withLock { held[hash] = data }
        return hash
    }
    func failStyles(_ down: Bool) { lock.withLock { stylesDown = down } }
    func requests(_ part: String) -> Int { lock.withLock { asked.filter { $0.contains(part) }.count } }
    var paths: [String] { lock.withLock { asked } }
    var tokens: Set<String> { lock.withLock { credentials } }
    func value(_ key: String) -> JSONValue? { lock.withLock { values[key] } }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        lock.withLock {
            asked.append(path)
            if stylesDown, path.contains("/page-styles/") { return HTTP1Response(status: 503) }
            let hash = path.components(separatedBy: path.contains("digest=") ? "digest=" : "/").last ?? ""
            return held[hash].map { HTTP1Response(status: 200, body: $0) } ?? HTTP1Response(status: 404)
        }
    }

    func close() async {}
    func browserConnection() async throws -> any BrowserStream { Connection(self) }

    /// The page API's answer; nil keeps the events open.
    fileprivate func answer(_ head: BrowserHTTPHead, _ body: Data) -> (type: String, body: Data)? {
        let parts = head.line.split(separator: " ").map(String.init), target = parts[1]
        return lock.withLock {
            asked.append("\(parts[0]) \(target)")
            credentials.insert(head.value("authorization") ?? "")
            if target.hasSuffix("/client.js") { return ("text/javascript", Self.client) }
            if target.contains("/kv/events") { return nil }
            if target.contains("/kv/entry") {
                let key = target.components(separatedBy: "key=").last ?? ""
                if parts[0] == "PUT" { values[key] = (try? JSONValue.decode(body))?["value"] }
                let entry: JSONValue = values[key].map { .object(["key": .string(key), "value": $0, "version": .string("1"), "deleted": .bool(false)]) } ?? .null
                return ("application/json", (try? JSONEncoder().encode(JSONValue.object(["entry": entry, "cursor": .string("1")]))) ?? Data())
            }
            return ("application/json", Data("{}".utf8))
        }
    }

    /// The server's own `client.js` where its path is given, else as much of `happy.kv` as this needs.
    private static let client: Data = ProcessInfo.processInfo.environment["HAPPY_PAGE_CLIENT"].flatMap { try? Data(contentsOf: URL(fileURLWithPath: $0)) } ?? Data("""
    const entry = (key) => '/api/v1/kv/entry?key=' + encodeURIComponent(key);
    window.happy = { kv: {
      get: async (key) => (await (await fetch(entry(key))).json()).entry?.value,
      set: async (key, value) => { await fetch(entry(key), { method: 'PUT', body: JSON.stringify({ value }) }); },
    } };
    """.utf8)

    private final class Connection: BrowserStream, @unchecked Sendable {
        private let server: PageServer
        private let lock = NSLock()
        private var sent = Data()
        private var answer = Data()
        private var isEvents = false
        private var closed = false
        init(_ server: PageServer) { self.server = server }

        func write(_ data: Data) async throws {
            lock.withLock {
                sent.append(data)
                guard let (head, body) = try? BrowserHTTPHead.parse(sent), body.count >= Int(head.value("content-length") ?? "0") ?? 0 else { return }
                sent = Data()
                if let made = server.answer(head, body) {
                    answer.append(Data("HTTP/1.1 200 OK\r\nContent-Type: \(made.type)\r\nContent-Length: \(made.body.count)\r\n\r\n".utf8) + made.body)
                } else {
                    isEvents = true
                    answer.append(Data("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\n\r\nevent: ready\ndata: {\"cursor\":\"1\"}\n\n".utf8))
                }
            }
        }

        func read(maximumBytes: Int) async throws -> Data {
            while true {
                try Task.checkCancellation()
                let (data, done) = lock.withLock { () -> (Data, Bool) in
                    let piece = answer.prefix(maximumBytes)
                    answer.removeFirst(piece.count)
                    return (Data(piece), closed)
                }
                if !data.isEmpty || done { return data }
                try await Task.sleep(for: .milliseconds(5))
            }
        }

        func close() async { lock.withLock { closed = true } }
    }
}

/// A widget's web pages (RENDER.md, Web pages) in a real web view.
@MainActor
final class HostedWidgetPagesTests: XCTestCase {
    private final class Screen: UIViewController, WidgetActing {
        let pages: WidgetPages
        let scroll = UIScrollView()
        var widgetSession: Session? { nil }
        var widgetScripts: WidgetScripts? { nil }
        var widgetPages: WidgetPages? { pages }

        init(_ pages: WidgetPages) {
            self.pages = pages
            super.init(nibName: nil, bundle: nil)
        }
        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override func viewDidLoad() {
            super.viewDidLoad()
            scroll.frame = view.bounds
            scroll.contentSize = CGSize(width: 300, height: 4000)
            scroll.contentInsetAdjustmentBehavior = .never
            view.addSubview(scroll)
        }
    }

    private let server = PageServer()
    private var folder: URL!
    private var rereads = 0
    private var screen: Screen!
    private var window: UIWindow!

    /// The server's own styles, from the widget core's copy in this checkout, and a mark a page can read back.
    private static func styles(_ mark: String) throws -> String {
        try String(contentsOf: URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("happy-widget-core/crates/hc-genui/widget/page.css"), encoding: .utf8) + "\n:root{--mark:\(mark)}"
    }

    override func setUp() async throws {
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("pages-\(UUID())")
        try await open()
    }

    override func tearDown() async throws {
        window.isHidden = true
        window.rootViewController = nil
        try? FileManager.default.removeItem(at: folder)
    }

    /// The app, as it starts with what `folder` keeps.
    private func open() async throws {
        window?.isHidden = true
        let client = AgentClient(transport: server, token: "the-persons-token", cluster: true), offline = OfflineFile(directory: folder)
        screen = Screen(WidgetPages(
            client: client,
            files: WidgetBytes(offline: offline) { try await client.widgetMedia($0, index: $1, digest: $2) },
            styles: WidgetPageStyles(WidgetTexts(offline: offline, in: .pageStyles, download: { try await client.widgetPageStyles($0) }, reread: { @MainActor [weak self] in self?.rereads += 1 }),
                                     wait: { _ in .milliseconds(20) })
        ))
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: screen)
        window.layoutIfNeeded()
    }

    /// What the server writes into a page's start when it stores it: with
    /// `policy: false` only the app's own means hold the page.
    private static let start = #"<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">"#
    private static let policy = #"<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' data: blob:; style-src 'self' 'unsafe-inline' data: blob:; img-src 'self' data: blob:; font-src data: blob:; media-src data: blob:; connect-src 'self' data: blob:; worker-src blob:; form-action 'none'; base-uri 'self'">"#

    private func widget(_ page: String, style: String?, version: String = "1", height: String = "medium", titled: Bool = false, policy: Bool = true) throws -> Widget {
        let html = #"{"type":"html","props":{"file":"media/0","title":"World clock","height":"\#(height)"}}"#
        let card = titled
            ? #""card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["title","page"]},"title":{"type":"text","props":{"role":"title","spans":[{"text":"Clock"}]}}"#
            : #""card":{"type":"box","props":{"role":"card","gap":"blocks","flush":true},"children":["page"]}"#
        var served: [String: JSONValue] = [
            "id": .string("clock"), "name": .string("Clock"), "version": .string(version),
            "render": try JSONValue.decode(Data(#"{"genuiRender":1,"root":"card","elements":{\#(card),"page":\#(html)}}"#.utf8)),
            "pages": .array([.object(["file": .string("media/0"), "digest": .string(server.put(Self.start + (policy ? Self.policy : "") + page)), "mimeType": .string("text/html"), "size": .number(1)])]),
        ]
        if let style { served["pageStyle"] = .string(style) }
        return try XCTUnwrap(Widget.read(.object(served)))
    }

    private func block(at y: CGFloat = 80) -> GenUIBlockView {
        let block = GenUIBlockView()
        block.frame.origin = CGPoint(x: 20, y: y)
        screen.scroll.addSubview(block)
        return block
    }

    @discardableResult
    private func show(_ widget: Widget, in block: GenUIBlockView, width: CGFloat = 300, row: String? = nil, turn: Int = 0) -> CGFloat {
        let embed = WidgetEmbed(widget: widget, width: width, traits: GenUITraits(text: nil, displayScale: 3), served: GenUIServed(plugins: false), row: row, turn: turn)
        block.frame.size = CGSize(width: width, height: embed.height)
        block.apply(embed)
        return embed.height
    }

    private func until(_ what: String, seconds: Double = 15, _ met: () async -> Bool) async throws {
        let end = ContinuousClock.now + .seconds(seconds)
        while !(await met()) {
            guard ContinuousClock.now < end else { return XCTFail("never: \(what)") }
            try await Task.sleep(for: .milliseconds(20))
        }
    }

    private func drawn(_ block: GenUIBlockView) async throws -> (view: WidgetPageView, web: WKWebView) {
        try await until("the page is drawn") { block.pages["page"]?.isShown == true }
        let view = try XCTUnwrap(block.pages["page"])
        return (view, try XCTUnwrap(view.web))
    }

    private func run(_ script: String, in web: WKWebView) async throws -> String {
        try await web.callAsyncJavaScript("return String(await (async () => { \(script) })())", contentWorld: .page) as? String ?? ""
    }

    // MARK: Size

    func testItsBoxIsItsStepWhateverThePageDoes() async throws {
        let style = server.put(try Self.styles("one"))
        for (step, height) in [("short", 120), ("medium", 200), ("tall", 360)] as [(String, CGFloat)] {
            for width in [240, 343] as [CGFloat] {
                XCTAssertEqual(GenUIPlanner(document: try widget("x", style: style, height: step).document, traits: GenUITraits(text: nil, displayScale: 3), framed: true).height(width: width), height)
            }
        }
        let alone = block()
        XCTAssertEqual(show(try widget("<div style='height:3000px'>a</div><script>document.body.style.height='9000px'</script>", style: style), in: alone), 200)
        let (view, web) = try await drawn(alone)
        XCTAssertEqual(view.convert(view.bounds, to: alone), CGRect(x: 0, y: 0, width: 300, height: 200), "edge to edge")
        let inner = try await run("return innerWidth + 'x' + innerHeight + ' ' + getComputedStyle(document.body).margin + ' ' + getComputedStyle(document.documentElement).overflow", in: web)
        XCTAssertEqual(inner, "300x200 0px hidden")

        let beside = block(at: 400)
        let height = show(try widget("x", style: style, titled: true), in: beside)
        let (inset, _) = try await drawn(beside)
        XCTAssertGreaterThan(height, 200 + 2 * 16)
        let frame = inset.convert(inset.bounds, to: beside)
        XCTAssertEqual([frame.minX, frame.width, frame.height], [16, 268, 200])
    }

    // MARK: The page API and nothing else

    func testThePageAPIReachesItsWidgetsStoreWithTheTokenThePageNeverSees() async throws {
        let block = block()
        show(try widget("<script src='/api/v1/client.js'></script>", style: server.put(try Self.styles("one"))), in: block)
        let (_, web) = try await drawn(block)
        let got = try await run("await happy.kv.set('city', 'Oslo'); return await happy.kv.get('city')", in: web)
        XCTAssertEqual(got, "Oslo")
        XCTAssertEqual(server.value("city"), .string("Oslo"))
        XCTAssertTrue(server.paths.filter { $0.contains("/api/") }.allSatisfy { $0.contains(" /v0/widgets/clock/api/v1/") }, "\(server.paths)")
        XCTAssertEqual(server.tokens, ["Bearer the-persons-token"])
        let seen = try await run("return document.documentElement.outerHTML + document.cookie + location.href", in: web)
        XCTAssertFalse(seen.contains("the-persons-token"))
        for path in ["/v0/widgets", "/api/v2/x", "/api/v1/../../secrets", "/other"] {
            let status = try await run("try { return (await fetch('\(path)')).status } catch { return 'failed' }", in: web)
            XCTAssertNotEqual(status, "200", path)
        }
        XCTAssertFalse(server.paths.contains { $0.contains("secrets") || $0.contains("/api/v2") || $0.contains("other") })
    }

    func testItReachesNoOtherNetworkGoesNowhereAndAsksNothing() async throws {
        // A server on this phone that would hear anything let through.
        let heard = Heard()
        let listener = try NWListener(using: .tcp, on: .any)
        listener.newConnectionHandler = { connection in heard.add(); connection.cancel() }
        listener.start(queue: .main)
        defer { listener.cancel() }
        try await until("it listens") { (listener.port?.rawValue ?? 0) > 0 }
        let there = "127.0.0.1:\(listener.port!.rawValue)"

        let block = block()
        var opened: [GenUIAction] = []
        // No policy of its own: what holds it is the app's.
        show(try widget("<a id=a href='https://example.com/x' style='position:absolute;inset:0'>x</a>", style: server.put(try Self.styles("one")), policy: false), in: block)
        block.interaction.onAction = { _, action in opened.append(action) }
        let (_, web) = try await drawn(block)
        let own = web.url

        let result = try await run("""
        const tries = {
          fetch: () => fetch('http://\(there)/a'), post: () => fetch('http://\(there)/b', { method: 'POST', mode: 'no-cors' }),
          outside: () => fetch('https://example.com/'),
          image: () => new Promise((ok, no) => { const i = new Image(); i.onload = ok; i.onerror = no; i.src = 'http://\(there)/c.png'; }),
          socket: () => new Promise((ok, no) => { const s = new WebSocket('ws://\(there)/d'); s.onopen = ok; s.onerror = no; }),
          frame: () => new Promise((ok, no) => { const f = document.createElement('iframe'); f.src = 'http://\(there)/e'; document.body.append(f); setTimeout(() => { try { f.contentWindow.location.href === 'about:blank' ? no() : ok(); } catch { ok(); } }, 500); }),
          worker: () => new Promise((ok, no) => { const w = new Worker('http://\(there)/f.js'); w.onerror = no; w.onmessage = ok; }),
          script: () => new Promise((ok, no) => { const s = document.createElement('script'); s.onload = ok; s.onerror = no; s.src = 'http://\(there)/g.js'; document.body.append(s); }),
        };
        const got = [];
        for (const [name, go] of Object.entries(tries)) { try { await go(); if (name !== 'frame') got.push(name); } catch {} }
        navigator.sendBeacon('http://\(there)/h');
        if (window.RTCPeerConnection) got.push('rtc');
        if (window.open('http://\(there)/i')) got.push('window');
        if (confirm('?')) got.push('confirm');
        alert('!');
        if (prompt('?') !== null) got.push('prompt');
        const form = document.createElement('form'); form.action = 'http://\(there)/j'; document.body.append(form); form.submit();
        document.getElementById('a').click();
        location.href = 'http://\(there)/k';
        return got.join();
        """, in: web)
        XCTAssertEqual(result, "")
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(heard.count, 0)
        XCTAssertEqual(web.url, own)
        XCTAssertEqual(opened, [], "a script's click is no tap")

        // The proxy alone holds too, whatever the page's policy says.
        let page = try await BrowserPage.widget(client: screen.pages.client, id: "clock", document: Data())
        let settings = try XCTUnwrap(page.configuration.websiteDataStore.proxyConfigurations.first)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.proxyConfigurations = [settings]
        do {
            _ = try await URLSession(configuration: configuration).data(from: URL(string: "https://example.com/")!)
            XCTFail("let through")
        } catch {}
        XCTAssertNotNil(page.refusals.last(for: URL(string: "https://example.com/")!), "refused by the proxy, not by a missing network")

        guard HostedFinger.available else { return }
        try await HostedFinger.tap(at: block.convert(CGPoint(x: 150, y: 100), to: window), in: window)
        try await until("a finger's tap opens the link") { opened == [.open("https://example.com/x")] }
        _ = try await run("document.getElementById('a').target = '_blank'; document.getElementById('a').href = 'https://example.com/y'", in: web)
        try await HostedFinger.tap(at: block.convert(CGPoint(x: 150, y: 100), to: window), in: window)
        try await until("one for a window of its own too") { opened.last == .open("https://example.com/y") }
        XCTAssertEqual(web.url, own)
    }

    // MARK: Ways out that no policy or proxy covers

    /// What hears a page that gets out: connections and datagrams on this
    /// phone's loopback, and names looked up (a `.local` one is asked aloud).
    private final class Ears: @unchecked Sendable {
        let tcp = Heard(), udp = Heard()
        private let connections: NWListener, datagrams: NWListener
        private let names: Int32
        private let lock = NSLock()
        private var spoken = ""

        init() throws {
            connections = try NWListener(using: .tcp, on: .any)
            datagrams = try NWListener(using: .udp, on: .any)
            connections.newConnectionHandler = { [tcp] in tcp.add(); $0.cancel() }
            datagrams.newConnectionHandler = { [udp] in udp.add(); $0.cancel() }
            connections.start(queue: .main)
            datagrams.start(queue: .main)
            names = socket(AF_INET, SOCK_DGRAM, 0)
            var yes: Int32 = 1
            setsockopt(names, SOL_SOCKET, SO_REUSEADDR, &yes, 4)
            setsockopt(names, SOL_SOCKET, SO_REUSEPORT, &yes, 4)
            var address = sockaddr_in()
            address.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
            address.sin_family = sa_family_t(AF_INET)
            address.sin_port = in_port_t(5353).bigEndian
            let bound = withUnsafePointer(to: &address) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(names, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) } }
            var group = ip_mreq(imr_multiaddr: in_addr(s_addr: inet_addr("224.0.0.251")), imr_interface: in_addr(s_addr: 0))
            let joined = setsockopt(names, IPPROTO_IP, IP_ADD_MEMBERSHIP, &group, socklen_t(MemoryLayout<ip_mreq>.size))
            _ = (bound, joined)
            _ = fcntl(names, F_SETFL, O_NONBLOCK)
        }

        var isListening: Bool { (connections.port?.rawValue ?? 0) > 0 && (datagrams.port?.rawValue ?? 0) > 0 }
        var tcpPlace: String { "127.0.0.1:\(connections.port!.rawValue)" }
        var udpPlace: String { "127.0.0.1:\(datagrams.port!.rawValue)" }

        /// Whether anything asked for `name`.local since this began.
        func heard(_ name: String) -> Bool {
            var buffer = [UInt8](repeating: 0, count: 9000)
            while true {
                let count = recv(names, &buffer, buffer.count, 0)
                guard count > 0 else { break }
                spoken += String(decoding: buffer[..<count].map { (33...126).contains($0) ? $0 : 32 }, as: UTF8.self).lowercased()
            }
            return spoken.contains(name)
        }
        func close() { connections.cancel(); datagrams.cancel(); Darwin.close(names) }
    }

    func testNoFrameLinkOrPeerConnectionCarriesAnythingOut() async throws {
        // In a plain web view each of these but a few is heard; the last ones leave or replace the page.
        let ways: [(String, String)] = [
            ("rtc", "rtc(window)"),
            ("rtc-blank", "const f = document.createElement('iframe'); document.body.append(f); rtc(f.contentWindow)"),
            ("rtc-blank-late", "const f = document.createElement('iframe'); document.body.append(f); await wait(400); rtc(f.contentWindow)"),
            ("rtc-srcdoc", "const f = document.createElement('iframe'); f.srcdoc = '<p>x'; document.body.append(f); await wait(400); rtc(f.contentWindow)"),
            ("rtc-inner", "document.body.insertAdjacentHTML('beforeend', '<iframe></iframe>'); rtc(document.querySelector('iframe').contentWindow)"),
            ("rtc-frames", "document.body.insertAdjacentHTML('beforeend', '<iframe></iframe>'); rtc(window[0])"),
            ("rtc-blob", "const f = document.createElement('iframe'); f.src = URL.createObjectURL(new Blob(['<script>(' + rtc + ')(window)<\\/script>'], {type: 'text/html'})); document.body.append(f); await wait(400)"),
            ("rtc-js", "const f = document.createElement('iframe'); f.src = 'javascript:(' + rtc + ')(window)'; document.body.append(f); await wait(400)"),
            ("rtc-object", "const f = document.createElement('object'); f.data = 'about:blank'; document.body.append(f); await wait(400); rtc(f.contentWindow)"),
            ("rtc-shadow", "const h = document.createElement('div'); document.body.append(h); const r = h.attachShadow({mode: 'open'}); r.innerHTML = '<iframe></iframe>'; rtc(r.firstChild.contentWindow)"),
            ("rtc-parser", "const d = new DOMParser().parseFromString('<iframe></iframe>', 'text/html'); const f = document.adoptNode(d.body.firstChild); document.body.append(f); rtc(f.contentWindow)"),
            ("rtc-refused", "const f = document.createElement('iframe'); f.src = 'http://@tcp/'; document.body.append(f); rtc(f.contentWindow)"),
            ("rtc-srcdoc-now", "const f = document.createElement('iframe'); f.srcdoc = '<p>'; document.body.append(f); rtc(f.contentWindow)"),
            ("rtc-srcdoc-own", "const f = document.createElement('iframe'); f.srcdoc = '<script>(' + rtc + ')(window)<\\/script>'; document.body.append(f); await wait(400)"),
            ("rtc-named", "const f = document.createElement('iframe'); f.name = 'n'; f.srcdoc = 'x'; document.body.append(f); await wait(300); rtc(window.open('', 'n') || window.n)"),
            ("rtc-js-inner", "window.rtc = rtc; document.body.insertAdjacentHTML('beforeend', '<iframe src=\"javascript:parent.rtc(window)\"></iframe>'); await wait(400)"),
            ("rtc-js-late", "const f = document.createElement('iframe'); document.body.append(f); await wait(100); f.src = 'javascript:(' + rtc + ')(window)'; await wait(400)"),
            ("rtc-js-link", "const f = document.createElement('iframe'); f.name = 'm'; f.srcdoc = 'x'; document.body.append(f); const a = document.createElement('a'); a.target = 'm'; a.href = 'javascript:(' + rtc + ')(window)'; document.body.append(a); a.click(); await wait(400)"),
            ("rtc-embed", "const f = document.createElement('embed'); f.src = 'javascript:(' + rtc + ')(window)'; document.body.append(f); await wait(400)"),
            ("rtc-svg", "const f = document.createElement('object'); f.type = 'image/svg+xml'; f.data = 'data:image/svg+xml,<svg xmlns=\"http://www.w3.org/2000/svg\"/>'; document.body.append(f); await wait(400); rtc(f.contentWindow || f.contentDocument.defaultView)"),
            ("rtc-frameset", "const h = document.createElement('html'); h.innerHTML = '<frameset><frame></frameset>'; const f = h.querySelector('frame') || document.createElement('frame'); f.src = 'http://@tcp/'; document.body.append(f); rtc(f.contentWindow || window[0])"),
            ("rtc-worker", "const w = new Worker(URL.createObjectURL(new Blob(['postMessage(typeof RTCPeerConnection)']))); const t = await new Promise((ok, no) => { w.onmessage = e => ok(e.data); w.onerror = no; }); if (t !== 'undefined') throw 'worker has ' + t"),
            ("rtc-written", "document.open(); document.write('<p>x'); document.close(); rtc(window)"),
            ("location", "location.href = 'http://@tcp/?secret'"),
            ("location-frame", "const f = document.createElement('iframe'); document.body.append(f); f.contentWindow.location = 'http://@tcp/?secret'"),
            ("location-top", "const f = document.createElement('iframe'); document.body.append(f); f.contentWindow.eval(\"top.location = 'http://@tcp/?secret'\")"),
            ("refresh", "const m = document.createElement('meta'); m.httpEquiv = 'refresh'; m.content = '0;url=http://@tcp/?secret'; document.head.append(m)"),
            ("preconnect", "const l = document.createElement('link'); l.rel = 'preconnect'; l.href = 'http://@tcp'; document.head.append(l)"),
            ("prefetch", "const l = document.createElement('link'); l.rel = 'prefetch'; l.href = 'http://@tcp/x'; document.head.append(l)"),
            ("dns", "const l = document.createElement('link'); l.rel = 'dns-prefetch'; l.href = 'http://@name.local'; document.head.append(l)"),
            ("dns-inner", "document.body.insertAdjacentHTML('beforeend', '<link rel=dns-prefetch href=//@name.local>')"),
            ("dns-preconnect", "const l = document.createElement('link'); l.rel = 'preconnect'; l.href = 'http://@name.local'; document.head.append(l)"),
            ("transport", "new WebTransport('https://@udp/')"),
        ]
        let tools = """
        function rtc(w) { const c = new w.RTCPeerConnection({ iceServers: [{ urls: 'stun:@udp' }, { urls: 'turn:@tcp?transport=tcp', username: 'u', credential: 'c' }] }); c.createDataChannel('x'); c.createOffer().then(o => c.setLocalDescription(o)); (w.kept = w.kept || []).push(c); }
        const wait = ms => new Promise(ok => setTimeout(ok, ms));
        """
        let host = "h\(UInt32.random(in: 0...(.max)))"
        func script(_ some: [(String, String)], _ ears: Ears) -> String {
            (tools + "const said = [];\n" + some.map { "try { await (async () => { \($0.1) })(); said.push('\($0.0): ran') } catch (e) { said.push('\($0.0): ' + e) }" }.joined(separator: "\n") + "\nreturn said.join('\\n')")
                .replacingOccurrences(of: "@tcp", with: ears.tcpPlace).replacingOccurrences(of: "@udp", with: ears.udpPlace).replacingOccurrences(of: "@name", with: host)
        }

        let ears = try Ears()
        defer { ears.close() }
        try await until("they listen") { ears.isListening }
        let block = block()
        show(try widget("<p>x", style: server.put(try Self.styles("one")), policy: false), in: block)
        let (_, web) = try await drawn(block)
        let said = try await run(script(ways, ears), in: web)
        XCTAssertEqual(said.split(separator: "\n").count, ways.count, said)
        try await Task.sleep(for: .seconds(3))
        XCTAssertEqual(ears.tcp.count, 0, said)
        XCTAssertEqual(ears.udp.count, 0, said)
        XCTAssertFalse(ears.heard(host), "a name was looked up")
        block.removeFromSuperview()

        // The same ears hear a plain web view do three of them.
        let plain = WKWebView(frame: CGRect(x: 20, y: 80, width: 300, height: 200))
        screen.scroll.addSubview(plain)
        plain.loadHTMLString("<!doctype html><title>plain</title><p>x", baseURL: URL(string: "http://localhost/"))
        try await until("loaded") { plain.title == "plain" }
        _ = try await run(script(ways.filter { ["rtc-srcdoc", "preconnect", "dns"].contains($0.0) }, ears), in: plain)
        try await until("they hear") { ears.tcp.count > 0 && ears.udp.count > 0 && ears.heard(host) }
    }

    // MARK: Files and styles

    func testAPageAndItsStylesAreAskedForOnceAndTheyStayThroughVersions() async throws {
        let first = server.put(try Self.styles("one")), page = "<script>window.born = Math.random()</script>"
        let one = block(), two = block(at: 400)
        show(try widget(page, style: first), in: one)
        show(try widget(page, style: first), in: two, row: "two")
        let (view, web) = try await drawn(one)
        _ = try await drawn(two)
        XCTAssertEqual(server.requests("media/0"), 1, "\(server.paths)")
        XCTAssertEqual(server.requests("page-styles"), 1)
        XCTAssertTrue(server.paths.contains { $0.hasPrefix("/v0/widgets/clock/media/0?digest=") })
        let mark = "return getComputedStyle(document.documentElement).getPropertyValue('--mark')"
        let shown = try await run(mark, in: web)
        XCTAssertEqual(shown, "one")
        let born = try await run("return born", in: web)

        // Another version, and a deploy's new styles: the page drawn stays as it is.
        let next = server.put(try Self.styles("two"))
        show(try widget(page, style: next, version: "2"), in: one)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertTrue(one.pages["page"] === view)
        let kept = try await run("return born", in: web)
        XCTAssertEqual(kept, born)
        XCTAssertNotNil(web.window)

        // The next page drawn has them.
        let three = block(at: 640)
        show(try widget(page, style: next, version: "2"), in: three, row: "three")
        let (_, later) = try await drawn(three)
        let changed = try await run(mark, in: later)
        XCTAssertEqual(changed, "two")

        // The next launch asks for nothing.
        let asked = server.paths.count
        try await open()
        let again = block()
        show(try widget(page, style: next, version: "2"), in: again)
        _ = try await drawn(again)
        XCTAssertEqual(server.paths.count, asked)
    }

    func testWithoutTheStylesItsTitleStandsInOrTheNewestHeldAreUsed() async throws {
        server.failStyles(true)
        let old = server.put(try Self.styles("old"))
        let waiting = block()
        show(try widget("x", style: old), in: waiting)
        try await until("tried more than once") { server.requests("page-styles") > 1 }
        XCTAssertEqual(waiting.pages["page"]?.isShown, false)
        XCTAssertEqual(waiting.pages["page"]?.subviews.compactMap { ($0 as? UILabel)?.text }, ["World clock"])
        server.failStyles(false)
        _ = try await drawn(waiting)

        server.failStyles(true)
        let behind = block(at: 400)
        show(try widget("y", style: server.put(try Self.styles("new"))), in: behind)
        let (_, web) = try await drawn(behind)
        let mark = try await run("return getComputedStyle(document.documentElement).getPropertyValue('--mark')", in: web)
        XCTAssertEqual(mark, "old")

        // One the server no longer has: its widgets are read again.
        server.failStyles(false)
        let gone = block(at: 640)
        show(try widget("z", style: PageServer.hash(Data("nowhere".utf8))), in: gone)
        _ = try await drawn(gone)
        XCTAssertGreaterThan(rereads, 0)
    }

    func testAPageFromAServerWithNoStylesIsDrawnWithNone() async throws {
        let block = block()
        show(try widget("<p>x</p>", style: nil), in: block)
        let (_, web) = try await drawn(block)
        let margin = try await run("return getComputedStyle(document.body).margin", in: web)
        XCTAssertEqual(margin, "8px", "the browser's own")
    }

    // MARK: Theme and sight

    func testItFollowsTheThemeOnAClearGround() async throws {
        let block = block()
        show(try widget("x", style: server.put(try Self.styles("one"))), in: block)
        let (_, web) = try await drawn(block)
        XCTAssertFalse(web.isOpaque)
        for (style, name) in [(UIUserInterfaceStyle.dark, "true"), (.light, "false")] {
            window.overrideUserInterfaceStyle = style
            try await until("the page is \(name == "true" ? "dark" : "light")") { (try? await run("return matchMedia('(prefers-color-scheme: dark)').matches", in: web)) == name }
        }
        let clear = try await run("return getComputedStyle(document.body).backgroundColor", in: web)
        XCTAssertEqual(clear, "rgba(0, 0, 0, 0)")
    }

    // MARK: Its life

    /// A page with an ID of its own, a count that goes on, a field and something to scroll.
    private static let lively = """
    <body style="background:#0a7f3f"><input id=i><div id=s style="height:60px;overflow:auto"><div style="height:900px">x</div></div>
    <script>window.born = Math.random(); window.ticks = 0; window.frames_ = 0; setInterval(() => ticks++, 100);
    (function f() { frames_++; requestAnimationFrame(f) })()</script>
    """

    private func lively(_ web: WKWebView) async throws -> (born: String, ticks: Int, frames: Int, field: String, scroll: String) {
        let read = try await run("return [born, ticks, frames_, i.value, s.scrollTop].join('|')", in: web).split(separator: "|", omittingEmptySubsequences: false).map(String.init)
        return (read[0], Int(read[1]) ?? 0, Int(read[2]) ?? 0, read[3], read[4])
    }

    /// The middle of `view` as the screen shows it now, nothing waited for.
    private func ground(_ view: UIView) -> [Int] {
        let area = view.convert(CGRect(x: view.bounds.midX, y: view.bounds.maxY - 12, width: 1, height: 1), to: window)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let image = UIGraphicsImageRenderer(size: CGSize(width: 1, height: 1), format: format).image { context in
            context.cgContext.translateBy(x: -area.minX, y: -area.minY)
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: false)
        }
        var pixel = [UInt8](repeating: 0, count: 4)
        CGContext(data: &pixel, width: 1, height: 1, bitsPerComponent: 8, bytesPerRow: 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
            .draw(image.cgImage!, in: CGRect(x: 0, y: 0, width: 1, height: 1))
        return pixel.prefix(3).map(Int.init)
    }

    func testItRunsOnScrolledAwayAndWithItsCardGone() async throws {
        let style = server.put(try Self.styles("one")), widget = try widget(Self.lively, style: style)
        var block = block()
        show(widget, in: block)
        let (_, web) = try await drawn(block)
        _ = try await run("i.value = 'typed'; s.scrollTop = 123", in: web)
        try await Task.sleep(for: .milliseconds(300))
        let first = try await lively(web)

        // Scrolled away, its card still in the list.
        screen.scroll.contentOffset.y = 2500
        try await Task.sleep(for: .seconds(11))
        XCTAssertTrue(web.window === window)
        let away = try await lively(web)
        XCTAssertEqual([away.born, away.field, away.scroll], [first.born, "typed", "123"])
        XCTAssertGreaterThan(away.ticks, first.ticks + 60, "its timers go on")
        XCTAssertGreaterThan(away.frames, first.frames + 60, "and its frames")
        screen.scroll.contentOffset.y = 0
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertGreaterThan(ground(block)[1], ground(block)[0] + 60, "drawn at once: \(ground(block))")

        // The list lets go of its card.
        block.removeFromSuperview()
        XCTAssertTrue(web.window === window, "kept in the window")
        XCTAssertEqual(web.bounds.size, CGSize(width: 300, height: 200), "at its size")
        try await Task.sleep(for: .seconds(11))
        let gone = try await lively(web)
        XCTAssertEqual([gone.born, gone.field, gone.scroll], [first.born, "typed", "123"])
        XCTAssertGreaterThan(gone.ticks, away.ticks + 60)
        XCTAssertGreaterThan(gone.frames, away.frames + 60)

        // Another card is made for it, elsewhere in the list.
        block = self.block(at: 300)
        show(widget, in: block)
        // At once, before the card around it is drawn, and in the same place after.
        XCTAssertTrue(block.pages["page"]?.web === web)
        XCTAssertTrue(web.isDescendant(of: block))
        let ahead = web.convert(web.bounds, to: block)
        XCTAssertNil(block.built)
        try await until("the card is drawn") { block.built?.pages.first?.node.view.map { web.isDescendant(of: $0) } == true }
        XCTAssertEqual(web.convert(web.bounds, to: block), ahead)
        XCTAssertEqual(block.pages["page"]?.isShown, true, "with no title first")
        try await Task.sleep(for: .milliseconds(50))
        XCTAssertGreaterThan(ground(block)[1], ground(block)[0] + 60, "drawn at once: \(ground(block))")
        let back = try await lively(web)
        XCTAssertEqual([back.born, back.field, back.scroll], [first.born, "typed", "123"])
        XCTAssertEqual(server.requests("media/0"), 1)
    }

    func testTheNextViewOfItsPlaceTakesItAndGivesItBack() async throws {
        let widget = try widget(Self.lively, style: server.put(try Self.styles("one")))
        let one = block()
        show(widget, in: one)
        let (_, web) = try await drawn(one)
        let two = block(at: 400)
        show(widget, in: two)
        try await until("the next one has it") { two.pages["page"]?.web === web }
        XCTAssertNil(one.pages["page"]?.web)
        two.removeFromSuperview()
        XCTAssertTrue(one.pages["page"]?.web === web)
        XCTAssertTrue(web.isDescendant(of: one))
    }

    func testAWidgetInTwoPlacesHasAPageInEach() async throws {
        let widget = try widget(Self.lively, style: server.put(try Self.styles("one")))
        let one = block(), two = block(at: 400), three = block(at: 640)
        show(widget, in: one, row: "a")
        show(widget, in: two, row: "a", turn: 1)
        show(widget, in: three, row: "b")
        var born: Set<String> = []
        for block in [one, two, three] { born.insert(try await lively(try await drawn(block).web).born) }
        XCTAssertEqual(born.count, 3)
        XCTAssertEqual(screen.pages.running.all.count, 3)
    }

    func testItEndsWithItsWidgetItsFileOrItsSession() async throws {
        let style = server.put(try Self.styles("one")), first = try widget(Self.lively, style: style), next = try widget("<p>next", style: style, version: "2")
        let running = screen.pages.running
        running.follow(.init(loaded: true, widgets: [first]))
        var block = block()
        show(first, in: block)
        weak var web = try await drawn(block).web

        // Read again as it was, or not read: it stays.
        running.follow(.init(loaded: true, widgets: [first]))
        running.follow(.init())
        running.follow(nil)
        XCTAssertNotNil(block.pages["page"]?.web)

        // Its file replaced: it ends as its card shows the new one.
        running.follow(.init(loaded: true, widgets: [next]))
        XCTAssertNotNil(block.pages["page"]?.web, "until then it is what the card shows")
        show(next, in: block)
        try await until("the new page is drawn") { block.pages["page"]?.isShown == true && block.pages["page"]?.source.digest != first.digests["media/0"] }
        XCTAssertEqual(running.all.count, 1)
        try await until("the old web view is gone") { web == nil }

        // Its widget deleted while no card shows it.
        weak var last = block.pages["page"]?.web
        block.removeFromSuperview()
        XCTAssertEqual(running.all.count, 1)
        running.follow(.init(loaded: true, widgets: []))
        XCTAssertEqual(running.all.count, 0)
        try await until("it is gone too") { last == nil }

        // The session over: gone, off its card too, and none starts again.
        running.follow(.init(loaded: true, widgets: [first]))
        block = self.block()
        show(first, in: block)
        let (view, _) = try await drawn(block)
        running.stop()
        XCTAssertNil(view.web)
        XCTAssertFalse(view.isShown)
        let again = self.block(at: 400)
        show(first, in: again)
        try await Task.sleep(for: .seconds(1))
        XCTAssertEqual(running.all.count, 0)
        XCTAssertFalse(window.subviews.flatMap(\.subviews).contains { $0 is WKWebView })
    }

    func testAPageTheSystemEndedStartsAgainInItsPlace() async throws {
        let widget = try widget(Self.lively, style: server.put(try Self.styles("one")))
        let block = block()
        show(widget, in: block)
        let (view, web) = try await drawn(block)
        let born = try await lively(web).born
        // As the system ends one for memory.
        func end(_ web: WKWebView) throws {
            guard web.responds(to: NSSelectorFromString("_webProcessIdentifier")), let id = web.value(forKey: "_webProcessIdentifier") as? Int32, id > 0 else { throw XCTSkip("its process can't be told here") }
            XCTAssertEqual(kill(id, SIGKILL), 0)
        }
        try end(web)
        try await until("another is drawn") { view.isShown && view.web !== web }
        let next = try await lively(try XCTUnwrap(view.web)).born
        XCTAssertNotEqual(next, born)

        // One ended out of sight is back when its card is.
        block.removeFromSuperview()
        let parked = try XCTUnwrap(screen.pages.running.all.first?.web)
        try end(parked)
        try await until("its process is gone") { screen.pages.running.all.first?.web == nil }
        screen.scroll.addSubview(block)
        try await until("it is drawn again") { block.pages["page"]?.isShown == true }
    }

    func testItReachesItsAPIAfterTheAppWasSuspended() async throws {
        let block = block()
        show(try widget("<script src='/api/v1/client.js'></script><script>window.born = Math.random()</script>", style: server.put(try Self.styles("one"))), in: block)
        let (_, web) = try await drawn(block)
        let born = try await run("return born", in: web)
        await screen.pages.running.all.first?.proxy?.dropped()
        try await Task.sleep(for: .milliseconds(200))
        NotificationCenter.default.post(name: UIApplication.willEnterForegroundNotification, object: nil)
        try await until("it gets through") { (try? await run("await happy.kv.set('city', 'Oslo'); return await happy.kv.get('city')", in: web)) == "Oslo" }
        let after = try await run("return born", in: web)
        XCTAssertEqual(after, born)
    }
}

private final class Heard: @unchecked Sendable {
    private let lock = NSLock()
    private var times = 0
    var count: Int { lock.withLock { times } }
    func add() { lock.withLock { times += 1 } }
}
#endif
