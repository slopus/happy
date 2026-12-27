#if canImport(UIKit)
@testable import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// The computer's step in the onboarding chat: Continue on your computer's
/// three numbered steps word for word, its card (what the agent wrote, and
/// what the app says where it wrote nothing), and the screen the card opens.
@MainActor
final class OnboardingChatComputerStepTests: XCTestCase {
    private let lead = "Happy works best paired with your computer."

    private func rendered() -> NSAttributedString {
        OnboardingChatMarkdown.render(lead, steps: Strings.ComputerSignIn.steps, controls: Strings.ComputerSignIn.stepControls, color: .black)
    }

    func testTheMessageHoldsTheAgentsWordsThenTheStepsWordForWord() {
        let text = rendered().string
        XCTAssertEqual(text, """
        Happy works best paired with your computer.
        1.\tDownload Happy from happy.engineering on your computer and open it.
        2.\tSwitch to Happy Cloud at the top, then click the rainbow Continue mobile onboarding button.
        3.\tTap the rainbow Scan QR code button below and scan the code your computer shows.
        """)
        // The strings are the old screen's own.
        for (index, step) in Strings.ComputerSignIn.steps.enumerated() { XCTAssertTrue(text.contains("\(index + 1).\t\(step)")) }
    }

    func testOnlyTheControlsDesktopNamesAreSemibold() {
        let text = rendered()
        let size = TextStyles.startSlideBody.size
        let semibold = LegacyFonts.font(.semiBold, size: size)
        var bold: [String] = []
        text.enumerateAttribute(.font, in: NSRange(location: 0, length: text.length)) { value, range, _ in
            if (value as? UIFont)?.fontName == semibold.fontName { bold.append((text.string as NSString).substring(with: range)) }
        }
        XCTAssertEqual(bold, Strings.ComputerSignIn.stepControls)
        XCTAssertEqual(bold, ["Happy Cloud", "Continue mobile onboarding", "Scan QR code"])
    }

    func testEachStepsWordsHangAfterItsNumber() throws {
        let text = rendered()
        let first = (text.string as NSString).range(of: "1.\t")
        let paragraph = try XCTUnwrap(text.attribute(.paragraphStyle, at: first.location, effectiveRange: nil) as? NSParagraphStyle)
        let column = paragraph.headIndent
        XCTAssertGreaterThan(column, 0)
        XCTAssertEqual(paragraph.firstLineHeadIndent, 0)
        XCTAssertEqual(paragraph.tabStops.first?.location, column)
        // Every step hangs at the same column, and the steps keep the old screen's room between them.
        for number in ["2.\t", "3.\t"] {
            let at = (text.string as NSString).range(of: number).location
            XCTAssertEqual((text.attribute(.paragraphStyle, at: at, effectiveRange: nil) as? NSParagraphStyle)?.headIndent, column)
        }
        XCTAssertEqual(paragraph.paragraphSpacing, NumberedStepsLayout.Metrics.stepGap)
    }

    func testAMessageWithNoStepsIsItsWordsAlone() {
        let plain = OnboardingChatMarkdown.render(lead, steps: [], controls: Strings.ComputerSignIn.stepControls, color: .black)
        XCTAssertEqual(plain.string, lead)
        XCTAssertEqual(plain, OnboardingChatMarkdown.render(lead, color: .black))
    }

    // MARK: Its card

    private let phases: [SetupStepCard.Phase] = [.pending, .working, .waiting, .done("Paired Sam's MacBook Pro"), .done(""), .skipped, .continued]
    private let languages = ["en", "ru", "pl", "es", "it", "pt", "fr", "de", "ca", "ja", "ko", "zh-Hans", "zh-Hant"]
    /// What happy-cluster sends for one card, as it is on the wire.
    private let sent = #"{"title":"Get Happy","body":"Your agents run there.","body_markdown":"Your *agents* run [there](https://example.com/a).","screen_body":"1. Open it\n2. Sign in","screen_body_markdown":"1. Open it\n2. Sign in","waiting_title":"Going on there","waiting_body":"Finish on it, then come back.","waiting_body_markdown":"Finish on it, **then** come back."}"#

    private func copy(_ json: String) throws -> StepCopy { try JSONDecoder().decode(StepCopy.self, from: Data(json.utf8)) }

    private func computer(_ phase: SetupStepCard.Phase = .pending, _ copy: StepCopy? = nil, subject: String? = nil) -> SetupStepCard {
        var card = SetupStepCard(item: "0", step: "computer", phase: phase)
        card.custom = copy
        card.subject = subject
        return card
    }

    /// `card` laid out in a card `width` wide, as the chat does.
    private func shown(_ card: SetupStepCard, width: CGFloat = 334) -> SetupStepCardView {
        let view = SetupStepCardView()
        view.apply(card)
        view.frame = CGRect(origin: .zero, size: view.size(width: width))
        view.layoutIfNeeded()
        return view
    }

    private func views(in view: UIView) -> [UIView] { view.subviews.flatMap { [$0] + views(in: $0) } }

    private func find<T: UIView>(_ type: T.Type, _ identifier: String, in view: UIView) throws -> T {
        try XCTUnwrap(views(in: view).first { $0.accessibilityIdentifier == identifier } as? T, identifier)
    }

    /// The labels someone can see in `view`.
    private func labels(in view: UIView) -> [StyledLabel] {
        view.subviews.filter { !$0.isHidden && $0.alpha > 0 }.flatMap { [$0].compactMap { $0 as? StyledLabel } + labels(in: $0) }.filter { !$0.string.isEmpty }
    }

    /// The label's words need no more room than it has: nothing is cut.
    private func assertWhole(_ label: StyledLabel, _ message: String, line: UInt = #line) {
        let needed = NSAttributedString(attributedString: label.attributedText ?? NSAttributedString())
            .boundingRect(with: CGSize(width: label.bounds.width + 0.5, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin], context: nil)
        XCTAssertLessThanOrEqual(needed.height, label.bounds.height + 1, "\(message): \(label.string)", line: line)
        // A word broken in two is cut as well, where words are spaced.
        guard !["ja", "zh-Hans", "zh-Hant"].contains(AppLocalization.language) else { return }
        for word in label.string.split(separator: " ") {
            let width = (String(word) as NSString).size(withAttributes: [.font: label.renderedStyle.font]).width
            XCTAssertLessThanOrEqual(width, label.bounds.width + 1, "\(message): \(word)", line: line)
        }
    }

    func testTheCardIsOneHeightInEveryPhase() throws {
        let markdown = StepCopy(title: "Bring Happy to the computer you work on every day", body: "Two steps.",
                                bodyMarkdown: "**Two steps**, from [happy.engineering](https://happy.engineering):\n\n1. Install it\n2. Scan its code")
        for copy in [nil, StepCopy(body: "Short."), markdown, try copy(sent)] {
            for width in [CGFloat(259), 334] {
                let heights = phases.map { shown(computer($0, copy, subject: "Sam's MacBook Pro"), width: width).bounds.height }
                XCTAssertEqual(Set(heights).count, 1, "\(copy?.title ?? "the app's own") at \(width): \(heights)")
            }
        }
        // The app's own card: the header, three lines at most, and the two actions 2 apart.
        XCTAssertEqual(shown(computer(), width: 334).bounds.height, 14 + 40 + 10 + 60 + 12 + 90 + 14)
    }

    func testContinueHereStandsUnderContinueOnDesktop() throws {
        let view = shown(computer())
        let primary = try find(RoundButton.self, "setup-step-primary", in: view), secondary = try find(RoundButton.self, "setup-step-secondary", in: view)
        XCTAssertEqual([primary.title, secondary.title], ["Continue on desktop", "Continue here"])
        XCTAssertEqual(primary.frame, CGRect(x: 14, y: 136, width: 306, height: 44))
        XCTAssertEqual(secondary.frame, CGRect(x: 14, y: 182, width: 306, height: 44))
        var asked: [SetupStepAction] = []
        view.onAction = { asked.append($1) }
        primary.tapped()
        secondary.tapped()
        XCTAssertEqual(asked, [.primary, .skip])
    }

    /// What it came to is every step's 44 pt box, in the middle of the two actions' room.
    func testTheResultIsNoBiggerThanAnyOtherSteps() throws {
        for phase in [SetupStepCard.Phase.done(""), .skipped, .waiting] {
            let view = shown(computer(phase, subject: "Alex's MacBook"))
            let result = try XCTUnwrap(views(in: view).first { $0.accessibilityIdentifier == "setup-step-result" })
            XCTAssertEqual(result.frame, CGRect(x: 14, y: 159, width: 306, height: 44), "\(phase)")
        }
    }

    /// In every language, on a 320 pt phone.
    func testNothingOnTheCardIsCutInAnyLanguage() async throws {
        for code in languages {
            let catalog = await TranslationCatalog.load(code)
            AppLocalization.use(catalog)
            defer { AppLocalization.use(nil) }
            XCTAssertEqual(AppLocalization.language, code)
            for phase in phases {
                let view = shown(computer(phase, subject: "Alexandra's MacBook Pro (Work)"), width: 259)
                for label in labels(in: view) { assertWhole(label, "\(code) \(phase)") }
            }
        }
    }

    func testTheCardSaysWhereSetupWentOn() {
        var words = Strings.SetupSteps.words(computer())
        XCTAssertEqual(words.secondary, "Continue here")
        XCTAssertEqual(words.secondaryAction, .skip, "only its words changed")
        words = Strings.SetupSteps.words(computer(.skipped))
        XCTAssertEqual([words.status, words.result], ["Continuing here", "Continuing here"])
        // The server's own words for the pairing are never the card's.
        words = Strings.SetupSteps.words(computer(.done("Paired Sam's Mac"), subject: "Sam's Mac"))
        XCTAssertEqual([words.status, words.result], ["Connected", "Continued on Sam's Mac"])
        for phase in [SetupStepCard.Phase.done("Paired Sam's Mac"), .done("")] {
            words = Strings.SetupSteps.words(computer(phase))
            XCTAssertEqual([words.status, words.result], ["Connected", "Continued on your computer"])
        }
        XCTAssertEqual(Strings.SetupSteps.words(computer(.waiting)).result, "Connecting to your computer…")
        XCTAssertEqual(Strings.SetupSteps.words(computer(.continued)).result, "Continued below")
    }

    func testTheAgentsWordsWinInEveryPhase() throws {
        let copy = StepCopy(title: "Your Mac next", body: "Plain", primaryLabel: "Go to the Mac", skipLabel: "Stay here", skippedText: "Staying here", doneText: "On your Mac now")
        for phase in phases {
            let card = computer(phase, copy, subject: "Sam's Mac"), words = Strings.SetupSteps.words(card)
            XCTAssertEqual(words.title, "Your Mac next", "\(phase)")
            XCTAssertEqual(try find(StyledLabel.self, "setup-step-title", in: shown(card)).string, "Your Mac next", "\(phase)")
            XCTAssertEqual(words.body, "Plain")
            switch phase {
            case .pending: XCTAssertEqual([words.primary, words.secondary], ["Go to the Mac", "Stay here"])
            case .skipped: XCTAssertEqual(words.result, "Staying here")
            case .done: XCTAssertEqual(words.result, "On your Mac now", "over the computer's name and the server's words")
            default: break
            }
        }
    }

    func testOtherStepsKeepSkipAndTheirWords() throws {
        for step in ["teammates", "profile", "notifications", "paymentMethod"] {
            var card = SetupStepCard(item: "0", step: step)
            let view = shown(card)
            let primary = try find(RoundButton.self, "setup-step-primary", in: view), secondary = try find(RoundButton.self, "setup-step-secondary", in: view)
            XCTAssertEqual(secondary.title, "Skip")
            XCTAssertEqual(primary.frame.minY, secondary.frame.minY, "side by side")
            XCTAssertEqual(primary.frame.height, 44)
            XCTAssertTrue(views(in: view).allSatisfy { !($0 is StateSceneView) }, "no TV")
            card.phase = .skipped
            XCTAssertEqual(Strings.SetupSteps.words(card).status, "Skipped")
            card.phase = .done("Said by the server")
            XCTAssertEqual(Strings.SetupSteps.words(card).status, "Done")
            XCTAssertEqual(Strings.SetupSteps.words(card).result, "Said by the server")
        }
    }

    func testItsPictureIsTheHandoffScreensTVHeldStill() throws {
        let tv = try XCTUnwrap(views(in: shown(computer())).compactMap { $0 as? StateSceneView }.first)
        XCTAssertEqual(tv.scene, .tv)
        XCTAssertEqual(tv.frame, CGRect(x: 14, y: 14, width: 40, height: 40))
        XCTAssertEqual(tv.progress, 1, accuracy: 0.001)
        XCTAssertFalse(tv.isAccessibilityElement)
    }

    // MARK: The agent's Markdown

    /// The addresses that open in `text`, with their words.
    private func links(in text: NSAttributedString) -> [String: String] {
        var links: [String: String] = [:]
        text.enumerateAttribute(.link, in: NSRange(location: 0, length: text.length)) { value, range, _ in
            guard let value else { return }
            links[(value as? URL)?.absoluteString ?? "\(value)"] = (text.string as NSString).substring(with: range)
        }
        return links
    }

    private func words(in text: NSAttributedString, _ face: FontFace, size: CGFloat) -> [String] {
        var found: [String] = []
        text.enumerateAttribute(.font, in: NSRange(location: 0, length: text.length)) { value, range, _ in
            if value as? UIFont == LegacyFonts.font(face, size: size) { found.append((text.string as NSString).substring(with: range)) }
        }
        return found
    }

    func testWhatTheServerSendsIsDrawnOnTheCard() throws {
        let view = shown(computer(.pending, try copy(sent)))
        XCTAssertEqual(try find(StyledLabel.self, "setup-step-title", in: view).string, "Get Happy")
        let body = try find(OnboardingChatWords.self, "setup-step-markdown", in: view)
        XCTAssertFalse(body.isHidden)
        XCTAssertEqual(body.attributedText.string, "Your agents run there.")
        XCTAssertEqual(words(in: body.attributedText, .italic, size: 15), ["agents"], "in the card's own size")
        XCTAssertEqual(links(in: body.attributedText), ["https://example.com/a": "there"])
        XCTAssertTrue(try find(StyledLabel.self, "setup-step-body", in: view).isHidden)
    }

    func testTheAgentsBodyShowsInFullAsMarkdownOrPlain() throws {
        let long = String(repeating: "Let agents work on your files and apps. ", count: 7)
        for (step, width) in [("computer", CGFloat(259)), ("teammates", 259), ("teammates", 334)] {
            var card = SetupStepCard(item: "0", step: step)
            card.custom = StepCopy(body: long)
            var view = shown(card, width: width)
            let plain = try find(StyledLabel.self, "setup-step-body", in: view)
            XCTAssertEqual(plain.string, long, "no Markdown sent: plain, marks and all")
            assertWhole(plain, step)
            XCTAssertGreaterThan(plain.bounds.height, 60)
            card.custom = StepCopy(body: "Six", bodyMarkdown: "Some **bold**\n\n- a\n- b\n\n1. one\n2. two\n3. three\n4. four")
            view = shown(card, width: width)
            let list = try find(OnboardingChatWords.self, "setup-step-markdown", in: view)
            XCTAssertEqual(list.attributedText.string.split(separator: "\n").count, 7)
            XCTAssertEqual(words(in: list.attributedText, .semiBold, size: 15), ["bold"])
            XCTAssertGreaterThanOrEqual(list.bounds.height, list.sizeThatFits(CGSize(width: list.bounds.width, height: .greatestFiniteMagnitude)).height - 1)
            XCTAssertGreaterThanOrEqual(try find(RoundButton.self, "setup-step-primary", in: view).frame.minY, list.frame.maxY + 12)
        }
    }

    /// The server vets only addresses in link syntax: one written any other
    /// way opens only as http or https.
    func testOnlyWebAddressesOpenHoweverTheyAreWritten() throws {
        let markdown = "Go happy://settings or <happy://settings> or intent://x#Intent;end or javascript:alert(1) or tel:123 or mailto:a@b.co or [a](intent://x) or [b][r] or https://example.com/a or <http://example.com/b> or [c](https://example.com/c)\n\n- happy://list\n\n1. intent://list\n\n[r]: happy://reference"
        let body = try find(OnboardingChatWords.self, "setup-step-markdown", in: shown(computer(.pending, StepCopy(body: "x", bodyMarkdown: markdown))))
        let opens = links(in: body.attributedText)
        XCTAssertEqual(opens["https://example.com/c"], "c")
        XCTAssertEqual(opens.keys.filter { !$0.hasPrefix("https://example.com/") && !$0.hasPrefix("http://example.com/") }, [])
        XCTAssertEqual(body.dataDetectorTypes, [], "the system finds none of its own")
        XCTAssertTrue(body.attributedText.string.contains("happy://settings"), "said, as words")
    }

    // MARK: The screen it opens

    private func handoff(_ copy: StepCopy?, _ phase: SetupStepCard.Phase = .pending, size: CGSize = CGSize(width: 402, height: 874)) -> ComputerHandoffViewController {
        let context = AppContext(account: AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil), variant: .development, version: "test")
        let screen = ComputerHandoffViewController(context: context, copy: copy)
        let window = UIWindow(frame: CGRect(origin: .zero, size: size))
        window.rootViewController = screen
        window.isHidden = false
        addTeardownBlock { @MainActor in window.isHidden = true }
        screen.show(computer(phase, copy))
        screen.view.setNeedsLayout()
        screen.view.layoutIfNeeded()
        return screen
    }

    func testTheScreenSaysTheAgentsWordsBeforeAndAfterTheApproval() throws {
        let copy = try copy(sent)
        var screen = handoff(copy)
        XCTAssertEqual(screen.titleLabel.string, "Continue on your computer")
        // A list, though its Markdown reads as its plain text does.
        XCTAssertEqual(screen.bodyWords?.attributedText.string, "1.  Open it\n2.  Sign in")
        XCTAssertEqual(screen.secondary?.title, "Continue here")
        screen = handoff(copy, .waiting)
        XCTAssertEqual(screen.titleLabel.string, "Going on there")
        let body = try XCTUnwrap(screen.bodyWords)
        XCTAssertEqual(body.attributedText.string, "Finish on it, then come back.")
        XCTAssertGreaterThan(body.frame.height, 0)
        XCTAssertGreaterThanOrEqual(body.frame.minY, screen.titleLabel.frame.maxY)
        XCTAssertEqual(body.superview, screen.titleLabel.superview)
        XCTAssertEqual(screen.secondary?.title, "Continue here")
    }

    func testTheScreenKeepsTheAppsWordsWhereTheAgentWroteNone() {
        XCTAssertEqual(handoff(nil).bodyLabel.string, "")
        let screen = handoff(StepCopy(skipLabel: "Stay here", screenTitle: "On your Mac"), .done(""))
        XCTAssertEqual(screen.titleLabel.string, "Continuing on your computer")
        XCTAssertEqual(screen.bodyLabel.string, "Finish setup on your computer. This screen moves on by itself once it's done.")
        XCTAssertNil(screen.bodyWords)
        XCTAssertEqual(screen.secondary?.title, "Stay here")
        XCTAssertEqual(handoff(StepCopy(waitingBody: "**as written**"), .waiting).bodyLabel.string, "**as written**")
    }
}
#endif
