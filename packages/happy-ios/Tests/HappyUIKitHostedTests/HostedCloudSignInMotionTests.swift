#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// The accounts service as Happy Cloud's steps call it: each answer given
/// by `METHOD path`.
private actor SignInHTTP: HTTPTransport {
    var answers: [String: (Int, String)] = [:]
    func answer(_ path: String, _ status: Int, _ body: String) { answers[path] = (status, body) }
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        let (status, body) = answers["\(request.method) \(request.url.path)"] ?? (404, #"{"code":"not_found","error":"Not found."}"#)
        return HTTPResponse(status: status, body: Data(body.utf8))
    }
}

/// A cloud server's daemon with no profile for the member yet.
private actor NamelessDaemon: AgentTransport {
    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if path == "/v0/health" { return HTTP1Response(status: 200, body: Data(#"{"ready":true}"#.utf8)) }
        if path == "/v0/profile" { return HTTP1Response(status: 200, body: Data(#"{"profile":{"name":"Steve K","updatedAt":0,"version":"v0"}}"#.utf8)) }
        return HTTP1Response(status: 200, body: Data("{}".utf8))
    }
    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() async {}
}

private func accessToken(for audience: String) -> String {
    func encode(_ object: [String: Any]) -> String {
        try! JSONSerialization.data(withJSONObject: object).base64EncodedString()
            .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
    return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": audience, "sub": "steve"]) + ".c2ln"
}

/// What a Cloud step draws on every display frame, read from the
/// presentation layers (what is on the glass): the keyboard's top and each
/// named view, in the window's coordinates, and which screen is on top.
/// With `HAPPY_STRIPS` set it also keeps each frame's picture, for strips
/// with the keyboard's top drawn in.
@MainActor
private final class CloudFrames: NSObject {
    struct Frame {
        var time: CFTimeInterval
        /// The keyboard host's top, or the window's bottom without one.
        var keyboard: CGFloat
        var rects: [String: CGRect]
        /// Each named view's opacity as drawn.
        var opacities: [String: Float] = [:]
        var top: UIViewController?
        var picture: UIImage?
    }

    let window: UIWindow
    var views: [String: () -> UIView?]
    weak var navigation: UINavigationController?
    private var link: CADisplayLink?
    private(set) var frames: [Frame] = []
    private(set) var sawKeyboard = false
    let keepsPictures = ProcessInfo.processInfo.environment["HAPPY_STRIPS"] != nil

    init(window: UIWindow, navigation: UINavigationController?, views: [String: () -> UIView?]) {
        self.window = window
        self.navigation = navigation
        self.views = views
    }

    /// The keyboard's notifications while sampling: when, how long, where to.
    private(set) var notes: [(time: CFTimeInterval, line: String)] = []

    @objc private func noted(_ note: Notification) {
        let duration = note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? Double ?? -1
        let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect)?.minY ?? -1
        notes.append((CACurrentMediaTime(), "\(note.name.rawValue.replacingOccurrences(of: "UIKeyboard", with: "")) duration=\(duration) endTop=\(end)"))
    }

    /// When sampling started, on the wall clock: where it is in a recording.
    private(set) var startedAt: TimeInterval = 0

    func start() {
        frames = []
        notes = []
        sawKeyboard = false
        startedAt = Date().timeIntervalSince1970
        NotificationCenter.default.removeObserver(self)
        for name in [UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidChangeFrameNotification] {
            NotificationCenter.default.addObserver(self, selector: #selector(noted(_:)), name: name, object: nil)
        }
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
        tick()
    }

    func stop() {
        tick()
        link?.invalidate()
        link = nil
        NotificationCenter.default.removeObserver(self)
    }

    /// Samples while `action` runs and for `seconds` after it.
    func sample(seconds: Double = 1.2, _ action: () async -> Void) async {
        start()
        try? await Task.sleep(for: .milliseconds(50))
        await action()
        try? await Task.sleep(for: .milliseconds(Int(seconds * 1000)))
        stop()
    }

    @objc private func tick() {
        // A tick in the turn that just started an animation, before it
        // commits, isn't a frame anyone sees: every presentation then
        // reads its model, the animation's end (the keyboard's top for
        // one frame where it is going, then back where it was).
        let layers = [KeyboardMotionSampler.keyboardHost(in: window.windowScene)?.layer] + views.values.map { $0()?.layer }
        guard !layers.contains(where: { $0.map(hostedUncommitted) ?? false }) else { return }
        var rects: [String: CGRect] = [:]
        var opacities: [String: Float] = [:]
        for (name, view) in views {
            if let view = view(), view.window === window, !view.isHidden, let rect = presented(view) {
                rects[name] = rect
                opacities[name] = view.layer.presentation()?.opacity
            }
        }
        var picture: UIImage?
        if keepsPictures {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            picture = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: false)
            }
        }
        frames.append(Frame(time: CACurrentMediaTime(), keyboard: keyboardTop(), rects: rects, opacities: opacities, top: navigation?.topViewController, picture: picture))
    }

    /// Nil until it has been drawn: a view just added has no presentation yet.
    private func presented(_ view: UIView) -> CGRect? {
        guard let layer = view.layer.presentation(), let root = window.layer.presentation() else { return nil }
        return layer.convert(layer.bounds, to: root)
    }

    private func keyboardTop() -> CGFloat {
        guard let host = KeyboardMotionSampler.keyboardHost(in: window.windowScene),
              let layer = host.layer.presentation(), let root = host.window?.layer.presentation() else { return window.bounds.maxY }
        sawKeyboard = true
        let inKeyboardWindow = layer.convert(layer.bounds, to: root)
        let onScreen = inKeyboardWindow.offsetBy(dx: host.window?.frame.minX ?? 0, dy: host.window?.frame.minY ?? 0)
        return min(onScreen.minY - window.frame.minY, window.bounds.maxY)
    }

    /// A cold keyboard can start after the push has finished. Its guide
    /// reaches the destination first, then the keyboard and the step.
    func settled(_ step: CloudStageViewController, keyboardUp: Bool) -> Bool {
        guard let view = step.viewIfLoaded else { return false }
        let guide = view.convert(view.keyboardLayoutGuide.layoutFrame, to: window)
        guard (guide.height > 100) == keyboardUp,
              abs(keyboardTop() - (keyboardUp ? guide.minY : window.bounds.maxY)) <= 0.5,
              let drawn = presented(step.primary) else { return false }
        let target = step.primary.convert(step.primary.bounds, to: window)
        return abs(drawn.minY - target.minY) < 0.1 && abs(drawn.minX - target.minX) < 0.1
    }

    // MARK: Reading the frames

    private func moved(_ a: CGFloat, _ b: CGFloat) -> Bool { abs(a - b) > 0.5 }

    /// The first and last frames the keyboard moved on.
    var keyboardMotion: ClosedRange<Int>? {
        let moving = frames.indices.dropFirst().filter { moved(frames[$0 - 1].keyboard, frames[$0].keyboard) }
        guard let first = moving.first, let last = moving.last else { return nil }
        return first...last
    }

    /// `name`'s frames, where it was on screen.
    func track(_ name: String) -> [(index: Int, rect: CGRect)] {
        frames.indices.compactMap { index in frames[index].rects[name].map { (index, $0) } }
    }

    /// How far `name` strayed from where it first was, in y and height.
    func drift(_ name: String) -> CGFloat {
        let track = track(name)
        guard let first = track.first?.rect else { return 0 }
        return track.map { max(abs($0.rect.minY - first.minY), abs($0.rect.height - first.height)) }.max() ?? 0
    }

    /// How far `name`'s top strayed from where it first was.
    func topDrift(_ name: String) -> CGFloat {
        let track = track(name)
        guard let first = track.first?.rect else { return 0 }
        return track.map { abs($0.rect.minY - first.minY) }.max() ?? 0
    }

    /// The first frame `name` moved on, sideways (a push or a pop) or up and down.
    /// A pushed step is first drawn already on its way in: that frame is its
    /// first move, not the next one, which a busy main thread can hold back
    /// for several frames' time.
    func firstMove(_ name: String, sideways: Bool = false) -> Int? {
        let track = track(name)
        if sideways, let first = track.first, let last = track.last, first.index > 0, moved(first.rect.minX, last.rect.minX) {
            return first.index
        }
        return track.indices.dropFirst().first { index in
            let a = track[index - 1].rect, b = track[index].rect
            return sideways ? moved(a.minX, b.minX) : moved(a.minY, b.minY)
        }.map { track[$0].index }
    }

    /// How far `name`'s bottom strayed from the keyboard's curve: on each
    /// frame it has come as much of its way as the keyboard has of its own,
    /// as one animation on the keyboard's curve and duration does. Zero
    /// while the keyboard is still.
    func offKeyboard(_ name: String) -> CGFloat {
        let track = track(name)
        guard let first = track.first, let last = track.last else { return 0 }
        let kb0 = frames[first.index].keyboard, kb1 = frames[last.index].keyboard
        let way = last.rect.maxY - first.rect.maxY
        guard abs(kb1 - kb0) > 10 else { return 0 }
        // A frame's slack: the keyboard's own animation may start a frame
        // before the step's, committed in the transaction before.
        func progress(_ index: Int) -> CGFloat { (frames[index].keyboard - kb0) / (kb1 - kb0) }
        return track.map { sample in
            let now = progress(sample.index), before = progress(max(first.index, sample.index - 1))
            let low = first.rect.maxY + way * min(now, before), high = first.rect.maxY + way * max(now, before)
            let y = sample.rect.maxY
            return y < min(low, high) ? min(low, high) - y : y > max(low, high) ? y - max(low, high) : 0
        }.max() ?? 0
    }

    /// Frames `name` still moved on after the keyboard stopped: a late snap.
    func lateMoves(_ name: String) -> Int {
        guard let motion = keyboardMotion else { return 0 }
        let positions = track(name).map { (index: $0.index, keyboard: frames[$0.index].keyboard, y: $0.rect.minY) }
        return Self.lateMoves(positions, after: motion.upperBound)
    }

    /// The keyboard's last 0.49 pt can carry a button 0.51 pt on the same
    /// curve. Measure the movement left over once the keyboard's share is
    /// taken out. Once it stops, the whole step counts as before.
    static func lateMoves(_ positions: [(index: Int, keyboard: CGFloat, y: CGFloat)], after end: Int) -> Int {
        guard let first = positions.first, let last = positions.last else { return 0 }
        let travel = last.keyboard - first.keyboard
        let scale = abs(travel) > 10 ? (last.y - first.y) / travel : 0
        return zip(positions, positions.dropFirst()).filter { a, b in
            b.index > end + 1 && abs((b.y - a.y) - (b.keyboard - a.keyboard) * scale) > 0.5
        }.count
    }

    /// Times `name` turned back on its way up or down: a double animation.
    func reversals(_ name: String) -> Int {
        let ys = track(name).map(\.rect.minY)
        var direction: CGFloat = 0, turns = 0
        for (a, b) in zip(ys, ys.dropFirst()) where abs(b - a) > 0.5 {
            let now: CGFloat = b > a ? 1 : -1
            if direction != 0, now != direction { turns += 1 }
            direction = now
        }
        return turns
    }

    /// The keyboard's lowest point, against where it started and ended:
    /// above zero, it went down on the way and came back.
    var keyboardDip: CGFloat {
        guard let first = frames.first?.keyboard, let last = frames.last?.keyboard else { return 0 }
        return (frames.map(\.keyboard).max() ?? 0) - max(first, last)
    }

    /// Whether the keyboard started moving with `name`'s push or pop: no
    /// later than a frame after it, and no earlier than a frame before.
    func keyboardStartsWith(_ name: String) -> Bool {
        guard let push = firstMove(name, sideways: true), let keyboard = keyboardMotion else { return false }
        return abs(seconds(from: push, to: keyboard.lowerBound)) <= 0.05
    }

    /// The measures, one line, for the log: the keyboard's start against
    /// `moving`'s push or pop, and each of `names`' stray, late moves and
    /// turns.
    func summary(_ test: String, moving: String? = nil, _ names: [String]) -> String {
        var parts = [test, String(format: "at=%.2f", startedAt)]
        if let moving, let push = firstMove(moving, sideways: true), let keyboard = keyboardMotion {
            parts.append(String(format: "keyboardAfterPush=%.0fms", seconds(from: push, to: keyboard.lowerBound) * 1000))
        }
        parts.append(String(format: "keyboardDip=%.0f", keyboardDip))
        for name in names {
            parts.append(String(format: "%@: off=%.1f late=%d turns=%d drift=%.1f", name, offKeyboard(name), lateMoves(name), reversals(name), drift(name)))
        }
        return "CLOUD-MOTION " + parts.joined(separator: " ")
    }

    /// Seconds between frames `a` and `b`.
    func seconds(from a: Int, to b: Int) -> Double { frames[b].time - frames[a].time }

    /// Every frame as a line, for a failure's message.
    func log(_ names: [String]) -> String {
        guard let start = frames.first?.time else { return "" }
        let lines = frames.map { frame in
            let rects = names.map { name in frame.rects[name].map { String(format: "%@=%.1f,%.1f", name, $0.minX, $0.minY) } ?? "\(name)=-" }
            return (frame.time, "kb=\(String(format: "%.1f", frame.keyboard)) " + rects.joined(separator: " "))
        } + notes.map { ($0.time, "note " + $0.line) }
        return lines.sorted { $0.0 < $1.0 }.map { "\(Int((($0.0 - start) * 1000).rounded()))ms \($0.1)" }.joined(separator: "\n")
    }

    /// Up to `count` frames across the motion side by side, a quarter
    /// size, the keyboard's top a red line, each with its time; attached
    /// to the test and written to `HAPPY_RECORDING_DIR` when set.
    func attachStrip(_ name: String, to test: XCTestCase, count: Int = 10) {
        guard keepsPictures, let start = frames.first?.time else { return }
        let range: ClosedRange<Int>
        if let motion = keyboardMotion {
            range = max(0, motion.lowerBound - 2)...min(frames.count - 1, motion.upperBound + 3)
        } else {
            range = 0...(frames.count - 1)
        }
        let picked = stride(from: 0, to: count, by: 1).map { range.lowerBound + (range.count - 1) * $0 / max(1, count - 1) }
        let scale: CGFloat = 0.3
        let size = CGSize(width: window.bounds.width * scale, height: window.bounds.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 2
        let strip = UIGraphicsImageRenderer(size: CGSize(width: size.width * CGFloat(picked.count) + CGFloat(picked.count - 1) * 4, height: size.height + 18), format: format).image { context in
            UIColor.white.setFill()
            context.fill(CGRect(origin: .zero, size: context.format.bounds.size))
            for (slot, index) in picked.enumerated() {
                let frame = frames[index]
                let origin = CGPoint(x: CGFloat(slot) * (size.width + 4), y: 18)
                frame.picture?.draw(in: CGRect(origin: origin, size: size))
                UIColor.red.setFill()
                context.fill(CGRect(x: origin.x, y: origin.y + frame.keyboard * scale - 1, width: size.width, height: 2))
                let label = "\(Int(((frame.time - start) * 1000).rounded()))ms" as NSString
                label.draw(at: CGPoint(x: origin.x + 2, y: 2), withAttributes: [.font: UIFont.monospacedDigitSystemFont(ofSize: 11, weight: .medium), .foregroundColor: UIColor.black])
            }
        }
        let attachment = XCTAttachment(image: strip)
        attachment.name = name
        attachment.lifetime = .keepAlways
        test.add(attachment)
        if let root = ProcessInfo.processInfo.environment["HAPPY_RECORDING_DIR"] {
            let directory = URL(fileURLWithPath: root).appendingPathComponent("cloud-strips")
            try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            try? strip.pngData()?.write(to: directory.appendingPathComponent("\(name).png"))
        }
    }
}

/// Happy Cloud's sign-in, every display frame read from what is drawn,
/// as Steve saw it on the iPhone:
///
/// - status, error and helper lines (a failure, a countdown, "Checking…",
///   a taken name) coming and going move nothing else on the step;
/// - a step that types comes in with its keyboard: the push and the
///   keyboard start together, and the step rides the keyboard on its own
///   curve, with no late snap and no second animation; going between two
///   steps that type, the keyboard never goes down and up; back to one
///   that doesn't, it goes down with the pop;
/// - once a step is done for good the stack is replaced: Back never returns
///   to a sign-in step, and after Create your profile the server opens from
///   it, with nothing popped back.
///
/// The keyboard is the system's own; a simulator with a hardware keyboard
/// connected shows none, and the tests that need it fail saying so.
@MainActor
final class HostedCloudSignInMotionTests: XCTestCase {
    override func setUp() {
        super.setUp()
        LegacyFonts.registerBundledFonts()
        CloudScreens.account = nil
    }

    override func tearDown() {
        CloudScreens.account = nil
        super.tearDown()
    }

    private func context() -> AppContext {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil, cloudDirectory: .hosted(),
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) })
        return AppContext(account: account, variant: .preview, version: "test")
    }

    private func until(seconds: Double = 5, _ condition: () -> Bool) async throws -> Bool {
        let deadline = ContinuousClock.now + .milliseconds(Int(seconds * 1000))
        while !condition(), ContinuousClock.now < deadline { try await Task.sleep(for: .milliseconds(20)) }
        return condition()
    }

    /// Happy Cloud as it is presented: full screen, `root` wearing Close.
    private func present(_ root: UIViewController) async throws -> (UIWindow, CloudNavigationController) {
        let scene = try await hostedActiveScene()
        let hostWindow = scene.keyWindow
        let navigation = CloudNavigationController(rootViewController: root)
        root.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        let window = hostedKeyWindow(in: scene, root: navigation)
        addTeardownBlock { @MainActor in
            window.endEditing(true)
            window.isHidden = true
            hostWindow?.makeKey()
        }
        window.layoutIfNeeded()
        return (window, navigation)
    }

    /// Your servers with one server, acme at `origin`, signed in over `http`, its
    /// member nameless: a tap on its row goes on to Create your profile.
    private func listing(_ origin: String, http: SignInHTTP) async throws -> (CloudServerRow, AppContext, UIWindow, CloudNavigationController) {
        let context = context()
        let daemon = NamelessDaemon()
        CloudScreens.driver(for: context).makeFlow = { try ServerSignInFlow.cloud($0, http: http, makeTransport: { _ in daemon }) }
        await http.answer("GET /v1/me", 200, #"{"account":{"id":"a1"}}"#)
        await http.answer("GET /v1/servers", 200, #"{"account":{"id":"a1"},"servers":[{"id":"s1","name":"acme","url":"\#(origin)/","role":"member"}]}"#)
        let connect = try await signedIn(context, http)
        let (window, navigation) = try await present(connect)
        _ = try await until { connect.sections.first?.rows["s1"] != nil }
        try await settle(navigation)
        return (try XCTUnwrap(connect.sections.first?.rows["s1"]), context, window, navigation)
    }

    /// Your servers, for an account of `http`'s kept until the test ends.
    private func signedIn(_ context: AppContext, _ http: any HTTPTransport) async throws -> ServersViewController {
        let entry = try await XCTUnwrap(context.account.cloudDirectory).keep(CloudAccount.preview(token: "account", refreshToken: "r1", http: http))
        addTeardownBlock { @MainActor in try? await context.account.signOutCloud(entry) }
        return ServersViewController(context: context)
    }

    /// Settled: no transition, and the keyboard where it is going.
    private func settle(_ navigation: UINavigationController) async throws {
        _ = try await until { navigation.transitionCoordinator == nil }
        try await Task.sleep(for: .milliseconds(700))
    }

    /// For tests starting *after* a transition, insist on the requested
    /// keyboard state before changing any of the content being measured.
    private func settle(_ frames: CloudFrames, on step: CloudStageViewController, keyboardUp: Bool = true,
                        file: StaticString = #filePath, line: UInt = #line) async throws {
        let ready = try await until { frames.settled(step, keyboardUp: keyboardUp) }
        XCTAssertTrue(ready, "step did not settle with keyboard \(keyboardUp ? "up" : "down")", file: file, line: line)
    }

    private func stepViews(_ step: @escaping () -> CloudStageViewController?) -> [String: () -> UIView?] {
        [
            "step": { step()?.view },
            "title": { step()?.titleLabel },
            "body": { step()?.bodyLabel },
            "content": { step()?.content },
            "primary": { step()?.primary },
            "secondary": { step()?.secondary },
        ]
    }

    private struct NoKeyboard: Error {}

    /// These tests never skip: without the software keyboard they fail.
    private func requireKeyboard(_ frames: CloudFrames, file: StaticString = #filePath, line: UInt = #line) throws {
        guard frames.sawKeyboard else {
            XCTFail("no software keyboard: turn off the simulator's hardware keyboard (I/O › Keyboard › Connect Hardware Keyboard)", file: file, line: line)
            throw NoKeyboard()
        }
    }

    // MARK: The keyboard

    func testTheLastFractionOfKeyboardTravelIsNotALateSnap() {
        // The last step on an iPhone 17 Pro. The primary travels slightly
        // farther than the keyboard, then both stop in the same frame.
        let positions: [(index: Int, keyboard: CGFloat, y: CGFloat)] = [
            (0, 874, 774), (1, 574.4, 460.47), (2, 573.9, 459.94),
            (3, 573.49, 459.51), (4, 573, 459), (5, 573, 459),
        ]
        XCTAssertEqual(CloudFrames.lateMoves(positions, after: 1), 0)
        XCTAssertEqual(CloudFrames.lateMoves(positions + [(6, 573, 458.49)], after: 1), 1)
    }

    /// Continue with email: the address step comes in with its keyboard.
    /// The keyboard starts with the push, not after it, and the step rides
    /// it up on its curve: no late snap, no turning back.
    func testTheAddressStepComesInWithItsKeyboard() async throws {
        let welcome = CloudWelcomeViewController(context: context())
        welcome.http = SignInHTTP()
        let (window, navigation) = try await present(welcome)
        try await settle(navigation)
        let frames = CloudFrames(window: window, navigation: navigation, views: stepViews { navigation.topViewController as? CloudEmailViewController })
        await frames.sample(seconds: 1.4) { welcome.email.tapped() }
        try requireKeyboard(frames)
        frames.attachStrip("email-push", to: self)
        print(frames.summary("email-push", moving: "step", ["title", "primary"]))
        let names = ["step", "title", "primary"]
        XCTAssertTrue(frames.keyboardStartsWith("step"), "the keyboard starts with the push, not after it\n" + frames.log(names))
        for name in ["title", "primary"] {
            XCTAssertLessThanOrEqual(frames.offKeyboard(name), 2, "\(name) rides the keyboard's curve\n" + frames.log(names))
            XCTAssertEqual(frames.lateMoves(name), 0, "\(name) never moves after the keyboard has stopped\n" + frames.log(names))
            XCTAssertEqual(frames.reversals(name), 0, "\(name) never turns back\n" + frames.log(names))
        }
        let step = try XCTUnwrap(navigation.topViewController as? CloudEmailViewController)
        XCTAssertTrue(step.field.text.isFirstResponder)
        XCTAssertLessThanOrEqual(step.primary.convert(step.primary.bounds, to: window).maxY, (frames.frames.last?.keyboard ?? 0) - 15, "Send code stays above the keyboard and its accessory row")
    }

    /// `step`'s keyboard put away by `field` and brought back: what sits
    /// over its title (`art`) never goes or comes. It is drawn, opaque, on
    /// every frame, and keeps its place over the title, the two moving as
    /// one, so nothing jumps (Kirill, 2026-12-15).
    private func assertArtStays(_ step: CloudStageViewController, art: UIView, field: UITextField, window: UIWindow,
                                navigation: UINavigationController, name: String) async throws {
        var views = stepViews { step }
        views["art"] = { art }
        let moves: [(String, () -> Void)] = [
            ("\(name)-keyboard-down", { window.endEditing(true) }),
            ("\(name)-keyboard-up", { field.becomeFirstResponder() }),
        ]
        for (index, (name, move)) in moves.enumerated() {
            let frames = CloudFrames(window: window, navigation: navigation, views: views)
            try await settle(frames, on: step, keyboardUp: index == 0)
            await frames.sample(seconds: 1.2) { move() }
            try requireKeyboard(frames)
            frames.attachStrip(name, to: self)
            let names = ["art", "title", "primary"]
            XCTAssertNotNil(frames.keyboardMotion, "\(name): the keyboard moved\n" + frames.log(names))
            XCTAssertEqual(frames.track("art").count, frames.frames.count, "\(name): the art is drawn on every frame\n" + frames.log(names))
            XCTAssertEqual(frames.frames.compactMap { $0.opacities["art"] }.min() ?? 0, 1, "\(name): the art never fades")
            let gaps = zip(frames.track("art"), frames.track("title")).map { $1.rect.minY - $0.rect.minY }
            XCTAssertLessThanOrEqual((gaps.max() ?? 0) - (gaps.min() ?? 0), 0.5, "\(name): the art and the title move as one\n" + frames.log(names))
            for part in ["art", "title", "primary"] {
                XCTAssertEqual(frames.reversals(part), 0, "\(name): \(part) never turns back\n" + frames.log(names))
            }
            try await settle(navigation)
        }
    }

    /// The address step's scene stays as its keyboard goes and comes.
    func testTheSceneStaysOverTheTitleAsTheKeyboardGoesAndComes() async throws {
        let welcome = CloudWelcomeViewController(context: context())
        welcome.http = SignInHTTP()
        let (window, navigation) = try await present(welcome)
        try await settle(navigation)
        welcome.email.tapped()
        try await settle(navigation)
        let address = try XCTUnwrap(navigation.topViewController as? CloudEmailViewController)
        try await assertArtStays(address, art: try XCTUnwrap(address.art), field: address.field.text, window: window, navigation: navigation, name: "email")
    }

    /// Create your profile's picture, its placeholder until one is
    /// chosen, stays as its keyboard goes and comes.
    func testTheProfilesPictureStaysOverTheTitleAsTheKeyboardGoesAndComes() async throws {
        let origin = HappyCloud.server(named: "acme")
        let http = SignInHTTP()
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":null,"methods":[]}"#)
        await http.answer("POST /v1/servers/s1/token", 200, #"{"access_token":"\#(accessToken(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        let (row, context, window, navigation) = try await listing(origin, http: http)
        row.tapped()
        _ = try await until { navigation.topViewController is CloudProfileViewController }
        try await settle(navigation)
        let profile = try XCTUnwrap(navigation.topViewController as? CloudProfileViewController)
        let field = try XCTUnwrap(profile.typingField)
        XCTAssertTrue(field.isFirstResponder)
        try await assertArtStays(profile, art: profile.picture.avatar, field: field, window: window, navigation: navigation, name: "profile")
    }

    /// Send code: the code step comes in over the keyboard already up; the
    /// keyboard never goes down on the way, only changes to digits, and
    /// the step's buttons ride its change. Change email goes back the same
    /// way.
    func testBetweenTheTwoEmailStepsTheKeyboardStaysUp() async throws {
        let http = SignInHTTP()
        await http.answer("POST /v2/auth/email/start", 202, "{}")
        let welcome = CloudWelcomeViewController(context: context())
        welcome.http = http
        let (window, navigation) = try await present(welcome)
        try await settle(navigation)
        welcome.email.tapped()
        try await settle(navigation)
        let address = try XCTUnwrap(navigation.topViewController as? CloudEmailViewController)
        address.field.text.text = "steve@example.com"
        address.edited()

        let code = CloudFrames(window: window, navigation: navigation, views: stepViews { navigation.topViewController as? CloudEmailCodeViewController })
        try await settle(code, on: address)
        await code.sample(seconds: 1.4) {
            address.primary.tapped()
            _ = try? await until { navigation.topViewController is CloudEmailCodeViewController }
        }
        try requireKeyboard(code)
        code.attachStrip("email-to-code", to: self)
        print(code.summary("email-to-code", moving: "step", ["title", "primary"]))
        let names = ["step", "title", "primary", "secondary"]
        XCTAssertLessThanOrEqual(code.keyboardDip, 1, "the keyboard never goes down between the steps\n" + code.log(names))
        for name in ["title", "primary", "secondary"] {
            XCTAssertEqual(code.lateMoves(name), 0, "\(name) never moves after the keyboard has stopped\n" + code.log(names))
            XCTAssertLessThanOrEqual(code.reversals(name), 0, "\(name) never turns back\n" + code.log(names))
        }
        let step = try XCTUnwrap(navigation.topViewController as? CloudEmailCodeViewController)
        XCTAssertTrue(step.field.text.isFirstResponder)
        try await settle(navigation)

        let back = CloudFrames(window: window, navigation: navigation, views: stepViews { navigation.topViewController as? CloudEmailViewController })
        let change = try XCTUnwrap(step.change)
        await back.sample(seconds: 1.4) { change.tapped() }
        back.attachStrip("change-email", to: self)
        print(back.summary("change-email", moving: "step", ["title", "primary"]))
        XCTAssertLessThanOrEqual(back.keyboardDip, 1, "Change email keeps the keyboard up\n" + back.log(names))
        for name in ["title", "primary"] {
            XCTAssertEqual(back.lateMoves(name), 0, "\(name) never moves after the keyboard has stopped\n" + back.log(names))
        }
        XCTAssertTrue(address.field.text.isFirstResponder, "the address has the keyboard again")
    }

    /// Back to the welcome from the address: the keyboard goes down with
    /// the pop, not once it is over.
    func testBackToTheWelcomeTakesTheKeyboardDownWithThePop() async throws {
        let welcome = CloudWelcomeViewController(context: context())
        welcome.http = SignInHTTP()
        let (window, navigation) = try await present(welcome)
        try await settle(navigation)
        welcome.email.tapped()
        try await settle(navigation)
        let address = try XCTUnwrap(navigation.topViewController as? CloudEmailViewController)
        let frames = CloudFrames(window: window, navigation: navigation, views: stepViews { address })
        await frames.sample(seconds: 1.4) { navigation.popViewController(animated: true) }
        try requireKeyboard(frames)
        frames.attachStrip("back-to-welcome", to: self)
        print(frames.summary("back-to-welcome", moving: "step", ["title", "primary"]))
        XCTAssertTrue(frames.keyboardStartsWith("step"), "the keyboard goes with the pop\n" + frames.log(["step", "title"]))
        XCTAssertEqual(frames.frames.last?.keyboard ?? 0, window.bounds.maxY, accuracy: 1, "and is down")
    }

    /// A server that wants a name: Create your profile comes in with its
    /// keyboard over Connecting, which has none.
    func testTheProfileComesInWithItsKeyboard() async throws {
        let origin = HappyCloud.server(named: "acme")
        let http = SignInHTTP()
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":null,"methods":[]}"#)
        let (row, context, window, navigation) = try await listing(origin, http: http)
        // No token at first: Connecting stays, failed, with Try Again.
        row.tapped()
        _ = try await until { (navigation.topViewController as? CloudConnectingViewController)?.secondary?.isHidden == false }
        try await settle(navigation)
        let connecting = try XCTUnwrap(navigation.topViewController as? CloudConnectingViewController)
        await http.answer("POST /v1/servers/s1/token", 200, #"{"access_token":"\#(accessToken(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        let frames = CloudFrames(window: window, navigation: navigation, views: stepViews { navigation.topViewController as? CloudProfileViewController })
        await frames.sample(seconds: 1.6) {
            connecting.primary.tapped()
            _ = try? await until { navigation.topViewController is CloudProfileViewController }
        }
        try requireKeyboard(frames)
        frames.attachStrip("profile-push", to: self)
        print(frames.summary("profile-push", moving: "step", ["title", "primary"]))
        let names = ["step", "title", "primary"]
        XCTAssertTrue(frames.keyboardStartsWith("step"), "the keyboard starts with the push, not after it\n" + frames.log(names))
        for name in ["title", "primary"] {
            XCTAssertLessThanOrEqual(frames.offKeyboard(name), 2, "\(name) rides the keyboard's curve\n" + frames.log(names))
            XCTAssertEqual(frames.lateMoves(name), 0, "\(name) never moves after the keyboard has stopped\n" + frames.log(names))
            XCTAssertEqual(frames.reversals(name), 0, "\(name) never turns back\n" + frames.log(names))
        }
    }

    // MARK: Lines that come and go

    /// The address step, keyboard up and down: a failure in one line and in
    /// two, gone again, and Send code counting down move nothing.
    func testTheAddressStepsLinesMoveNothing() async throws {
        let welcome = CloudWelcomeViewController(context: context())
        welcome.http = SignInHTTP()
        let (window, navigation) = try await present(welcome)
        try await settle(navigation)
        welcome.email.tapped()
        try await settle(navigation)
        let address = try XCTUnwrap(navigation.topViewController as? CloudEmailViewController)
        for keyboardUp in [true, false] {
            if !keyboardUp {
                window.endEditing(true)
                try await settle(navigation)
            }
            let frames = CloudFrames(window: window, navigation: navigation, views: stepViews { address })
            try await settle(frames, on: address, keyboardUp: keyboardUp)
            await frames.sample(seconds: 0.4) {
                for line in [Strings.CloudEmail.invalidEmail, Strings.CloudEmail.failure(CloudAccountError.refused(status: 400, code: "unsupported_provider", message: nil)), "", Strings.CloudEmail.emailMissing] {
                    address.say(line.isEmpty ? nil : line)
                    try? await Task.sleep(for: .milliseconds(250))
                }
                address.primary.title = Strings.CloudEmail.send(in: 59)
                address.relayout()
                try? await Task.sleep(for: .milliseconds(250))
                address.say(nil)
            }
            frames.attachStrip("address-lines-\(keyboardUp ? "keyboard" : "no-keyboard")", to: self)
            print(frames.summary("address-lines-\(keyboardUp ? "keyboard" : "no-keyboard")", ["title", "content", "primary"]))
            for name in ["title", "body", "content", "primary"] {
                XCTAssertLessThanOrEqual(frames.drift(name), 0.5, "\(name) stays put (keyboard \(keyboardUp ? "up" : "down"))\n" + frames.log(["title", "content", "primary"]))
            }
        }
    }

    /// The code step: a wrong code and a wait, each said in the toast
    /// over the step, the toast going, and the countdowns on Verify and
    /// Resend code move nothing; the toast itself comes in under the bar
    /// and stays where it rests.
    func testTheCodeStepsLinesMoveNothing() async throws {
        let welcome = CloudWelcomeViewController(context: context())
        let (window, navigation) = try await present(welcome)
        let step = CloudEmailCodeViewController(context: context(), email: "steve@example.com", http: SignInHTTP(), sentAt: Date())
        navigation.pushViewController(step, animated: false)
        try await settle(navigation)
        var views = stepViews { step }
        views["change"] = { step.change }
        let frames = CloudFrames(window: window, navigation: navigation, views: views)
        try await settle(frames, on: step)
        var shown: [CGRect] = []
        await frames.sample(seconds: 0.4) {
            for line in [Strings.CloudEmail.failure(CloudAccountError.refused(status: 400, code: "invalid_code", message: nil)),
                         Strings.CloudEmail.failure(CloudAccountError.rateLimited(retryAfter: 600, message: nil)), ""] {
                step.say(line.isEmpty ? nil : line)
                try? await Task.sleep(for: .milliseconds(450))
                if step.toast.isShowing { shown.append(step.toast.convert(step.toast.cardFrame, to: window)) }
            }
        }
        XCTAssertEqual(shown.count, 2)
        XCTAssertFalse(step.toast.isShowing, "taken away")
        for card in shown {
            XCTAssertEqual(card.minY, step.view.safeAreaInsets.top + 8, accuracy: 0.5, "the toast rests under the bar")
            XCTAssertGreaterThanOrEqual(card.minX, 16 - 0.5)
        }
        frames.attachStrip("code-lines", to: self)
        print(frames.summary("code-lines", ["title", "content", "primary", "secondary"]))
        for name in ["title", "body", "content", "primary", "secondary", "change"] {
            XCTAssertLessThanOrEqual(frames.drift(name), 0.5, "\(name) stays put\n" + frames.log(["title", "content", "primary", "secondary", "change"]))
        }
    }

    /// Bootstrap a server: Checking…, available, taken, and the rule a
    /// name breaks (two lines) under the field move nothing.
    func testTheServerNamesHintMovesNothing() async throws {
        let create = CloudCreateViewController(context: context(), first: true)
        let (window, navigation) = try await present(create)
        try await settle(navigation)
        var views = stepViews { create }
        views["field"] = { create.field }
        let frames = CloudFrames(window: window, navigation: navigation, views: views)
        try await settle(frames, on: create)
        await frames.sample(seconds: 0.4) {
            for line in [Strings.CloudConnect.checking, Strings.CloudConnect.available("acme"),
                         Strings.CloudConnect.unavailable(.taken, name: "acme") ?? "", Strings.CloudConnect.invalidName, ""] {
                create.status.string = line
                create.relayout()
                try? await Task.sleep(for: .milliseconds(300))
            }
        }
        frames.attachStrip("server-name-hint", to: self)
        print(frames.summary("server-name-hint", ["title", "field", "primary"]))
        for name in ["title", "body", "field", "primary"] {
            XCTAssertLessThanOrEqual(frames.drift(name), 0.5, "\(name) stays put\n" + frames.log(["title", "field", "primary"]))
        }
    }

    /// Create your profile: a name that isn't saved says so and moves nothing.
    func testTheProfilesFailureMovesNothing() async throws {
        let profile = CloudProfileViewController(context: context(), handle: "@acme", prefill: "Steve", seed: "acme") { _, _ in true }
        let (window, navigation) = try await present(profile)
        try await settle(navigation)
        var views = stepViews { profile }
        views["avatar"] = { profile.picture.avatar }
        let frames = CloudFrames(window: window, navigation: navigation, views: views)
        try await settle(frames, on: profile)
        await frames.sample(seconds: 0.4) {
            for line in [Strings.CloudConnect.nameFailed, ""] {
                profile.warn(line)
                profile.relayout()
                try? await Task.sleep(for: .milliseconds(300))
            }
        }
        frames.attachStrip("profile-failure", to: self)
        print(frames.summary("profile-failure", ["avatar", "title", "primary"]))
        for name in ["avatar", "title", "content", "primary"] {
            XCTAssertLessThanOrEqual(frames.drift(name), 0.5, "\(name) stays put\n" + frames.log(["avatar", "title", "primary"]))
        }
    }

    /// The welcome: a sign-in's failure over the buttons, and the note an
    /// ended pass shows, move neither the slides nor the buttons.
    func testTheWelcomesToastMovesNothing() async throws {
        let welcome = CloudWelcomeViewController(context: context())
        let (window, navigation) = try await present(welcome)
        try await settle(navigation)
        let frames = CloudFrames(window: window, navigation: navigation, views: [
            "gallery": { welcome.gallery }, "apple": { welcome.appleButton }, "google": { welcome.google },
            "github": { welcome.github }, "email": { welcome.email },
        ])
        await frames.sample(seconds: 0.4) {
            for line in [Strings.CloudConnect.expired, Strings.HappyCloud.failure(CloudAccountError.refused(status: 400, code: "unsupported_provider", message: nil)), ""] {
                welcome.warn(line)
                welcome.view.setNeedsLayout()
                try? await Task.sleep(for: .milliseconds(300))
            }
        }
        frames.attachStrip("welcome-note", to: self)
        print(frames.summary("welcome-note", ["gallery", "apple", "github"]))
        for name in ["gallery", "apple", "google", "github", "email"] {
            XCTAssertLessThanOrEqual(frames.drift(name), 0.5, "\(name) stays put\n" + frames.log(["gallery", "apple", "github"]))
        }
    }

    /// Your servers: what an account's list turns out to be (servers, none, or
    /// one that can't be read) moves neither the button nor ⋯; servers
    /// arriving where the spinner was move nothing above them.
    func testAListArrivingMovesNoButtonAndNothingAbove() async throws {
        let answers = [
            ("servers", 200, #"{"account":{"id":"a1"},"servers":[{"id":"s1","name":"acme","url":"","role":"owner"},{"id":"s2","name":"globex","url":"","role":"member"}]}"#),
            ("empty", 200, #"{"account":{"id":"a1"},"servers":[]}"#),
            ("failed", 503, "{}"),
        ]
        for (name, status, body) in answers {
            let http = SignInHTTP()
            await http.answer("GET /v1/me", 200, #"{"account":{"id":"a1"}}"#)
            await http.answer("GET /v1/servers", status, body)
            let gate = AsyncGate()
            let connect = try await signedIn(context(), GatedHTTP(base: http, gate: gate))
            let (window, navigation) = try await present(connect)
            try await settle(navigation)
            XCTAssertFalse(connect.isEmpty, "loading is never no servers")
            func title(in view: UIView) -> UIView? { view.accessibilityIdentifier == "servers-title" ? view : view.subviews.lazy.compactMap { title(in: $0) }.first }
            let frames = CloudFrames(window: window, navigation: navigation, views: [
                "title": { title(in: connect.view) }, "card": { connect.sections.first }, "create": { connect.primary }, "here": { connect.secondary },
            ])
            await frames.sample(seconds: 0.6) {
                await gate.open()
                try? await Task.sleep(for: .milliseconds(400))
            }
            XCTAssertEqual(connect.isEmpty, name == "empty", name)
            frames.attachStrip("servers-\(name)", to: self)
            for part in ["create", "here"] { XCTAssertLessThanOrEqual(frames.drift(part), 0.5, "\(part) stays put, \(name)\n" + frames.log(["title", part])) }
            // The line under the title goes with none to open.
            guard name != "empty" else { continue }
            for part in ["title", "card"] { XCTAssertLessThanOrEqual(frames.topDrift(part), 0.5, "\(part)'s top stays put, \(name)\n" + frames.log(["title", "card"])) }
        }
    }

    // MARK: The stack

    /// Signed in (the code here; Apple's, Google's and GitHub's end the same
    /// way, `CloudScreens.signedIn`): Your servers takes the place of the
    /// welcome and every step, wearing the flow's Close; the keyboard goes
    /// down with the push.
    func testSignedInYourServersReplacesEverySignInStep() async throws {
        let http = SignInHTTP()
        await http.answer("POST /v2/auth/email/start", 202, "{}")
        let pass = accessToken(for: HappyCloud.api + "/")
        await http.answer("POST /v2/auth/email/verify", 200, #"{"id_token":"\#(accessToken(for: "happy"))","expires_in":300}"#)
        await http.answer("POST /v1/session", 200, #"{"access_token":"\#(pass)","refresh_token":"ar1","expires_in":3600}"#)
        await http.answer("GET /v1/me", 200, #"{"account":{"id":"a1"}}"#)
        await http.answer("GET /v1/servers", 200, #"{"account":{"id":"a1"},"servers":[{"id":"s1","name":"acme","url":"","role":"owner"}]}"#)
        let context = context()
        addTeardownBlock { @MainActor in for entry in context.account.cloudDirectory?.entries ?? [] { try? await context.account.signOutCloud(entry) } }
        let welcome = CloudWelcomeViewController(context: context)
        welcome.http = http
        let (window, navigation) = try await present(welcome)
        let close = welcome.navigationItem.leftBarButtonItem
        try await settle(navigation)
        welcome.email.tapped()
        try await settle(navigation)
        let address = try XCTUnwrap(navigation.topViewController as? CloudEmailViewController)
        address.field.text.text = "steve@example.com"
        address.edited()
        address.primary.tapped()
        _ = try await until { navigation.topViewController is CloudEmailCodeViewController }
        try await settle(navigation)
        let code = try XCTUnwrap(navigation.topViewController as? CloudEmailCodeViewController)
        let frames = CloudFrames(window: window, navigation: navigation, views: ["code": { code.view }])
        await frames.sample(seconds: 1.4) {
            code.field.text.text = "123456"
            code.edited()
            _ = try? await until { navigation.topViewController is ServersViewController }
        }
        frames.attachStrip("verified", to: self)
        print(frames.summary("verified", moving: "code", []))
        XCTAssertTrue(navigation.topViewController is ServersViewController)
        XCTAssertEqual(navigation.viewControllers.count, 1, "nothing to go back to: no welcome, no email steps")
        XCTAssertTrue(navigation.topViewController?.navigationItem.leftBarButtonItem === close, "the flow's Close came with it")
        // The code screen gone, and the servers whole in its place.
        XCTAssertNil(navigation.transitionCoordinator, "the push never ended")
        XCTAssertNil(code.view.window, "the code screen is left behind")
        let servers = try XCTUnwrap(navigation.topViewController?.view)
        XCTAssertEqual(servers.convert(servers.bounds, to: navigation.view), navigation.view.bounds, "the servers' screen isn't in its place")
        func labels(_ view: UIView) -> [UILabel] { view.isHidden || view.alpha < 1 ? [] : (view as? UILabel).map { [$0] } ?? view.subviews.flatMap(labels) }
        let row = try XCTUnwrap(labels(servers).first { $0.text == "acme" }, "the server isn't there")
        XCTAssertTrue(servers.bounds.contains(row.convert(row.bounds, to: servers)), "the server is off its screen")
        if window.isOpenDuo {
            // UIKit itself takes the keyboard away at once here when a push
            // goes with it, and the push follows: 15 to 46 ms later for two
            // empty screens, up to 100 for these.
            let keyboard = try XCTUnwrap(frames.keyboardMotion, "the keyboard never went\n" + frames.log(["code"]))
            let push = try XCTUnwrap(frames.firstMove("code", sideways: true), "the push never started\n" + frames.log(["code"]))
            XCTAssertGreaterThanOrEqual(push, keyboard.lowerBound, "the push started before the keyboard went\n" + frames.log(["code"]))
            let after = frames.seconds(from: keyboard.lowerBound, to: push)
            print("SIGN-IN the push follows the keyboard by \(Int((after * 1000).rounded())) ms")
            SpeedLimit.atMost(after, 0.12, "the push came late after the keyboard\n" + frames.log(["code"]))
        } else {
            XCTAssertTrue(frames.keyboardStartsWith("code"), "the keyboard goes down with the push\n" + frames.log(["code"]))
        }
    }

    /// Create your profile saved: the server opens from it. Nothing pops
    /// back to Connecting on the way.
    func testAfterTheProfileNothingPopsBack() async throws {
        let origin = HappyCloud.server(named: "acme")
        let http = SignInHTTP()
        await http.answer("POST /v1/servers/s1/token", 200, #"{"access_token":"\#(accessToken(for: origin + "/"))","token_type":"Bearer","expires_in":3600}"#)
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":null,"methods":[]}"#)
        let (row, context, window, navigation) = try await listing(origin, http: http)
        row.tapped()
        _ = try await until { navigation.topViewController is CloudProfileViewController }
        try await settle(navigation)
        let profile = try XCTUnwrap(navigation.topViewController as? CloudProfileViewController)
        let connecting = try XCTUnwrap(navigation.viewControllers.first { $0 is CloudConnectingViewController })
        await http.answer("GET /v0/authentication", 200, #"{"authenticated":true,"userId":"u1","methods":[]}"#)
        let frames = CloudFrames(window: window, navigation: navigation, views: ["profile": { profile.view }])
        await frames.sample(seconds: 1.0) {
            profile.primary.tapped()
            _ = try? await until { !profile.primary.isLoading }
        }
        frames.attachStrip("profile-saved", to: self)
        print(frames.summary("profile-saved", []))
        XCTAssertFalse(frames.frames.contains { $0.top === connecting }, "never back on Connecting")
        XCTAssertEqual(context.account.agentConnections.accounts.count, 1, "the server is kept")
    }
}

/// `base`, its account's servers held at `gate`.
private struct GatedHTTP: HTTPTransport {
    let base: SignInHTTP
    let gate: AsyncGate
    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        if request.url.path == "/v1/servers" { await gate.wait() }
        return try await base.send(request)
    }
}

/// Holds a load until the test lets it go.
private actor AsyncGate {
    private var opened = false
    private var waiting: [CheckedContinuation<Void, Never>] = []
    func wait() async {
        if opened { return }
        await withCheckedContinuation { waiting.append($0) }
    }
    func open() {
        opened = true
        waiting.forEach { $0.resume() }
        waiting = []
    }
}
#endif
