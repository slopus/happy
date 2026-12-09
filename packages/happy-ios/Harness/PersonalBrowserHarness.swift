#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
import HappyLayout
@testable import HappyUI
import HappyWire
import UIKit

/// The personal browser over a made-up daemon (`-screen personalBrowser`,
/// `-browserScenario` one of `HarnessBrowserDaemon.Scenario`). The daemon
/// keeps the real one's rules (hello first, at most two frames in flight
/// with only the newest waiting, control to whoever last sent input, the
/// page laid out at the controller's viewport) and draws a page of its
/// own as JPEG frames: an email and a password field, buttons that ask
/// the page's native questions, and lines to scroll. What it heard is
/// listed in `personal-browser-harness-log` for the UI tests.
@MainActor
final class PersonalBrowserHarness {
    let daemon: HarnessBrowserDaemon
    private let log = UILabel()

    init(window: UIWindow, arguments: [String]) {
        let scenario = arguments.firstIndex(of: "-browserScenario").flatMap { arguments.indices.contains($0 + 1) ? HarnessBrowserDaemon.Scenario(rawValue: arguments[$0 + 1]) : nil } ?? .live
        daemon = HarnessBrowserDaemon(scenario: scenario)
        let settings = UIViewController()
        settings.title = "Settings"
        settings.view.backgroundColor = .systemGroupedBackground
        let navigation = UINavigationController(rootViewController: settings)
        HeaderBar.apply(to: navigation.navigationBar)
        navigation.pushViewController(PersonalBrowserViewController(service: daemon, name: "iPhone"), animated: false)
        window.rootViewController = navigation
        log.accessibilityIdentifier = "personal-browser-harness-log"
        log.numberOfLines = 0
        log.font = .monospacedSystemFont(ofSize: 6, weight: .regular)
        log.alpha = arguments.contains("-browserShowLog") ? 0.8 : 0.02
        log.isUserInteractionEnabled = false
        log.frame = CGRect(x: 4, y: 60, width: 220, height: 120)
        window.addSubview(log)
        daemon.logged = { [weak self] lines in
            DispatchQueue.main.async { self?.log.text = lines.joined(separator: "\n") }
        }
    }
}

/// One viewer stream to the made-up daemon.
final class HarnessBrowserChannel: PersonalBrowserChannel, @unchecked Sendable {
    private let continuation: AsyncStream<PersonalBrowserSocketMessage?>.Continuation
    private var incoming: AsyncStream<PersonalBrowserSocketMessage?>.Iterator
    weak var daemon: HarnessBrowserDaemon?

    init(daemon: HarnessBrowserDaemon) {
        self.daemon = daemon
        let (stream, continuation) = AsyncStream<PersonalBrowserSocketMessage?>.makeStream()
        self.continuation = continuation
        incoming = stream.makeAsyncIterator()
    }

    func receive() async throws -> PersonalBrowserSocketMessage? {
        guard let message = await incoming.next() else { return nil }
        return message
    }

    func send(text: Data) async throws {
        guard let json = try? JSONValue.decode(text) else { return }
        daemon?.heard(json, on: self)
    }

    func close() async {
        continuation.finish()
        daemon?.closed(self)
    }

    func say(_ json: JSONValue) { continuation.yield(.text((try? json.encoded()) ?? Data())) }
    func frame(_ packet: Data) { continuation.yield(.binary(packet)) }
    func end() { continuation.yield(nil); continuation.finish() }
}

final class HarnessBrowserDaemon: PersonalBrowserService, @unchecked Sendable {
    enum Scenario: String {
        /// Running, the Mac in control at 1200 × 800.
        case live
        /// Running, this phone in control.
        case phone
        case stopped, starting, window, crashed, unavailable
        /// A Happy Agent without the routes (404).
        case unsupported
        /// Not the owner (403).
        case forbidden
        /// The stream drops after two seconds and comes back after four.
        case reconnect
    }

    private struct Field { var value = ""; var rect: CGRect }
    private struct Tab { var id: String; var url: String; var title: String; var loading = false; var history = 0 }

    let scenario: Scenario
    var logged: (([String]) -> Void)?
    private let lock = NSLock()
    private let render = DispatchQueue(label: "harness.browser.render")
    private var channel: HarnessBrowserChannel?
    private var streams = 0
    private var refuseUntil: Date?
    private var status: String
    private var crash: Bool
    private var revision = 1
    private var controller: String?
    private var phoneViewport: (width: Double, height: Double, scale: Double)?
    private var tabs: [Tab] = [Tab(id: "T1", url: "https://accounts.example.com/signin", title: "Sign in – Example"),
                               Tab(id: "T2", url: "https://news.ycombinator.com/", title: "Hacker News")]
    private var active = "T1"
    private var email = ""
    private var password = ""
    private var focused: String?
    private var scrollY: Double = 0
    private var last = "ready"
    private var prompts: [JSONValue] = []
    private var promptCount = 0
    private var lines: [String] = []
    private var inFlight: Set<Int> = []
    private var waiting = false
    private var nextFrame = 1
    private static let mac = (width: 1200.0, height: 800.0)

    init(scenario: Scenario) {
        self.scenario = scenario
        switch scenario {
        case .stopped: status = "stopped"
        case .starting: status = "starting"
        case .window: status = "window"
        case .crashed: status = "stopped"
        case .unavailable: status = "unavailable"
        default: status = "running"
        }
        crash = scenario == .crashed
        controller = scenario == .phone ? "phone" : "mac"
    }

    private func note(_ line: String) {
        lines.append(line)
        if lines.count > 12 { lines.removeFirst(lines.count - 12) }
        let shown = lines
        logged?(shown)
    }

    // MARK: PersonalBrowserService

    func attachPersonalBrowser(name: String) async throws -> any PersonalBrowserChannel {
        switch scenario {
        case .unsupported: throw TunnelRefusal(status: 404, contentType: "application/json", body: Data(#"{"error":{"code":"not_found"}}"#.utf8))
        case .forbidden: throw TunnelRefusal(status: 403, contentType: "application/json", body: Data(#"{"error":{"code":"forbidden"}}"#.utf8))
        default: break
        }
        let channel: HarnessBrowserChannel = try lock.withLock {
            if let refuseUntil, Date() < refuseUntil { throw URLError(.networkConnectionLost) }
            let channel = HarnessBrowserChannel(daemon: self)
            self.channel = channel
            streams += 1
            inFlight = []; waiting = false; nextFrame = 1
            note("attach \(name) #\(streams)")
            return channel
        }
        channel.say(.object(["type": .string("hello"), "protocol": .number(1), "viewerId": .string("phone"), "browser": lock.withLock { browser() }]))
        if scenario == .reconnect, lock.withLock({ streams }) == 1 {
            DispatchQueue.global().asyncAfter(deadline: .now() + 2) { [weak self] in
                guard let self else { return }
                lock.withLock { refuseUntil = Date().addingTimeInterval(4) }
                channel.end()
            }
        }
        return channel
    }

    func personalBrowser(_ route: PersonalBrowserRoute) async throws -> PersonalBrowserState? {
        let state: JSONValue = lock.withLock {
            note("route \(route.method) \(route.path)")
            switch route {
            case .start: status = "running"; crash = false
            case .stop: status = "stopped"
            case .window: status = "window"
            case .newTab(let url):
                let id = "T\(tabs.count + 1)"
                tabs.append(Tab(id: id, url: url.map(Self.address) ?? "about:blank", title: url == nil ? "" : Self.title(Self.address(url!))))
                active = id
            case .closeTab(let id):
                tabs.removeAll { $0.id == id }
                if active == id { active = tabs.last?.id ?? "" }
            case .activate(let id): active = id
            case .navigate(let id, let url):
                if let index = tabs.firstIndex(where: { $0.id == id }) {
                    tabs[index].url = Self.address(url); tabs[index].title = Self.title(tabs[index].url); tabs[index].history += 1
                }
            case .back(let id), .forward(let id), .reload(let id), .stopLoading(let id):
                last = "\(route.path.split(separator: "/").last ?? "") \(id)"
            case .answer(let promptId, let answer):
                prompts.removeAll { $0["id"]?.stringValue == promptId }
                last = "answer \(promptId) \(answer)"
                note(last)
            }
            revision += 1
            return browser()
        }
        broadcast()
        paint()
        return PersonalBrowserState(json: state)
    }

    func uploadToPersonalBrowser(name: String, data: Data) async throws -> String {
        lock.withLock { note("upload \(name) \(data.count) bytes") }
        return "upload-\(name)"
    }

    private static func address(_ text: String) -> String {
        text.contains("://") ? text : text.contains(".") && !text.contains(" ") ? "https://\(text)/" : "https://www.google.com/search?q=\(text.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? text)"
    }

    private static func title(_ url: String) -> String { PersonalBrowserPresentation.host(url) }

    // MARK: The stream

    func closed(_ channel: HarnessBrowserChannel) {
        lock.withLock {
            guard self.channel === channel else { return }
            self.channel = nil
            note("closed")
        }
    }

    func heard(_ message: JSONValue, on channel: HarnessBrowserChannel) {
        guard let type = message["type"]?.stringValue else { return }
        var repaint = false
        var said: [JSONValue] = []
        var broadcastAfter = false
        lock.withLock {
            guard self.channel === channel else { return }
            if type != "viewport", type != "ack", controller != "phone" {
                controller = "phone"; revision += 1; broadcastAfter = true; repaint = true
                note("control → phone")
            }
            switch type {
            case "ack":
                if let id = message["frameId"]?.numberValue.map({ Int($0) }), inFlight.remove(id) != nil, waiting { repaint = true }
            case "viewport":
                let viewport = (message["width"]?.numberValue ?? 0, message["height"]?.numberValue ?? 0, message["deviceScaleFactor"]?.numberValue ?? 1)
                phoneViewport = viewport
                note("viewport \(Int(viewport.0))x\(Int(viewport.1))@\(Int(viewport.2))")
                repaint = true
            case "control":
                note("control")
            case "mouse":
                let action = message["action"]?.stringValue ?? ""
                let button = message["button"]?.stringValue ?? ""
                guard action != "move" else { break }
                let point = cssPoint(message)
                note("mouse \(action) \(button) \(Int(point.x)),\(Int(point.y))")
                if action == "down", button == "right" { last = "contextmenu \(Int(point.x)),\(Int(point.y))"; repaint = true }
                if action == "up", button == "left" { said += click(point); repaint = true }
            case "wheel":
                let delta = message["deltaY"]?.numberValue ?? 0
                scrollY = min(max(0, scrollY + delta), 1600)
                note("wheel \(Int(delta)) → \(Int(scrollY))")
                repaint = true
            case "text":
                let text = message["text"]?.stringValue ?? ""
                enter(text)
                note("text \(focused == "password" ? String(repeating: "•", count: text.count) : text)")
                repaint = true
            case "paste":
                let text = message["text"]?.stringValue ?? ""
                enter(text)
                note("paste \(text)")
                repaint = true
            case "key":
                guard message["action"]?.stringValue == "down" else { break }
                let key = message["key"]?.stringValue ?? ""
                note("key \(key) \(Int(message["modifiers"]?.numberValue ?? 0))")
                switch key {
                case "Backspace": if focused == "email" { _ = email.popLast() } else if focused == "password" { _ = password.popLast() }
                case "Enter": last = "submitted \(email)"
                case "a" where message["modifiers"]?.numberValue == 4: last = "select all"
                default: break
                }
                repaint = true
            case "copy", "cut":
                let value = focused == "email" ? email : ""
                if type == "cut", focused == "email" { email = "" }
                note("\(type) → \(value)")
                said.append(.object(["type": .string("clipboard"), "requestId": message["requestId"] ?? .null, "text": .string(value)]))
                repaint = true
            default:
                break
            }
        }
        for message in said { channel.say(message) }
        if broadcastAfter { broadcast() }
        if repaint { paint() }
    }

    private func enter(_ text: String) {
        if focused == "email" { email += text } else if focused == "password" { password += text }
    }

    /// The page's size now: the controller's viewport.
    private var page: (width: Double, height: Double) {
        if controller == "phone", let phoneViewport { return (phoneViewport.width, phoneViewport.height) }
        return Self.mac
    }

    private func cssPoint(_ message: JSONValue) -> CGPoint {
        CGPoint(x: (message["x"]?.numberValue ?? 0) * page.width, y: (message["y"]?.numberValue ?? 0) * page.height + scrollY)
    }

    /// A click on the page: a field takes focus, a button asks its question.
    private func click(_ point: CGPoint) -> [JSONValue] {
        let layout = Self.fieldRects(width: page.width)
        var said: [JSONValue] = []
        let before = focused
        if layout.0.contains(point) { focused = "email" }
        else if layout.1.contains(point) { focused = "password" }
        else {
            focused = nil
            if let button = layout.2.first(where: { $0.1.contains(point) })?.0 { ask(button) }
            last = "click \(Int(point.x)),\(Int(point.y))"
        }
        if focused != before || focused != nil {
            let inputType: JSONValue = focused == "email" ? .string("email") : focused == "password" ? .string("password") : .null
            said.append(.object(["type": .string("focus"), "tabId": .string(active), "editable": .bool(focused != nil), "inputType": inputType,
                                 "inputMode": .null, "autocomplete": .null, "origin": .string("https://accounts.example.com")]))
            note("focus \(focused ?? "none")")
        }
        return said
    }

    private func ask(_ button: String) {
        promptCount += 1
        let id: JSONValue = .string("p\(promptCount)")
        let tab: JSONValue = .string(active)
        let url: JSONValue = .string("https://accounts.example.com/signin")
        switch button {
        case "Alert", "Confirm", "Prompt":
            prompts.append(.object(["id": id, "tabId": tab, "type": .string("dialog"), "dialog": .string(button.lowercased()),
                                    "message": .string(button == "Prompt" ? "What should we call you?" : button == "Confirm" ? "Delete the draft?" : "Saved."),
                                    "defaultPrompt": button == "Prompt" ? .string("Alex") : .null, "url": url]))
        case "Select":
            let options = ["Moscow", "Berlin", "Lisbon", "Tokyo"].enumerated().map {
                JSONValue.object(["index": .number(Double($0.offset)), "label": .string($0.element), "value": .string($0.element.lowercased()), "disabled": .bool($0.offset == 2), "group": .null])
            }
            prompts.append(.object(["id": id, "tabId": tab, "type": .string("select"), "options": .array(options), "selectedIndex": .number(0)]))
        default:
            prompts.append(.object(["id": id, "tabId": tab, "type": .string("file"), "multiple": .bool(false), "accept": .string("image/*,.pdf")]))
        }
        revision += 1
        note("prompt \(button)")
        DispatchQueue.global().async { [weak self] in self?.broadcast() }
    }

    private func browser() -> JSONValue {
        let viewers: [JSONValue] = [
            .object(["id": .string("mac"), "name": .string("MacBook"), "controlling": .bool(controller == "mac")]),
            .object(["id": .string("phone"), "name": .string("iPhone"), "controlling": .bool(controller == "phone")]),
        ]
        let running = status == "running"
        return .object([
            "status": .string(status),
            "application": .object(["name": .string("Google Chrome"), "version": .string("158.0.8127.108")]),
            "message": status == "unavailable" ? .string("Install Google Chrome, Microsoft Edge, Brave, or Chromium on this computer.") : .null,
            "revision": .number(Double(revision)),
            "activeTabId": running ? .string(active) : .null,
            "tabs": .array(running ? tabs.map { tab in
                .object(["id": .string(tab.id), "url": .string(tab.url), "title": .string(tab.title), "loading": .bool(tab.loading),
                         "faviconUrl": .null, "canGoBack": .bool(tab.history > 0), "canGoForward": .bool(false), "openerId": .null])
            } : []),
            "viewers": .array(viewers),
            "controllerId": controller.map(JSONValue.string) ?? .null,
            "prompts": .array(running ? prompts : []),
            "downloads": .array([]),
            "crash": crash ? .object(["message": .string("Chrome exited unexpectedly (signal 11)."), "at": .number(1755400000000), "restarting": .bool(false)]) : .null,
        ])
    }

    private func broadcast() {
        let (channel, state) = lock.withLock { (channel, browser()) }
        channel?.say(.object(["type": .string("browser"), "browser": state]))
    }

    // MARK: Frames

    private struct Paint {
        var width: Double, height: Double, scale: Double
        var email: String, password: String, focused: String?, scrollY: Double, last: String
        var controller: String?, viewport: String, title: String, url: String
    }

    /// Chrome painted: sent if there's room, else the newest waits.
    private func paint() {
        let job: (Paint, Int, HarnessBrowserChannel)? = lock.withLock {
            guard status == "running", let channel, phoneViewport != nil else { return nil }
            guard inFlight.count < 2 else { waiting = true; return nil }
            waiting = false
            let id = nextFrame
            nextFrame += 1
            inFlight.insert(id)
            let tab = tabs.first { $0.id == active }
            let viewport = phoneViewport.map { "\(Int($0.width))x\(Int($0.height))@\(Int($0.scale))" } ?? "none"
            let paint = Paint(width: page.width, height: page.height, scale: controller == "phone" ? phoneViewport?.scale ?? 2 : 1,
                              email: email, password: password, focused: focused, scrollY: scrollY, last: last,
                              controller: controller, viewport: viewport, title: tab?.title ?? "", url: tab?.url ?? "")
            return (paint, id, channel)
        }
        guard let (paint, id, channel) = job else { return }
        render.async {
            let jpeg = Self.draw(paint)
            let header = PersonalBrowserFrame.Header(frameId: id, tabId: "T1", width: Int(paint.width * paint.scale), height: Int(paint.height * paint.scale),
                                                     viewportWidth: paint.width, viewportHeight: paint.height, timestamp: Date().timeIntervalSince1970 * 1000)
            channel.frame(PersonalBrowserFrame.encode(header, jpeg: jpeg))
        }
    }

    private static func draw(_ paint: Paint) -> Data {
        let size = CGSize(width: paint.width, height: paint.height)
        let format = UIGraphicsImageRendererFormat()
        format.scale = paint.scale
        format.opaque = true
        let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: size))
            let cg = context.cgContext
            cg.translateBy(x: 0, y: -CGFloat(paint.scrollY))
            let w = CGFloat(paint.width)
            UIColor(red: 0.16, green: 0.36, blue: 0.85, alpha: 1).setFill()
            context.fill(CGRect(x: 0, y: 0, width: w, height: 64))
            text(paint.title, at: CGPoint(x: 16, y: 20), size: 20, weight: .semibold, color: .white)
            text("Email", at: CGPoint(x: 16, y: 74), size: 13, color: .darkGray)
            text("Password", at: CGPoint(x: 16, y: 150), size: 13, color: .darkGray)
            let fields = Self.fieldRects(width: paint.width)
            for (name, rect) in [("email", fields.0), ("password", fields.1)] {
                let path = UIBezierPath(roundedRect: rect, cornerRadius: 8)
                (paint.focused == name ? UIColor.systemBlue : UIColor.lightGray).setStroke()
                path.lineWidth = paint.focused == name ? 3 : 1
                path.stroke()
                let value = name == "email" ? (paint.email.isEmpty ? "you@example.com" : paint.email) : (paint.password.isEmpty ? "" : String(repeating: "•", count: paint.password.count))
                let empty = name == "email" ? paint.email.isEmpty : paint.password.isEmpty
                text(value + (paint.focused == name ? "|" : ""), at: CGPoint(x: rect.minX + 12, y: rect.minY + 11), size: 17, color: empty ? .lightGray : .black)
            }
            for (title, rect) in fields.2 {
                UIColor(white: 0.93, alpha: 1).setFill()
                UIBezierPath(roundedRect: rect, cornerRadius: 8).fill()
                text(title, at: CGPoint(x: rect.minX + 6, y: rect.minY + 11), size: 14, weight: .medium, color: .black)
            }
            text("controller: \(paint.controller ?? "none") · page \(Int(paint.width))×\(Int(paint.height)) · viewport \(paint.viewport)", at: CGPoint(x: 16, y: 292), size: 12, color: .darkGray)
            text("last: \(paint.last)", at: CGPoint(x: 16, y: 312), size: 12, color: .darkGray)
            for line in 0..<60 {
                text("Paragraph \(line + 1) — scroll the page to read on.", at: CGPoint(x: 16, y: 348 + CGFloat(line) * 32), size: 15, color: line % 2 == 0 ? .black : .darkGray)
            }
        }
        return image.jpegData(compressionQuality: 0.75) ?? Data()
    }

    private static func fieldRects(width: Double) -> (CGRect, CGRect, [(String, CGRect)]) {
        let w = CGFloat(width)
        let names = ["Alert", "Confirm", "Prompt", "Select", "Upload"]
        let buttonWidth = (w - 32 - 4 * 8) / 5
        return (CGRect(x: 16, y: 96, width: w - 32, height: 44), CGRect(x: 16, y: 172, width: w - 32, height: 44),
                names.enumerated().map { ($0.element, CGRect(x: 16 + CGFloat($0.offset) * (buttonWidth + 8), y: 236, width: buttonWidth, height: 40)) })
    }

    private static func text(_ string: String, at point: CGPoint, size: CGFloat, weight: UIFont.Weight = .regular, color: UIColor) {
        (string as NSString).draw(at: point, withAttributes: [.font: UIFont.systemFont(ofSize: size, weight: weight), .foregroundColor: color])
    }
}
#endif
