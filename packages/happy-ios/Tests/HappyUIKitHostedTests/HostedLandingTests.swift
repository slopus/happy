#if canImport(UIKit)
import Foundation
@testable import HappyCore
import HappyDrawing
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// Every frame between a tap (or a launch) and where somebody ends up: the
/// stack, and what each of its screens on the window says.
@MainActor
private final class LandingFrames: NSObject {
    struct Frame {
        var time: CFTimeInterval
        var stack: [UIViewController]
        /// Each screen in the window, by its place in memory: its words and its buttons, in order.
        var said: [ObjectIdentifier: [String]]
        /// What the test asks of the frame: whether what was tapped spins.
        var spins: Bool
        var tappedShows: Bool
        /// The transition under way, if any.
        var transition: ObjectIdentifier?
    }

    private let shell: ShellViewController
    private let tapped: UIViewController?
    private let isSpinning: () -> Bool
    private var link: CADisplayLink?
    private(set) var frames: [Frame] = []

    init(_ shell: ShellViewController, tapped: UIViewController? = nil, isSpinning: @escaping () -> Bool = { false }) {
        self.shell = shell
        self.tapped = tapped
        self.isSpinning = isSpinning
        super.init()
        let link = CADisplayLink(target: self, selector: #selector(tick))
        link.add(to: .main, forMode: .common)
        self.link = link
        tick()
    }

    func stop() {
        tick()
        link?.invalidate()
        link = nil
    }

    @objc private func tick() {
        let stack = shell.stack
        // The screen that is going has left the stack already and is still drawn.
        let drawn = (stack + [tapped].compactMap { $0 }).filter { $0.viewIfLoaded?.window != nil }
        frames.append(Frame(time: CACurrentMediaTime(), stack: stack,
                            said: Dictionary(drawn.map { (ObjectIdentifier($0), Self.words($0.view)) }) { first, _ in first },
                            spins: isSpinning(), tappedShows: tapped?.viewIfLoaded?.window != nil,
                            transition: shell.stackTransition.map { ObjectIdentifier($0 as AnyObject) }))
    }

    static func words(_ view: UIView) -> [String] {
        guard !view.isHidden else { return [] }
        if let button = view as? RoundButton { return ["[\(button.title)\(button.glass == nil ? "" : ", glass")]"] }
        if let label = view as? StyledLabel { return [label.string] }
        if let button = view as? UIButton { return [button.configuration?.title ?? ""] }
        let words = view.subviews.flatMap(words)
        // A row whose picture is still to come says so: one that comes a frame late is a change.
        guard let row = view as? CloudServerRow, row.picture.image === AvatarPlaceholderImages.pending(side: row.pictureSide) else { return words }
        return words + ["no picture"]
    }

    /// The stacks there were, each once.
    var stacks: [[UIViewController]] {
        frames.reduce(into: []) { stacks, frame in if stacks.last != frame.stack { stacks.append(frame.stack) } }
    }

    /// The screen on top, each once.
    var tops: [UIViewController?] {
        frames.reduce(into: []) { tops, frame in if tops.isEmpty || tops.last! !== frame.stack.last { tops.append(frame.stack.last) } }
    }

    /// How often a transition started.
    var transitions: Int {
        zip([nil] + frames.map(\.transition), frames.map(\.transition)).count { was, now in now != nil && was != now }
    }

    /// Every screen drawn, whenever.
    var drawn: Set<ObjectIdentifier> { Set(frames.flatMap(\.said.keys)) }

    /// The stack goes from its first to its last in one move: one other
    /// screen on top, in one transition (none for a launch), and nothing
    /// drawn but what was there and where it ends. As UIKit starts the
    /// transition it keeps the old screen under the new one in
    /// `viewControllers` for a frame; no third screen may ever be in it.
    func movesOnce(launch: Bool = false) -> Bool {
        guard let before = stacks.first, let after = stacks.last, let top = after.last else { return false }
        let ends = Set((before + after).map(ObjectIdentifier.init))
        return tops.count == 2 && transitions == (launch ? 0 : 1) && drawn.isSubset(of: Set([before.last, top].compactMap { $0.map(ObjectIdentifier.init) }))
            && stacks.allSatisfy { ends.isSuperset(of: $0.map(ObjectIdentifier.init)) } && frames.count { $0.stack != before && $0.stack != after } <= 2
    }

    /// Everything `screen` was seen to say, each once.
    func said(by screen: UIViewController) -> [[String]] {
        frames.compactMap { $0.said[ObjectIdentifier(screen)] }.reduce(into: []) { all, words in if all.last != words { all.append(words) } }
    }

    /// From the first frame to the one that has the last stack.
    var wait: CFTimeInterval {
        guard let first = frames.first, let last = frames.first(where: { $0.stack == stacks.last }) else { return 0 }
        return last.time - first.time
    }

    var log: String { stacks.map { $0.map { String(describing: type(of: $0)) }.joined(separator: " > ") }.joined(separator: " | ") }
}

/// Where a sign-in and a launch end (`Landing`): the lists read first, then
/// one change of the stack, straight to the final screen as it stays, with
/// what was tapped spinning until it has gone. Each with a list that answers
/// at once and one that takes 1.5 s.
@MainActor
final class HostedLandingTests: DirectoryTestCase {
    private enum Pace: String, CaseIterable {
        case fast, slow
        var delay: Duration { self == .fast ? .zero : .milliseconds(1500) }
    }

    /// Between two of these the simulator's screen is recorded, where
    /// `HAPPY_RECORD_DIR` is set: whoever watches takes `<name>.start` away
    /// once it records, and `<name>.stop` once it has stopped.
    private func recorded(_ name: String, _ body: () async throws -> Void) async throws {
        guard let dir = ProcessInfo.processInfo.environment["HAPPY_RECORD_DIR"] else { return try await body() }
        func signal(_ what: String) async throws {
            let file = "\(dir)/\(name).\(what)"
            XCTAssertTrue(FileManager.default.createFile(atPath: file, contents: nil))
            try await wait(timeout: .seconds(30)) { !FileManager.default.fileExists(atPath: file) }
        }
        try await signal("start")
        try await Task.sleep(for: .milliseconds(500))
        try await body()
        try await Task.sleep(for: .seconds(1))
        try await signal("stop")
    }

    /// `frames` went from one stack to one other, and the last is where
    /// `servers` belong, alone and complete from the first frame it is seen.
    private func check(_ frames: LandingFrames, _ shell: ShellViewController, servers: Bool, pace: Pace, launch: Bool = false, _ what: String,
                       file: StaticString = #filePath, line: UInt = #line) throws {
        XCTAssertTrue(frames.movesOnce(launch: launch), "\(what): one move: \(frames.log), \(frames.transitions) transitions, \(frames.drawn.count) screens drawn", file: file, line: line)
        XCTAssertEqual(shell.stack.count, 1, "\(what): nothing to go Back to", file: file, line: line)
        let screen = try XCTUnwrap(shell.topViewController, file: file, line: line)
        XCTAssertEqual(screen is ServersViewController, servers, "\(what): \(frames.log)", file: file, line: line)
        XCTAssertEqual(screen is ConnectViewController, !servers, "\(what): \(frames.log)", file: file, line: line)
        let said = frames.said(by: screen)
        XCTAssertEqual(said.count, 1, "\(what): it says the same from its first frame on: \(said)", file: file, line: line)
        let buttons = said.first?.filter { $0.hasPrefix("[") }
        let device = UIDevice.current.userInterfaceIdiom == .phone ? "phone" : "device"
        XCTAssertEqual(buttons, servers ? ["[Create from computer]", "[Create from this \(device), glass]"] : ["[Scan QR code]", "[Continue on mobile, glass]"], what, file: file, line: line)
        if servers {
            XCTAssertEqual((screen as? ServersViewController)?.sections.first?.rows.count, launch ? 5 : 2, what, file: file, line: line)
            XCTAssertEqual(said.first?.contains("Studio"), true, "\(what): filled in", file: file, line: line)
        }
        if pace == .slow { XCTAssertGreaterThanOrEqual(frames.wait, 1.4, "\(what): the list was waited for", file: file, line: line) }
        print("LANDING \(what): \(frames.frames.count) frames, \(frames.log), \(frames.transitions) transitions, after \(String(format: "%.2f", frames.wait)) s")
    }

    /// The screen that was tapped: every word and button as it was until it
    /// has gone, and its button spinning all that time.
    private func checkTapped(_ frames: LandingFrames, _ screen: UIViewController, _ what: String, file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual(frames.said(by: screen).count, 1, "\(what): nothing on it changed: \(frames.said(by: screen))", file: file, line: line)
        // The tap's own frame may come before the spinner's.
        let still = frames.frames.dropFirst(2).filter { $0.tappedShows && !$0.spins }
        XCTAssertTrue(still.isEmpty, "\(what): \(still.count) frames without its spinner", file: file, line: line)
    }

    private func start(_ api: DirectoryAPI, _ variant: WelcomeVariant) async throws -> (AppContext, ShellViewController, UIWindow, CloudWelcomeViewController) {
        let (context, shell, window) = try await launch(api, saved: [], variant: variant)
        if variant == .computerFirst {
            try XCTUnwrap(shell.topViewController as? StartViewController).goOn()
            try await wait { shell.topViewController is ConnectViewController && shell.stackTransition == nil }
            try XCTUnwrap(shell.topViewController as? ConnectViewController).secondary.tapped()
            try await wait { shell.topViewController is CloudWelcomeViewController && shell.stackTransition == nil }
        }
        let welcome = try XCTUnwrap(shell.topViewController as? CloudWelcomeViewController)
        XCTAssertEqual(welcome.isFirst, variant == .loginFirst)
        welcome.http = api
        return (context, shell, window, welcome)
    }

    /// Apple's, Google's and GitHub's end the same way: here GitHub's button
    /// with the account it would come back with.
    private func signsIn(_ variant: WelcomeVariant) async throws {
        for servers in [true, false] {
            for pace in Pace.allCases {
                let what = "\(variant == .computerFirst ? "a" : "b")-sign-in-\(servers ? "servers" : "none")-\(pace.rawValue)"
                let api = DirectoryAPI()
                if !servers { await api.answer("maya", .empty) }
                await api.take(pace.delay)
                let (_, shell, window, welcome) = try await start(api, variant)
                try await recorded(what) {
                    let frames = LandingFrames(shell, tapped: welcome) { welcome.github.isBusy }
                    await welcome.signIn(with: .github) { self.session("maya", api) }
                    try await wait { shell.topViewController !== welcome && shell.stackTransition == nil && welcome.viewIfLoaded?.window == nil }
                    // Anything late would show by now.
                    try await Task.sleep(for: .milliseconds(700))
                    frames.stop()
                    try check(frames, shell, servers: servers, pace: pace, what)
                    checkTapped(frames, welcome, what)
                }
                window.isHidden = true
            }
        }
    }

    func testASignInAfterTheSlidesMovesOnce() async throws { try await signsIn(.computerFirst) }

    func testASignInOnTheFirstScreenMovesOnce() async throws { try await signsIn(.loginFirst) }

    /// The email's code: Verify spins on the code's step, the keyboard up,
    /// until the one move over the address and the sign-in both.
    func testAnEmailSignInMovesOnce() async throws {
        for variant in WelcomeVariant.allCases {
            for servers in [true, false] {
                for pace in Pace.allCases {
                    let what = "\(variant == .computerFirst ? "a" : "b")-email-\(servers ? "servers" : "none")-\(pace.rawValue)"
                    let api = DirectoryAPI()
                    if !servers { await api.answer("maya", .empty) }
                    await api.take(pace.delay)
                    let (_, shell, window, welcome) = try await start(api, variant)
                    welcome.email.tapped()
                    try await wait { shell.topViewController is CloudEmailViewController && shell.stackTransition == nil }
                    let address = try XCTUnwrap(shell.topViewController as? CloudEmailViewController)
                    address.field.text.text = "maya@example.org"
                    address.edited()
                    address.primary.tapped()
                    try await wait { shell.topViewController is CloudEmailCodeViewController && shell.stackTransition == nil }
                    let code = try XCTUnwrap(shell.topViewController as? CloudEmailCodeViewController)
                    try await recorded(what) {
                        code.field.text.text = "123456"
                        code.edited()
                        let frames = LandingFrames(shell, tapped: code) { code.primary.isLoading }
                        try await wait { shell.topViewController !== code && shell.stackTransition == nil && code.viewIfLoaded?.window == nil }
                        try await Task.sleep(for: .milliseconds(700))
                        frames.stop()
                        try check(frames, shell, servers: servers, pace: pace, what)
                        // Resend code counts down meanwhile; every other word stays.
                        XCTAssertEqual(Set(frames.said(by: code).map { $0.filter { !$0.contains("Resend") } }).count, 1, what)
                        let still = frames.frames.dropFirst(2).filter { $0.tappedShows && !$0.spins }
                        XCTAssertTrue(still.isEmpty, "\(what): \(still.count) frames without Verify's spinner")
                    }
                    window.isHidden = true
                }
            }
        }
    }

    /// A launch signed in with no server open: nothing in the window until
    /// the list has answered, then the one screen.
    func testALaunchShowsOneScreen() async throws {
        for servers in [true, false] {
            for pace in Pace.allCases {
                let what = "relaunch-\(servers ? "servers" : "none")-\(pace.rawValue)"
                let api = DirectoryAPI()
                // Servers whose pictures no test before this has drawn.
                await api.answer("maya", servers ? .long : .empty)
                await api.take(pace.delay)
                var frames: LandingFrames?
                let (_, shell, window) = try await launch(api, saved: ["maya"]) { _, shell in frames = LandingFrames(shell) }
                try await Task.sleep(for: .milliseconds(700))
                let seen = try XCTUnwrap(frames)
                seen.stop()
                XCTAssertEqual(seen.stacks.first, [], "\(what): the launch screen is held")
                try check(seen, shell, servers: servers, pace: pace, launch: true, what)
                window.isHidden = true
            }
        }
    }

    /// A list later than the launch waits for: Your servers with Try Again,
    /// and when it says there are none, that in the card and no other screen.
    func testAnAnswerAfterTheLimitNeverChangesTheScreen() async throws {
        let still = Landing.still
        Landing.still = .milliseconds(300)
        defer { Landing.still = still }
        let api = DirectoryAPI()
        await api.answer("maya", .empty)
        await api.take(.milliseconds(1500))
        var frames: LandingFrames?
        let (_, shell, _) = try await launch(api, saved: ["maya"]) { _, shell in frames = LandingFrames(shell) }
        let servers = try XCTUnwrap(shell.topViewController as? ServersViewController)
        XCTAssertEqual(servers.sections.first?.status.accessibilityIdentifier, "cloud-group-retry")
        try await wait { servers.isEmpty }
        try await Task.sleep(for: .milliseconds(500))
        let seen = try XCTUnwrap(frames)
        seen.stop()
        XCTAssertTrue(seen.movesOnce(launch: true), seen.log)
        XCTAssertTrue(shell.stack == [servers])
        XCTAssertEqual(servers.sections.first?.status.configuration?.title, "No servers yet")
    }

    /// The development and preview builds' switch: ⋯ on either first screen
    /// and on the screens after them goes to the other, there and at the
    /// next launch, and Settings' row shows the first screen over a home
    /// with Close. A production build has neither.
    func testTheTestBuildsSwitchBetweenTheTwo() async throws {
        func welcomes(_ context: AppContext, _ screen: UIViewController) -> UIMenu? {
            StartMenu.items(context: context, from: screen, busy: false) { _ in }.compactMap { ($0 as? UIMenu)?.children.compactMap { $0 as? UIMenu }.first { $0.title == "First screen (test)" } }.first
        }
        let api = DirectoryAPI()
        let (production, live, first) = try await launch(api, saved: [])
        XCTAssertNil(welcomes(production, try XCTUnwrap(live.topViewController)))
        AccountAdding.firstScreen(context: production, from: try XCTUnwrap(live.topViewController))
        XCTAssertNil(first.rootViewController?.presentedViewController)
        first.isHidden = true
        for build in [AppVariant.development, .preview] {
            let (context, shell, window) = try await launch(api, saved: [], build: build)
            func choose(_ index: Int) async throws {
                let menu = try XCTUnwrap(welcomes(context, try XCTUnwrap(shell.topViewController)))
                XCTAssertEqual(menu.children.map(\.title), ["A: computer first", "B: login first"])
                try XCTUnwrap(menu.children[index] as? UIAction).performWithSender(nil, target: nil)
                try await wait { index == 0 ? shell.topViewController is StartViewController : (shell.topViewController as? CloudWelcomeViewController)?.isFirst == true }
                XCTAssertEqual(shell.stack.count, 1)
            }
            XCTAssertTrue(shell.topViewController is StartViewController)
            try await choose(1)
            XCTAssertEqual(context.welcome.kept, .loginFirst)
            // Kept for the next launch, which reads it afresh.
            let again = AppContext(account: context.account, variant: build, version: "test")
            XCTAssertEqual(again.welcome.kept, .loginFirst)
            try await choose(0)
            try XCTUnwrap(shell.topViewController as? StartViewController).goOn()
            try await wait { shell.topViewController is ConnectViewController && shell.stackTransition == nil }
            try await choose(1)
            AccountAdding.firstScreen(context: context, from: try XCTUnwrap(shell.topViewController))
            try await wait { (window.rootViewController?.presentedViewController as? CloudNavigationController)?.isBeingPresented == false }
            let sheet = try XCTUnwrap(window.rootViewController?.presentedViewController as? CloudNavigationController)
            XCTAssertEqual((sheet.topViewController as? CloudWelcomeViewController)?.isFirst, true)
            XCTAssertEqual(sheet.topViewController?.navigationItem.leftBarButtonItem?.accessibilityIdentifier, "cloud-close")
            window.isHidden = true
        }
    }

    /// Back while the sign-in's button spins: signed in all the same, so
    /// the screen it went back to leads on, once.
    func testBackWhileItSpinsStillGoesOn() async throws {
        let api = DirectoryAPI()
        let (context, shell, _, welcome) = try await start(api, .computerFirst)
        await api.answer("maya", .paused)
        let signing = Task { await welcome.signIn(with: .github) { self.session("maya", api) } }
        try await wait { await !api.reads.isEmpty }
        shell.topViewController?.navigationController?.popViewController(animated: true)
        try await wait { shell.topViewController is ConnectViewController && shell.stackTransition == nil }
        let frames = LandingFrames(shell)
        await api.answer("maya", .normal)
        await api.resume()
        try await wait { shell.topViewController is ServersViewController && shell.stackTransition == nil }
        await signing.value
        try await Task.sleep(for: .milliseconds(300))
        frames.stop()
        XCTAssertTrue(frames.movesOnce(), "\(frames.log), \(frames.transitions) transitions")
        XCTAssertEqual(shell.stack.count, 1)
        XCTAssertEqual(context.account.cloudDirectory?.entries.count, 1)
    }

    private func open(_ link: String, file: StaticString = #filePath, line: UInt = #line) throws {
        XCTAssertEqual(coordinator?.open(try XCTUnwrap(URL(string: link))), true, link, file: file, line: line)
    }

    /// Launched by a link to the account's servers, or to one that isn't on
    /// this phone: the launch's own lists answer it. Where they came too
    /// late, a second read that says there are none moves nobody.
    func testALaunchFromAServersLinkDecidesOnce() async throws {
        let still = Landing.still
        Landing.still = .milliseconds(300)
        defer { Landing.still = still }
        for link in ["happy://cloud/servers", "happy://cloud/servers/elsewhere"] {
            let api = DirectoryAPI()
            await api.answer("maya", .paused)
            var frames: LandingFrames?
            let (_, shell, window) = try await launch(api, saved: ["maya"]) { _, shell in
                frames = LandingFrames(shell)
                try self.open(link)
                try await self.wait { await api.reads.count == 1 }
                await api.answer("maya", .empty)
            }
            // The card asks again by itself, and says so in place.
            try await wait { (shell.topViewController as? ServersViewController)?.isEmpty != false }
            try await Task.sleep(for: .milliseconds(900))
            let seen = try XCTUnwrap(frames)
            seen.stop()
            XCTAssertTrue(seen.movesOnce(launch: true), "\(link): \(seen.log), \(seen.transitions) transitions")
            XCTAssertTrue(shell.topViewController is ServersViewController, "\(link): \(seen.log)")
            let reads = await api.reads.count
            XCTAssertEqual(reads, 2, "\(link): the launch's, and the card's own")
            await api.resume()
            window.isHidden = true
        }
        // Signed out nothing has answered it: the sign-in.
        for variant in WelcomeVariant.allCases {
            let (_, shell, window) = try await launch(DirectoryAPI(), saved: [], variant: variant) { _, _ in try self.open("happy://cloud/servers") }
            do {
                try await wait { shell.topViewController is CloudWelcomeViewController && shell.stackTransition == nil }
            } catch {
                XCTFail("\(variant): no sign-in. stack \(shell.stack), expanded \(shell.isExpanded), phone \(shell.phone.viewControllers), main \(shell.main.viewControllers), transition \(String(describing: shell.stackTransition)), over \(String(describing: shell.presentedViewController))")
                throw error
            }
            window.isHidden = true
        }
    }

    /// A servers link whose list comes slowly, and what happens meanwhile:
    /// whatever was opened stays, and a newer link has the last word.
    func testASlowServersLinkMovesNothingOpenedAfterIt() async throws {
        let inviteHTTP = CloudScreens.inviteHTTP
        defer { CloudScreens.inviteHTTP = inviteHTTP }
        enum Opened: CaseIterable { case nothing, invite, computer, scanner, newerLink }
        for opened in Opened.allCases {
            let api = DirectoryAPI()
            CloudScreens.inviteHTTP = api
            if opened != .computer { await api.answer("maya", .empty) }
            let (_, shell, window) = try await launch(api, saved: ["maya"])
            let root = try XCTUnwrap(shell.topViewController)
            // Its answer, once it comes: the account has servers.
            await api.answer("maya", .paused)
            let reads = await api.reads.count
            try open("happy://cloud/servers")
            try await wait { await api.reads.count == reads + 1 }
            await api.answer("maya", .empty)
            func presented() -> UIViewController? { window.rootViewController?.presentedViewController }
            switch opened {
            case .nothing: break
            case .invite:
                try open("https://acme.\(HappyCloud.web)/join#" + String(repeating: "A", count: 43))
                try await wait { shell.topViewController is CloudInviteViewController && shell.stackTransition == nil }
            case .computer:
                try XCTUnwrap(root as? ServersViewController).primary.tapped()
                try await wait { shell.topViewController is ConnectViewController && shell.stackTransition == nil }
            case .scanner:
                try XCTUnwrap(root as? ConnectViewController).primary.tapped()
                try await wait { (presented() as? QRScannerViewController)?.isBeingPresented == false }
            case .newerLink:
                try open("happy://cloud/servers")
                try await wait { await api.reads.count == reads + 2 }
                try await Task.sleep(for: .milliseconds(300))
            }
            let stack = shell.stack, over = presented()
            await api.resume()
            if opened == .nothing {
                try await wait { shell.topViewController is ServersViewController && shell.stackTransition == nil }
            } else {
                // Longer than a move waits for a sheet to go.
                try await Task.sleep(for: .milliseconds(2600))
                XCTAssertEqual(shell.stack, stack, "\(opened)")
                XCTAssertTrue(presented() === over, "\(opened)")
            }
            window.isHidden = true
        }
    }

    /// Add, or a servers link, over an open home whose list comes slowly:
    /// what happens meanwhile stays, and with nothing presented nobody is
    /// adding an account. Two links are one Add, the newer one's.
    func testASlowAddOverAnOpenHomePresentsOverNothingElse() async throws {
        enum Meanwhile: CaseIterable { case nothing, alert, pushed, newerLink, otherLink }
        let api = DirectoryAPI()
        let (context, shell, window) = try await launch(api, saved: ["maya"])
        let home = try await openServer(context, shell).home
        func presented() -> UIViewController? { window.rootViewController?.presentedViewController }
        for link in [false, true] {
            for meanwhile in Meanwhile.allCases {
                let what = "\(link ? "link" : "Add"), \(meanwhile)"
                await api.answer("maya", .paused)
                let reads = await api.reads.count
                if link { try open("happy://cloud/servers") } else { AccountAdding.connect(context: context, from: home) }
                try await wait { await api.reads.count == reads + 1 }
                switch meanwhile {
                case .nothing: break
                case .alert: home.present(UIAlertController(title: "Other", message: nil, preferredStyle: .alert), animated: false)
                case .pushed: shell.topViewController?.navigationController?.pushViewController(UIViewController(), animated: false)
                case .newerLink:
                    try open("happy://cloud/servers")
                    try await wait { await api.reads.count == reads + 2 }
                case .otherLink: try open("https://elsewhere.\(HappyCloud.web)/artifacts/a1")
                }
                try await Task.sleep(for: .milliseconds(300))
                let over = presented()
                await api.answer("maya", .normal)
                await api.resume()
                // Longer than it waits for a menu to go.
                try await Task.sleep(for: .milliseconds(2600))
                // Beside the sidebar a screen pushed in the main panel leaves
                // home where it was, still on screen: its Add opens over them.
                // A link opens over the panel's screen, which is gone from view.
                let adds = meanwhile == .nothing || meanwhile == .newerLink || (meanwhile == .pushed && !link && shell.isExpanded)
                XCTAssertEqual(presented() is CloudNavigationController, adds, "\(what): \(String(describing: presented()))")
                if !adds { XCTAssertTrue(presented() === over, what) }
                XCTAssertEqual(context.account.isAddingAccount, adds, what)
                context.account.cancelAddingAccount()
                window.rootViewController?.dismiss(animated: false)
                shell.topViewController?.navigationController?.popToRootViewController(animated: false)
                try await wait { presented() == nil && home.viewIfLoaded?.window != nil && shell.stackTransition == nil }
            }
        }
    }

    /// Signed out of the open server, the old home stays while the lists
    /// are read. A link that comes then opens over the new root and stays;
    /// Add on the old home presents nothing.
    func testALinkWhileTheRootIsDecidedAgainWaitsForIt() async throws {
        let inviteHTTP = CloudScreens.inviteHTTP
        defer { CloudScreens.inviteHTTP = inviteHTTP }
        enum Comes: CaseIterable { case invite, servers, instance, code, add }
        for comes in Comes.allCases {
            let api = DirectoryAPI()
            CloudScreens.inviteHTTP = api
            await api.answer("maya", .empty)
            let (context, shell, window) = try await launch(api, saved: ["maya"])
            let (id, home) = try await openServer(context, shell)
            func presented() -> UIViewController? { window.rootViewController?.presentedViewController }
            await api.answer("maya", .paused)
            let reads = await api.reads.count
            try await context.account.signOut(accountID: id)
            try await wait { await api.reads.count == reads + 1 }
            XCTAssertTrue(shell.stack == [home], "\(comes): the old home, while the new root is decided")
            await api.answer("maya", .empty)
            switch comes {
            case .invite: try open("https://acme.\(HappyCloud.web)/join#" + String(repeating: "A", count: 43))
            case .servers: try open("happy://cloud/servers")
            case .instance: try open("https://elsewhere.\(HappyCloud.web)/artifacts/a1")
            case .code: try open(PhonePairingLink.prefix + CanonicalBase64URL.encode(Data(repeating: 4, count: 32)))
            case .add: AccountAdding.connect(context: context, from: home)
            }
            for _ in 0..<40 {
                XCTAssertTrue(presented() == nil && shell.stack == [home], "\(comes): opened over the home that is going")
                try await Task.sleep(for: .milliseconds(20))
            }
            // A paused list has the account's servers. A servers link has it
            // read once more, and by then there are none.
            await api.resume()
            try await wait { comes == .servers ? shell.stack.first is ConnectViewController : shell.stack.first is ServersViewController }
            try await Task.sleep(for: .seconds(1))
            switch comes {
            case .invite:
                XCTAssertTrue(shell.topViewController is CloudInviteViewController, "\(shell.stack)")
                XCTAssertEqual(shell.stack.count, 2)
            case .servers, .add:
                XCTAssertEqual(shell.stack.count, 1, "\(comes)")
                XCTAssertNil(presented(), "\(comes)")
            case .instance: XCTAssertTrue(presented() is UIAlertController, "\(String(describing: presented()))")
            case .code: XCTAssertTrue((presented() as? UINavigationController)?.topViewController is PhonePairingViewController, "\(String(describing: presented()))")
            }
            XCTAssertFalse(context.account.isAddingAccount, "\(comes)")
            window.isHidden = true
        }
    }

    /// A servers link that comes while a root's lists are being read, by when
    /// one account has said it has none and then joined a server: they are
    /// read once more, and that server is on the root as it comes in. One
    /// that comes during that second read (`again`), the server joined since
    /// it was answered too, isn't lost: the root isn't held for a third
    /// read, and the link opens over it as any later one does.
    func testAServersLinkDuringTheReadsIsAnsweredByNewerOnes() async throws {
        for afterSignOut in [false, true] {
            for link in ["happy://cloud/servers", "happy://cloud/servers/elsewhere"] {
                for again in [false, true] {
                    let what = "\(link), \(afterSignOut ? "signed out of the open server" : "launch")\(again ? ", and again" : "")"
                    let api = DirectoryAPI()
                    await api.answer("maya", .empty)
                    await api.answer("river", afterSignOut ? .empty : .pausedEmpty)
                    var frames: LandingFrames?, first = 0
                    func joinsMeanwhile(_ shell: ShellViewController, after reads: Int) async throws {
                        (frames, first) = (LandingFrames(shell), reads)
                        try await wait { await api.reads.count == reads + 2 }
                        // maya's has come; river's has not.
                        try await Task.sleep(for: .milliseconds(200))
                        if !again { await api.answer("maya", .normal) }
                        try open(link)
                        await api.resume()
                        try await wait { await api.reads.count == reads + 4 }
                        try await Task.sleep(for: .milliseconds(200))
                        if again {
                            await api.answer("maya", .normal)
                            try open(link)
                        }
                        await api.resume()
                    }
                    let (context, shell, window) = try await launch(api) { _, shell in
                        if !afterSignOut { try await joinsMeanwhile(shell, after: 0) }
                    }
                    if afterSignOut {
                        let id = try await openServer(context, shell).id
                        await api.answer("river", .pausedEmpty)
                        let reads = await api.reads.count
                        try await context.account.signOut(accountID: id)
                        try await joinsMeanwhile(shell, after: reads)
                        try await wait { !(shell.stack.first is AgentHomeViewController) }
                    }
                    if again {
                        for _ in 0..<100 where await api.reads.count < first + 6 { try await Task.sleep(for: .milliseconds(20)) }
                        XCTAssertTrue(shell.topViewController is ConnectViewController, "\(what): the root is in before a third read")
                        await api.resume()
                    }
                    try await Task.sleep(for: .milliseconds(900))
                    let seen = try XCTUnwrap(frames)
                    seen.stop()
                    XCTAssertEqual(seen.tops.count, again ? 3 : 2, "\(what): \(seen.log)")
                    XCTAssertEqual(shell.stack.count, 1, what)
                    let reads = await api.reads.count
                    XCTAssertEqual(reads, first + (again ? 6 : 4), "\(what): each list twice, and once for the later link")
                    if let servers = shell.topViewController as? ServersViewController {
                        XCTAssertEqual(servers.sections.first?.rows.count, 2, "\(what): the server just joined")
                        XCTAssertEqual(seen.said(by: servers).count, 1, "\(what): filled in as it comes")
                    } else {
                        XCTFail("\(what): the link was lost: \(seen.log)")
                    }
                    window.isHidden = true
                }
            }
        }
    }
}
#endif
