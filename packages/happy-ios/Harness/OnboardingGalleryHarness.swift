#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import UIKit

/// The onboarding chat in one state, over an API and a step host played on
/// the phone (`-screen onboardingChat -scene <name>`), for pictures,
/// measurements and recordings of every bubble, card and input:
///
///     xcrun simctl launch <udid> com.slopus.happy.chat-harness -screen onboardingChat -scene card-teammates
///
/// `Scene.names` lists them. `OnboardingGalleryUITests` walks them all.
@MainActor
final class OnboardingGalleryHarness {
    private var screen: CloudOnboardingChatViewController?
    private let host = GalleryHost()

    init(window: UIWindow, arguments: [String]) {
        let name = OnboardingGallery.value("-scene", in: arguments) ?? "text"
        let scene = GalleryScene.named(name)
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/onboarding-gallery",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil, rnServerImport: { .confirmed(ServerConfig.defaultServerURL) })
        let context = AppContext(account: account, variant: .development, version: "onboarding-gallery")
        if let step = Self.step(name, context: context) {
            window.rootViewController = step
            return
        }
        let screen = CloudOnboardingChatViewController(context: context, api: GalleryChat(scene), store: .memory())
        self.screen = screen
        host.live = scene.live
        screen.hosts = { [host] _ in host }
        let navigation = UINavigationController(rootViewController: screen)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        window.rootViewController = navigation
        screen.show(server: GalleryChat.server, offersBack: arguments.contains("-back"))
        if let turned = scene.turned {
            Task { @MainActor [host] in
                try? await Task.sleep(for: .seconds(4))
                host.live = turned
                host.changed?()
            }
        }
        guard let typed = scene.typed else { return }
        Task { @MainActor in
            while screen.text.superview?.alpha != 1 { try? await Task.sleep(for: .milliseconds(50)) }
            try? await Task.sleep(for: .milliseconds(1500))
            screen.text.becomeFirstResponder()
            try? await Task.sleep(for: .milliseconds(900))
            screen.text.insertText(typed)
            guard scene.sends else { return }
            try? await Task.sleep(for: .milliseconds(500))
            _ = screen.text.delegate
            screen.text.insertText("")
            Self.press("cloud-chat-send", in: screen.view)
        }
    }

    /// The full-screen steps no other harness opens: `migration`,
    /// `migration-direct` and `scanner` (the simulator has no camera).
    private static func step(_ name: String, context: AppContext) -> UIViewController? {
        switch name {
        case "scanner":
            let scanner = QRScannerViewController()
            scanner.explanation = Strings.Scanner.explanation
            return scanner
        case "migration", "migration-direct":
            let step = DesktopMigrationViewController(context: context, path: name == "migration" ? .desktop : .agentConnection)
            let navigation = UINavigationController(rootViewController: UIViewController())
            navigation.pushViewController(step, animated: false)
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            return navigation
        default: return nil
        }
    }

    static func press(_ identifier: String, in root: UIView) {
        if root.accessibilityIdentifier == identifier, let control = root as? UIControl { return control.sendActions(for: .touchUpInside) }
        root.subviews.forEach { press(identifier, in: $0) }
    }
}

/// The steps as the scene says; nothing it is asked does anything.
@MainActor
private final class GalleryHost: SetupStepHost {
    var live: [String: SetupStepLive] = [:]
    var changed: (() -> Void)?
    func perform(_ action: SetupStepAction, on card: SetupStepCard, from screen: UIViewController) {
        guard action == .primary else { return }
        live[card.step, default: SetupStepLive()].phase = .working
        changed?()
    }
}

/// One state of the chat, and what comes once it is answered.
struct GalleryScene: Sendable {
    var items: [OnboardingChatItem] = []
    var status = OnboardingChatStatus.waiting
    var input = OnboardingChatInput.none
    var textOpen = false
    var live: [String: SetupStepLive] = [:]
    /// The live steps four seconds in: a card turning.
    var turned: [String: SetupStepLive]?
    /// Typed into the field once it shows, then sent.
    var typed: String?
    var sends = false
    /// What the agent says after an answer, or by itself after `status` is working.
    var next: [OnboardingChatItem] = []
    var nextInput = OnboardingChatInput.none
    /// Reads fail; answers fail.
    var unreadable = false
    var offline = false
    var face = true

    private static func agent(_ id: String, _ text: String, step: String? = nil, focus: String? = nil, _ attachments: [OnboardingChatAttachment] = []) -> OnboardingChatItem {
        OnboardingChatItem(id: id, role: .agent, text: text, offersStep: step, offersFocus: focus, attachments: attachments)
    }
    private static func user(_ id: String, _ text: String, to: String) -> OnboardingChatItem { OnboardingChatItem(id: id, role: .user, text: text, replyTo: to) }

    static let hello = agent("a1", "Hi, I’m **Happy**. I’ll set up your server with you: it takes about a minute.\n\nFirst, what’s your team or company called?")
    static let named = user("u1", "Acme", to: "a1")
    static let sizes = OnboardingChatInput.options([.init(id: "solo", label: "Just me"), .init(id: "small", label: "2–10 people"), .init(id: "large", label: "More than 10")])
    static let picture = OnboardingChatImage(.media(String(repeating: "a", count: 64)), mime: "image/png", width: 1200, height: 800)
    private static let face = OnboardingChatImage(.media(String(repeating: "b", count: 64)), mime: "image/png", width: 512, height: 512)
    private static func found(_ service: String, _ state: FoundSignIn.State) -> FoundSignIn {
        FoundSignIn(.init(computerId: "c1", computer: "Ann’s Mac", itemId: service, provider: service == "Claude" ? "claude-code" : "codex", service: service, plan: "max", kind: .oauth), state: state)
    }

    /// The gate and the plugin of each card.
    static let steps: [(name: String, step: String, focus: String?)] = [
        ("computer", "computer", nil), ("inference", "inference", nil), ("github", "plugins", "github"), ("gitlab", "plugins", "gitlab"), ("plugins", "plugins", nil),
        ("teammates", "teammates", nil), ("profile", "profile", nil), ("mobileApp", "mobileApp", nil), ("notifications", "notifications", nil),
        ("card", "paymentMethod", nil), ("credit", "payment", nil), ("other", "somethingNew", nil),
    ]
    static let states = ["working", "waiting", "done", "skipped", "continued"]

    static func card(_ name: String, state: String = "pending") -> GalleryScene {
        let step = steps.first { $0.name == name } ?? steps[0]
        let key = step.focus.map { step.step + ":" + $0 } ?? step.step
        var scene = GalleryScene()
        scene.items = [hello, named, agent("a2", "Next, one quick thing before we go on.", step: step.step, focus: step.focus)]
        scene.input = .step(id: step.step, focus: step.focus)
        var live = SetupStepLive()
        live.phase = switch state {
        case "working": .working
        case "waiting": .waiting
        case "done": .done("Connected Acme")
        case "skipped": .skipped
        default: .pending
        }
        if name == "credit" { live.price = Money(minor: 1000, currency: "usd") }
        scene.live = [key: live]
        if state == "continued" { scene.items.append(agent("a3", "Here it is again, whenever you’re ready.", step: step.step, focus: step.focus)) }
        return scene
    }

    static func named(_ name: String) -> GalleryScene {
        var scene = GalleryScene()
        let question = agent("a2", "Nice to meet *Acme*. How many people will use it?")
        if name.hasPrefix("card-") {
            let parts = name.dropFirst(5).split(separator: "-").map(String.init)
            var made = card(parts[0], state: parts.count > 1 ? parts[1] : "pending")
            if parts.count > 1, parts[1] == "found" {
                made.live["inference"]?.found = [found("Claude", .available), found("ChatGPT", .importing)]
            }
            if parts.count > 1, parts[1] == "turns" { made.turned = ["teammates": .init(phase: .done("Invited 2 people"))] }
            return made
        }
        switch name {
        case "working":
            (scene.items, scene.status) = ([hello, named], .working)
        case "text", "keyboard", "typed-long", "send-text":
            (scene.items, scene.input) = ([hello], .text(placeholder: "Your team’s name"))
            if name == "keyboard" { scene.typed = "Acme" }
            if name == "typed-long" { scene.typed = String(repeating: "We build tools for small teams who ship every day. ", count: 7) }
            if name == "send-text" { (scene.typed, scene.sends, scene.next, scene.nextInput) = ("Acme", true, [question], sizes) }
        case "options":
            (scene.items, scene.input, scene.next, scene.nextInput) = ([hello, named, question], sizes, [agent("a3", "Got it. What should we call you?")], .text(placeholder: "Your name"))
        case "options-long":
            (scene.items, scene.input) = ([hello, named, question], .options([
                .init(id: "a", label: "Just me"), .init(id: "b", label: "A small team that shares one server and a few agents between them"), .init(id: "c", label: "Not sure yet")]))
        case "options-many":
            (scene.items, scene.input) = ([hello, named, agent("a2", "What will your agents work on? Pick any.")], .options([
                .init(id: "a", label: "Code"), .init(id: "b", label: "Support"), .init(id: "c", label: "Research"), .init(id: "d", label: "Operations")], multiple: true))
        case "options-images":
            (scene.items, scene.input) = ([hello, named, agent("a2", "Pick a face for your Chief of Staff.")], .options([
                .init(id: "a", label: "Calm", image: face), .init(id: "b", label: "Bold", image: face), .init(id: "c", label: "Warm", image: face), .init(id: "d", label: "Try again")]))
        case "options-text":
            (scene.items, scene.input, scene.textOpen) = ([hello, named, question], sizes, true)
        case "theme":
            (scene.items, scene.input) = ([hello, named, agent("a2", "How should Happy look?")], .theme(OnboardingChatInput.Look.standard))
        case "attachments":
            (scene.items, scene.input) = ([hello, named, agent("a2", "Here’s what your team will see.", [
                .image(picture), .link(URL(string: "https://happy.engineering/docs")!, title: "How servers work"), .file(URL(string: "https://happy.engineering/guide.pdf")!, title: "Guide.pdf")])], sizes)
        case "run":
            (scene.items, scene.input) = ([hello, named, agent("a2", "Thanks."), question, user("u2", "2–10 people", to: "a2"), agent("a3", "Good size.")], .text(placeholder: "Anything else?"))
        case "complete":
            (scene.items, scene.status) = ([hello, named, agent("a2", "All set. Your server is **@acme**, with:\n\n- a shared feed for your team\n- agents that keep working with your laptop closed\n\nTap Complete to open it.", [
                .link(URL(string: "https://happy.engineering/terms")!, title: "Terms of use")])], .completable)
        case "tall":
            let long = Array(repeating: "Your server keeps everyone’s agents, files and conversations in one place, and they go on working with your laptop closed.", count: 7).joined(separator: "\n\n")
            (scene.items, scene.status, scene.next, scene.nextInput) = ([hello, named], .working, [agent("a2", long)], sizes)
        case "answer-tall":
            // A batch taller than the screen, there from the start, waiting on an option under it.
            let long = Array(repeating: "Your server keeps everyone’s agents, files and conversations in one place, and they go on working with your laptop closed.", count: 7).joined(separator: "\n\n")
            (scene.items, scene.input, scene.next, scene.nextInput) = ([hello, named, agent("a2", long)], sizes, [agent("a3", "Got it. What should we call you?")], .text(placeholder: "Your name"))
        case "arrive":
            (scene.items, scene.status, scene.next, scene.nextInput) = ([hello, named], .working, [question], sizes)
        case "arrive-card":
            (scene.items, scene.status, scene.next, scene.nextInput) = ([hello, named], .working, [agent("a2", "Next, one quick thing before we go on.", step: "teammates")], .step(id: "teammates", focus: nil))
        case "returning":
            for turn in 0..<6 { scene.items += [agent("q\(turn)", "Question \(turn + 1): what should your agents know about how you work?"), user("r\(turn)", "We ship small changes every day.", to: "q\(turn)")] }
            scene.items.append(question)
            scene.input = sizes
        case "unreadable": scene.unreadable = true
        case "reconnecting":
            (scene.items, scene.input, scene.typed, scene.sends, scene.offline) = ([hello], .text(placeholder: "Your team’s name"), "Acme", true, true)
        default: scene.items = [hello]
        }
        return scene
    }
}

/// The scene's chat: what it holds, and what comes after an answer.
private actor GalleryChat: OnboardingChatAPI {
    static let server = CloudServer(id: "gallery", name: "new-gallery", url: "", role: .owner, onboardingChatOpen: true)
    private let scene: GalleryScene
    private var items: [OnboardingChatItem]
    private var status: OnboardingChatStatus
    private var input: OnboardingChatInput
    private var began = false

    init(_ scene: GalleryScene) { (self.scene, items, status, input) = (scene, scene.items, scene.status, scene.input) }

    private var awaiting: String? { status == .waiting ? items.last { $0.role == .agent }?.id : nil }
    private func read(after: Int, answer: OnboardingChatAnswer? = nil) -> OnboardingChatRead {
        OnboardingChatRead(status: status, items: Array(items.dropFirst(after)), input: status == .waiting ? input : .none, awaiting: awaiting, server: Self.server,
                           cursor: String(items.count), answer: answer, textOpen: scene.textOpen, avatar: scene.face ? .happy : nil)
    }
    private func goOn(after seconds: Double) async {
        guard !scene.next.isEmpty else { return }
        try? await Task.sleep(for: .seconds(seconds))
        guard items.last?.id != scene.next.last?.id else { return }
        items += scene.next
        (status, input) = (.waiting, scene.nextInput)
    }

    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        if scene.unreadable { throw CloudAccountError.refused(status: 400, code: nil, message: nil) }
        if !began, status == .working {
            began = true
            Task { await goOn(after: 4) }
        }
        let after = cursor.flatMap(Int.init) ?? 0
        let was = status
        if wait > 0, cursor != nil {
            for _ in 0..<1200 where items.count <= after && status == was { try await Task.sleep(for: .milliseconds(50)) }
        }
        return read(after: after)
    }
    func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead {
        try await Task.sleep(for: .milliseconds(450))
        if scene.offline { throw URLError(.notConnectedToInternet) }
        var item = OnboardingChatItem(id: "sent\(items.count)", role: .user, text: reply.text, replyTo: replyTo)
        if case .option(let option) = reply { item.optionId = option.id }
        if case .installed(let step) = reply { item.step = .init(id: step, outcome: .done) }
        items.append(item)
        (status, input) = (.working, .none)
        Task { await goOn(after: 2) }
        return read(after: 0, answer: .init(replyTo: replyTo, outcome: .accepted, item: item))
    }
    func createOnboardingChat(idempotencyKey: String) async throws -> CloudServer { Self.server }
    func completeOnboardingChat(_ server: String) async throws -> CloudServer { throw CloudAccountError.invalidResponse }
    func onboardingChatMedia(_ server: String, digest: String) async throws -> Data {
        let size = digest.hasPrefix("a") ? CGSize(width: 1200, height: 800) : CGSize(width: 512, height: 512)
        return await MainActor.run {
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            return UIGraphicsImageRenderer(size: size, format: format).pngData { context in
                UIColor(red: 0.45, green: 0.62, blue: 0.9, alpha: 1).setFill()
                context.fill(CGRect(origin: .zero, size: size))
                UIColor(red: 1, green: 0.85, blue: 0.5, alpha: 1).setFill()
                context.cgContext.fillEllipse(in: CGRect(x: size.width * 0.3, y: size.height * 0.25, width: size.height * 0.5, height: size.height * 0.5))
            }
        }
    }
}

/// Any screen of the harness in a look and a text size, with what it drew
/// written down: `-galleryDark`, `-galleryText AX2`, `-galleryHeight 560`
/// (a window that short);  `-dumpFrames <path>`
/// writes the frames of what shows once asked (`<path>.go` appears);
/// `-traceMotion <path>` a line for each display frame of what moves, from launch.
@MainActor
enum OnboardingGallery {
    private static var trace: Trace?

    nonisolated static func value(_ flag: String, in arguments: [String]) -> String? {
        arguments.firstIndex(of: flag).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
    }

    static func prepare(_ window: UIWindow, _ arguments: [String]) {
        if arguments.contains("-galleryDark") { window.overrideUserInterfaceStyle = .dark }
        if value("-galleryText", in: arguments) != nil { window.traitOverrides.preferredContentSizeCategory = .accessibilityLarge }
        if let height = value("-galleryHeight", in: arguments).flatMap(Double.init) { window.frame.size.height = height }
        if let path = value("-dumpFrames", in: arguments) {
            Task { @MainActor in
                let go = path + ".go"
                while !FileManager.default.fileExists(atPath: go) { try? await Task.sleep(for: .milliseconds(50)) }
                var lines: [String] = ["window\t\t\(text(window.bounds))\t1\t\(window.safeAreaInsets.top),\(window.safeAreaInsets.bottom)\t"]
                walk(window, in: window, depth: 0, into: &lines)
                try? lines.joined(separator: "\n").write(toFile: path, atomically: true, encoding: .utf8)
                try? FileManager.default.removeItem(atPath: go)
            }
        }
        if let path = value("-traceMotion", in: arguments) { trace = Trace(window: window, path: path) }
    }

    /// class, identifier, frame in the window, alpha, corner radius, words.
    private static func walk(_ view: UIView, in window: UIWindow, depth: Int, into lines: inout [String]) {
        guard !view.isHidden, view.alpha > 0.01 else { return }
        let kind = String(describing: type(of: view))
        let words = (view as? UILabel)?.text ?? (view as? UITextView)?.text ?? ""
        if depth > 0 {
            lines.append(String(repeating: " ", count: depth) + "\(kind)\t\(view.accessibilityIdentifier ?? "")\t\(text(view.convert(view.bounds, to: window)))\t\(view.alpha)\t\(radii(view))\t\(words.replacingOccurrences(of: "\n", with: "⏎").prefix(60))")
        }
        guard !kind.hasPrefix("_UI"), !kind.hasPrefix("Grain"), !kind.contains("BackdropView") else { return }
        view.subviews.forEach { walk($0, in: window, depth: depth + 1, into: &lines) }
    }

    /// One number where the corners are alike, else top left, top right, bottom left, bottom right.
    private static func radii(_ view: UIView) -> String {
        guard view.layer.cornerRadius == 0 else { return "\(view.layer.cornerRadius)" }
        let all = [UIRectCorner.topLeft, .topRight, .bottomLeft, .bottomRight].map { Double(view.effectiveRadius(corner: $0)) }
        return Set(all).count == 1 ? "\(all[0])" : all.map { "\($0)" }.joined(separator: "/")
    }

    fileprivate static func text(_ r: CGRect) -> String { [r.minX, r.minY, r.width, r.height].map { String(format: "%.1f", $0) }.joined(separator: ",") }

    @MainActor
    private final class Trace: NSObject {
        private let window: UIWindow
        private let file: FileHandle?
        private var start: CFTimeInterval?
        private var last: [String: String] = [:]

        init(window: UIWindow, path: String) {
            self.window = window
            FileManager.default.createFile(atPath: path, contents: nil)
            file = FileHandle(forWritingAtPath: path)
            super.init()
            CADisplayLink(target: self, selector: #selector(tick(_:))).add(to: .main, forMode: .common)
        }

        @objc private func tick(_ link: CADisplayLink) {
            let start = start ?? link.timestamp
            self.start = start
            var out = ""
            visit(window) { view, name in
                let shown = view.layer.presentation() ?? view.layer
                var said = OnboardingGallery.text(shown.frame) + String(format: "\t%.3f", shown.opacity)
                if view is UIScrollView { said = String(format: "offset %.1f", shown.bounds.minY) }
                guard last[name] != said else { return }
                last[name] = said
                out += "\(Int(((link.timestamp - start) * 1000).rounded()))\t\(name)\t\(said)\n"
            }
            if !out.isEmpty { file?.write(Data(out.utf8)) }
        }

        private func visit(_ view: UIView, _ say: (UIView, String) -> Void) {
            if let name = view.accessibilityIdentifier, name.hasPrefix("cloud-chat") || name.hasPrefix("setup-step") { say(view, name) }
            view.subviews.forEach { visit($0, say) }
        }
    }
}
#endif
