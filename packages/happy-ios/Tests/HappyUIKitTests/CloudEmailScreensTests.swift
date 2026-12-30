#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// The accounts service's email routes as the screens call them: each
/// request kept, each answer given by path, with its headers.
private actor EmailHTTP: HTTPTransport {
    var requests: [HTTPRequest] = []
    var answers: [String: (Int, String, [String: String])] = [:]

    func answer(_ path: String, _ status: Int, _ body: String, headers: [String: String] = [:]) { answers[path] = (status, body, headers) }

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        requests.append(request)
        let (status, body, headers) = answers["\(request.method) \(request.url.path)"] ?? (404, #"{"code":"not_found","error":"Not found."}"#, [:])
        return HTTPResponse(status: status, body: Data(body.utf8), headers: headers)
    }

    func bodies(_ path: String) -> [[String: String]] {
        requests.filter { "\($0.method) \($0.url.path)" == path }
            .compactMap { try? JSONSerialization.jsonObject(with: $0.body ?? Data()) as? [String: String] }
    }
}

/// A clock the tests move.
private final class Clock: @unchecked Sendable {
    var now = Date(timeIntervalSince1970: 1_000_000)
}

/// Signing in to Happy Cloud by email: Continue with email on the welcome,
/// the address, then the code; what each refusal says, and the waits a
/// `429` and Resend code count down.
@MainActor
final class CloudEmailScreensTests: XCTestCase {
    private func context() -> AppContext {
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil, cloudDirectory: .inMemory(),
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) })
        return AppContext(account: account, variant: .preview, version: "test")
    }

    private var window: UIWindow?
    private func show(_ screen: UIViewController) {
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 844))
        window.rootViewController = screen
        window.makeKeyAndVisible()
        self.window = window
        screen.view.layoutIfNeeded()
    }

    override func tearDown() {
        // A step left on screen holds the keyboard: put away, so the next
        // test's screen isn't laid out over it.
        window?.endEditing(true)
        window?.isHidden = true
        window = nil
        CloudScreens.account = nil
        super.tearDown()
    }

    private func settle(until done: () async -> Bool) async {
        for _ in 0..<300 {
            if await done() { return }
            try? await Task.sleep(for: .milliseconds(10))
        }
    }

    private static func jwt(audience: String) -> String {
        func encode(_ object: [String: Any]) -> String {
            try! JSONSerialization.data(withJSONObject: object).base64EncodedString()
                .replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
        }
        return encode(["alg": "RS256", "typ": "JWT"]) + "." + encode(["aud": audience, "sub": "steve"]) + ".c2ln"
    }

    private func type(_ text: String, into field: CloudField) {
        field.text.text = text
        (field.text.delegate as? CloudEmailStepViewController)?.edited()
    }

    /// `text` put in after what the field holds, whole, as the edit menu's
    /// Paste and the keyboard's suggestion put it: the field changes, then
    /// says so (`.editingChanged`, whose action is `edited`; a control's
    /// actions aren't delivered without an app), which is all the step
    /// hears of either.
    private func arrive(_ text: String, in field: CloudField) {
        field.text.text = (field.text.text ?? "") + text
        (field.text.delegate as? CloudEmailStepViewController)?.edited()
    }

    /// Continue with email sits 12 under GitHub's, as wide, and opens the
    /// address step.
    func testTheWelcomeOffersEmailUnderGitHub() async {
        let welcome = CloudWelcomeViewController(context: context())
        let navigation = UINavigationController(rootViewController: welcome)
        show(navigation)
        XCTAssertEqual(welcome.email.label.string, "Continue with email")
        XCTAssertEqual(welcome.email.provider, .email)
        XCTAssertEqual(welcome.email.frame.width, welcome.github.frame.width)
        XCTAssertEqual(welcome.email.frame.minX, welcome.github.frame.minX)
        XCTAssertEqual(welcome.github.frame.maxY + 12, welcome.email.frame.minY)
        XCTAssertEqual(welcome.google.frame.maxY + 12, welcome.github.frame.minY)
        welcome.email.tapped()
        await settle { navigation.topViewController is CloudEmailViewController }
        XCTAssertTrue(navigation.topViewController is CloudEmailViewController)
    }

    /// Send code asks for a code for the trimmed address and opens the
    /// code step; email sign-in not set up says so in the app's words, and
    /// a `429` counts Send code down.
    func testSendCodeOpensTheCodeStepAndSaysWhyNot() async throws {
        let http = EmailHTTP(), clock = Clock()
        let welcome = CloudWelcomeViewController(context: context())
        let screen = CloudEmailViewController(context: context(), http: http)
        screen.now = { clock.now }
        let navigation = UINavigationController(rootViewController: welcome)
        navigation.pushViewController(screen, animated: false)
        show(navigation)
        screen.loadViewIfNeeded()
        XCTAssertEqual(screen.field.text.textContentType, .emailAddress)
        XCTAssertEqual(screen.field.text.keyboardType, .emailAddress)
        XCTAssertFalse(screen.primary.isEnabled, "nothing typed")

        await http.answer("POST /v2/auth/email/start", 400, #"{"code":"unsupported_provider","error":"Email sign-in is not configured."}"#)
        type(" steve@example.com ", into: screen.field)
        XCTAssertTrue(screen.primary.isEnabled)
        screen.primary.tapped()
        let resting = stepFrames(screen)
        await settle { !screen.primary.isLoading && screen.toast.isShowing }
        XCTAssertEqual(screen.toast.message, "Email sign-in isn’t available yet. Sign in with Apple or GitHub.")
        screen.view.layoutIfNeeded()
        XCTAssertEqual(stepFrames(screen), resting, "said over the step: nothing on it moved")
        let first = await http.bodies("POST /v2/auth/email/start")
        XCTAssertEqual(first, [["email": "steve@example.com"]])

        await http.answer("POST /v2/auth/email/start", 429, #"{"code":"rate_limited","error":"Too many codes requested.","retryAfter":45}"#, headers: ["Retry-After": "45"])
        screen.primary.tapped()
        await settle { screen.toast.message == "Too many codes requested." && !screen.primary.isLoading }
        XCTAssertEqual(screen.toast.message, "Too many codes requested.", "the newer one in the first's place")
        XCTAssertEqual(screen.primary.title, "Send code in 0:45")
        XCTAssertFalse(screen.primary.isEnabled)
        clock.now += 45
        screen.update()
        XCTAssertEqual(screen.primary.title, "Send code")
        XCTAssertTrue(screen.primary.isEnabled)

        await http.answer("POST /v2/auth/email/start", 202, "{}")
        screen.primary.tapped()
        await settle { navigation.topViewController is CloudEmailCodeViewController }
        let code = try XCTUnwrap(navigation.topViewController as? CloudEmailCodeViewController)
        XCTAssertEqual(code.email, "steve@example.com")
        XCTAssertEqual(code.bodyLabel.string, "Enter the 6-digit code we sent to steve@example.com.")
        XCTAssertFalse(screen.toast.isShowing, "trying again took it away")
        XCTAssertFalse(code.toast.isShowing)
    }

    /// The code step: a one-time-code field taking six digits and checking
    /// them at once, Resend code a minute after each code, a wrong code
    /// said and cleared, a `429` counting Verify down, Change email back to
    /// the address, and the right code signed in to the servers with Back
    /// to the welcome.
    func testTheCodeSignsInAndSaysWhyNot() async throws {
        let http = EmailHTTP(), clock = Clock()
        let welcome = CloudWelcomeViewController(context: context())
        let address = CloudEmailViewController(context: context(), http: http)
        let screen = CloudEmailCodeViewController(context: context(), email: "steve@example.com", http: http, sentAt: clock.now)
        screen.now = { clock.now }
        let navigation = UINavigationController(rootViewController: welcome)
        navigation.setViewControllers([welcome, address, screen], animated: false)
        show(navigation)
        screen.loadViewIfNeeded()
        XCTAssertEqual(screen.field.text.textContentType, .oneTimeCode)
        XCTAssertEqual(screen.field.text.keyboardType, .numberPad)
        XCTAssertEqual(screen.secondary?.title, "Resend code in 1:00")
        XCTAssertEqual(screen.secondary?.isEnabled, false)
        XCTAssertFalse(screen.primary.isEnabled)

        await http.answer("POST /v2/auth/email/verify", 400, #"{"code":"invalid_code","error":"That code didn't work."}"#)
        type("1234", into: screen.field)
        XCTAssertEqual(screen.field.text.text, "1234")
        XCTAssertFalse(screen.primary.isEnabled)
        type("12 34 56", into: screen.field)
        XCTAssertEqual(screen.field.text.text, "123456", "its six digits")
        await settle { screen.toast.message == "That code didn't work." && !screen.primary.isLoading }
        XCTAssertEqual(screen.toast.message, "That code didn't work.")
        XCTAssertEqual(screen.field.text.text, "", "a wrong code is cleared for the next")
        let tried = await http.bodies("POST /v2/auth/email/verify")
        XCTAssertEqual(tried, [["email": "steve@example.com", "code": "123456"]])

        await http.answer("POST /v2/auth/email/verify", 429, #"{"code":"rate_limited","error":"Too many wrong codes.","retryAfter":30}"#)
        type("222222", into: screen.field)
        await settle { screen.toast.message == "Too many wrong codes." && !screen.primary.isLoading }
        XCTAssertEqual(screen.toast.message, "Too many wrong codes.")
        XCTAssertEqual(screen.primary.title, "Verify in 0:30")
        XCTAssertFalse(screen.primary.isEnabled)
        XCTAssertEqual(screen.field.text.text, "222222", "the code waits with it")
        // A key past the sixth changes nothing and asks nothing again.
        type("2222223", into: screen.field)
        XCTAssertEqual(screen.field.text.text, "222222")

        clock.now += 60
        screen.update()
        XCTAssertEqual(screen.primary.title, "Verify")
        XCTAssertTrue(screen.primary.isEnabled)
        XCTAssertEqual(screen.secondary?.title, "Resend code")
        XCTAssertEqual(screen.secondary?.isEnabled, true)

        await http.answer("POST /v2/auth/email/start", 202, "{}")
        screen.secondary?.tapped()
        await settle { screen.secondary?.title == "Resend code in 1:00" && screen.secondary?.isLoading == false }
        XCTAssertEqual(screen.secondary?.title, "Resend code in 1:00", "its countdown starting again says a code went")
        XCTAssertFalse(screen.toast.isShowing, "nothing went wrong: no toast")
        XCTAssertEqual(screen.field.text.text, "", "the old code is no use")
        XCTAssertEqual(screen.secondary?.isEnabled, false)
        let resent = await http.bodies("POST /v2/auth/email/start")
        XCTAssertEqual(resent, [["email": "steve@example.com"]])

        let pass = Self.jwt(audience: HappyCloud.api + "/")
        await http.answer("POST /v2/auth/email/verify", 200, #"{"id_token":"\#(Self.jwt(audience: "happy"))","expires_in":300}"#)
        await http.answer("POST /v1/session", 200, #"{"access_token":"\#(pass)","refresh_token":"ar1","expires_in":3600}"#)
        await http.answer("GET /v1/servers", 200, #"{"account":{"id":"a1"},"servers":[{"id":"s1","name":"acme","url":"","role":"owner"}]}"#)
        await http.answer("GET /v1/me", 200, #"{"account":{"id":"a1"}}"#)
        type("123456", into: screen.field)
        // The stack holds the step going out until the push is over.
        await settle { navigation.topViewController is ServersViewController && navigation.transitionCoordinator == nil }
        XCTAssertTrue(navigation.topViewController is ServersViewController, "signed in, as after Apple")
        XCTAssertEqual(navigation.viewControllers.count, 1, "Your servers in the place of every sign-in step: Back never returns to one")
        await settle { await http.requests.contains { $0.url.path == "/v1/servers" } }
        let listed = await http.requests.last { $0.url.path == "/v1/servers" }
        XCTAssertEqual(listed?.headers["Authorization"], "Bearer \(pass)")
    }

    func testChangeEmailGoesBackToTheAddress() async throws {
        let address = CloudEmailViewController(context: context(), http: EmailHTTP())
        let screen = CloudEmailCodeViewController(context: context(), email: "steve@example.com", http: EmailHTTP(), sentAt: Date())
        let navigation = UINavigationController(rootViewController: address)
        navigation.pushViewController(screen, animated: false)
        show(navigation)
        screen.loadViewIfNeeded()
        let change = try XCTUnwrap(screen.change)
        XCTAssertEqual(change.title, "Change email")
        change.tapped()
        await settle { navigation.topViewController === address }
        XCTAssertTrue(navigation.topViewController === address)
    }

    // MARK: The code step's layout, its toast, and text that arrives whole

    /// The code step on screen over `http`.
    private func codeStep(_ http: EmailHTTP) -> (CloudEmailCodeViewController, UINavigationController) {
        let address = CloudEmailViewController(context: context(), http: http)
        let screen = CloudEmailCodeViewController(context: context(), email: "steve@example.com", http: http, sentAt: Date())
        let navigation = UINavigationController(rootViewController: address)
        navigation.pushViewController(screen, animated: false)
        show(navigation)
        screen.view.layoutIfNeeded()
        return (screen, navigation)
    }

    /// Where a step's parts sit, in the screen.
    private func stepFrames(_ screen: CloudEmailStepViewController) -> [CGRect] {
        ([screen.titleLabel, screen.bodyLabel, screen.field, screen.field.text, screen.primary, screen.secondary, screen.tertiary] as [UIView?])
            .compactMap { $0 }.map { $0.convert($0.bounds, to: screen.view) }
    }

    /// Under the field: Verify, then Resend code with its countdown, then
    /// Change email, the way out, last. Nothing else is on the step: no
    /// Paste button, no links to mail apps, no line kept for an error.
    func testVerifyThenResendThenChangeEmail() async throws {
        let (screen, _) = codeStep(EmailHTTP())
        let field = screen.field.convert(screen.field.bounds, to: screen.view)
        let verify = screen.primary.convert(screen.primary.bounds, to: screen.view)
        let resend = try XCTUnwrap(screen.secondary), change = try XCTUnwrap(screen.tertiary)
        XCTAssertEqual(screen.primary.title, "Verify")
        XCTAssertEqual(resend.title, "Resend code in 1:00")
        XCTAssertEqual(change.title, "Change email")
        let resendFrame = resend.convert(resend.bounds, to: screen.view), changeFrame = change.convert(change.bounds, to: screen.view)
        XCTAssertLessThan(field.maxY, verify.minY)
        XCTAssertEqual(resendFrame.minY, verify.maxY + 4, accuracy: 0.5, "Resend code right under Verify")
        XCTAssertEqual(changeFrame.minY, resendFrame.maxY + 4, accuracy: 0.5, "Change email closes the column")
        XCTAssertEqual(resendFrame.midX, verify.midX, accuracy: 0.5)
        XCTAssertEqual(changeFrame.midX, verify.midX, accuracy: 0.5)
        XCTAssertLessThanOrEqual(changeFrame.maxY, screen.view.bounds.maxY - screen.view.safeAreaInsets.bottom)
        XCTAssertEqual(screen.field.subviews.filter { $0 is UIControl }.count, 1, "the field holds its text and no button")
        XCTAssertEqual(screen.content.subviews.count, 1, "the field alone: \(screen.content.subviews)")
        XCTAssertFalse(screen.view.recursiveSubviews.contains { $0 is UIPasteControl })
    }

    /// What went wrong is a toast over the top of the step, under the bar:
    /// amber, regular text, with a close button. Nothing on the step moves
    /// when it comes, when its words change, or when it goes; it goes at
    /// its close button, at the next key, and when the step leaves.
    func testAnErrorIsAToastThatMovesNothing() async throws {
        let http = EmailHTTP()
        await http.answer("POST /v2/auth/email/verify", 400, #"{"code":"invalid_code","error":"That code didn't work."}"#)
        let (screen, navigation) = codeStep(http)
        let resting = stepFrames(screen)
        XCTAssertFalse(screen.toast.isShowing)
        XCTAssertTrue(screen.toast.isHidden)
        XCTAssertFalse(screen.toast.point(inside: CGPoint(x: 195, y: 120), with: nil), "away, it takes no touch")

        type("123456", into: screen.field)
        await settle { screen.toast.isShowing && !screen.primary.isLoading }
        screen.view.layoutIfNeeded()
        XCTAssertEqual(screen.toast.message, "That code didn't work.")
        XCTAssertEqual(screen.toast.label.string, "That code didn't work.")
        XCTAssertEqual(stepFrames(screen), resting, "the toast lies over the step")
        XCTAssertIdentical(screen.toast.superview, screen.view)
        XCTAssertIdentical(screen.view.subviews.last, screen.toast, "over everything on the step")
        let card = screen.toast.cardFrame
        XCTAssertEqual(card.minY, screen.view.safeAreaInsets.top + 8, accuracy: 0.5, "under the bar, in the safe area")
        XCTAssertEqual(card.minX, 16, accuracy: 0.5)
        XCTAssertEqual(card.maxX, screen.view.bounds.maxX - 16, accuracy: 0.5)
        XCTAssertEqual(screen.toast.label.style.face, .regular, "regular text")
        XCTAssertEqual(screen.toast.label.color, Palette.warningToastText)
        XCTAssertNotEqual(screen.toast.label.color, Palette.textDestructive, "not red")
        let label = screen.toast.label.convert(screen.toast.label.bounds, to: screen.view), close = screen.toast.close.convert(screen.toast.close.bounds, to: screen.view)
        XCTAssertTrue(card.contains(label), "its words are inside it")
        XCTAssertGreaterThanOrEqual(label.height, screen.toast.label.measurable.height(fitting: label.width) - 0.5, "none cut off")
        XCTAssertLessThanOrEqual(label.maxX, close.minX + 0.5)
        XCTAssertEqual(close.size, CGSize(width: 44, height: 44), "a finger's room")
        XCTAssertEqual(screen.toast.close.accessibilityLabel, "Close")
        XCTAssertTrue(screen.toast.point(inside: CGPoint(x: card.midX, y: card.midY), with: nil))
        XCTAssertFalse(screen.toast.point(inside: CGPoint(x: card.midX, y: card.maxY + 40), with: nil), "the step under the rest stays live")

        // A longer one: taller, still whole.
        screen.say("Happy Cloud couldn’t send or check codes just now. Try again in a moment. If this keeps happening, check your connection.")
        screen.view.layoutIfNeeded()
        let tall = screen.toast.cardFrame, words = screen.toast.label.convert(screen.toast.label.bounds, to: screen.view)
        XCTAssertGreaterThan(tall.height, card.height, "more lines, more room")
        XCTAssertEqual(tall.minY, card.minY, "from the same place")
        XCTAssertTrue(tall.contains(words))
        XCTAssertGreaterThanOrEqual(words.height, screen.toast.label.measurable.height(fitting: words.width) - 0.5)
        XCTAssertEqual(stepFrames(screen), resting)

        // Its close button.
        screen.toast.close.sendActions(for: .primaryActionTriggered)
        XCTAssertFalse(screen.toast.isShowing)
        screen.view.layoutIfNeeded()
        XCTAssertEqual(stepFrames(screen), resting)

        // The next key.
        screen.say("That code didn't work.")
        XCTAssertTrue(screen.toast.isShowing)
        type("1", into: screen.field)
        XCTAssertFalse(screen.toast.isShowing, "typing again took it away")

        // Leaving the step.
        screen.say("That code didn't work.")
        navigation.popViewController(animated: false)
        await settle { navigation.topViewController !== screen && screen.viewIfLoaded?.window == nil }
        XCTAssertFalse(screen.toast.isShowing, "gone with the step")
    }

    /// Text that arrives in the field whole, by iOS's own means (the edit
    /// menu's Paste, the code iOS suggests over the keyboard): the code in
    /// it is what the field then holds, checked as typing the sixth digit
    /// checks it. The app reads no pasteboard itself. (The edit menu's
    /// Paste itself, from another app's copy, is `CloudEmailSignInUITests`:
    /// a test's own read of the pasteboard is what iOS asks about.)
    func testTextArrivingWholeIsReadForItsCode() async throws {
        let http = EmailHTTP()
        await http.answer("POST /v2/auth/email/verify", 400, #"{"code":"invalid_code","error":"That code didn't work."}"#)
        let (screen, _) = codeStep(http)
        XCTAssertTrue(screen.field.text.isMember(of: UITextField.self), "a plain text field: iOS's suggestion and its edit menu reach it")
        XCTAssertIdentical(screen.field.text.delegate, screen)

        XCTAssertEqual(screen.field.text.actions(forTarget: screen, forControlEvent: .editingChanged), ["edited"], "the step hears every edit of the field")
        arrive("Your Happy sign-in code is 493021. It expires in 10 minutes.", in: screen.field)
        XCTAssertEqual(screen.field.text.text, "493021", "the code alone")
        await settle { await http.requests.count == 1 }
        let tried = await http.bodies("POST /v2/auth/email/verify")
        XCTAssertEqual(tried, [["email": "steve@example.com", "code": "493021"]], "sent with no tap on Verify")
        await settle { screen.toast.isShowing && !screen.primary.isLoading }
        XCTAssertEqual(screen.field.text.text, "", "a wrong code is cleared for the next, as a typed one is")

        // Text with no code in it puts nothing in and asks nothing.
        type("12", into: screen.field)
        for text in ["hello", "See you at 9", "https://example.com/1234567", "call 555 0100 2368"] {
            arrive(text, in: screen.field)
            XCTAssertEqual(screen.field.text.text, "12", text)
        }
        let asked = await http.requests.count
        XCTAssertEqual(asked, 1)

        // The right one, spaced as some emails write it, signs in.
        let pass = Self.jwt(audience: HappyCloud.api + "/")
        await http.answer("POST /v2/auth/email/verify", 200, #"{"id_token":"\#(Self.jwt(audience: "happy"))","expires_in":300}"#)
        await http.answer("POST /v1/session", 200, #"{"access_token":"\#(pass)","refresh_token":"ar1","expires_in":3600}"#)
        await http.answer("GET /v1/me", 200, #"{"account":{"id":"a1"}}"#)
        type("", into: screen.field)
        arrive("123 456", in: screen.field)
        XCTAssertEqual(screen.field.text.text, "123456")
        await settle { CloudScreens.account != nil }
        XCTAssertNotNil(CloudScreens.account, "signed in from the pasted code")
        let sent = await http.bodies("POST /v2/auth/email/verify")
        XCTAssertEqual(sent.last, ["email": "steve@example.com", "code": "123456"])
    }
}

private extension UIView {
    var recursiveSubviews: [UIView] { subviews + subviews.flatMap(\.recursiveSubviews) }
}
#endif
