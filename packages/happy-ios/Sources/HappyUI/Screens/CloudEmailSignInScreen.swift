#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// One of signing in to Happy Cloud by email's two steps: a field, and
/// buttons that may have to wait, their titles counting down (`update`),
/// once the accounts service answers `429 rate_limited`. What went wrong
/// (a wrong code, too many tries, no network) is said in the toast over
/// the top of the step (`say`, `CloudStageViewController.warn`), so the
/// step is laid out the same with and without it.
/// docs/SERVER-SIGN-IN.md, "Happy Cloud".
class CloudEmailStepViewController: CloudStageViewController, CloudSignInStep, UITextFieldDelegate {
    let field: CloudField
    /// Where the codes are asked for and checked; the tests' fake accounts.
    let http: any HTTPTransport
    /// The clock the waits count down by; the tests' own.
    var now: () -> Date = Date.init
    private var ticker: Task<Void, Never>?
    /// The longest wait a button counts down, for the room it keeps.
    static let longestWait: TimeInterval = 3599

    init(context: AppContext, http: any HTTPTransport, scene: StateScene, field: CloudField, title: String, body: String, primary: String, secondary: String? = nil,
         tertiary: String? = nil) {
        self.http = http
        self.field = field
        super.init(context: context, scene: scene, title: title, body: body, primary: primary, secondary: secondary, tertiary: tertiary)
        header = .form
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        field.text.delegate = self
        field.text.addTarget(self, action: #selector(edited), for: .editingChanged)
        content.addSubview(field)
        tick()
    }

    override var typingField: UITextField? { field.text }

    /// What the step shows now: the buttons' titles and whether they can
    /// be used. Whether a wait is still counting down.
    @discardableResult
    func update() -> Bool { false }

    /// Updates now, and every quarter second while a wait counts down.
    func tick() {
        guard update(), ticker == nil else { return }
        ticker = Task { [weak self] in
            while true {
                try? await Task.sleep(for: .milliseconds(250))
                guard let self, !Task.isCancelled else { return }
                if !update() { ticker = nil; return }
            }
        }
    }

    /// Typing again: what the toast said was about the last try.
    @objc func edited() {
        say(nil)
        update()
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        // Through the button, which shows it working and runs it once.
        if primary.isEnabled { primary.tapped() }
        return false
    }

    /// What went wrong, in the toast; nil takes it away.
    func say(_ text: String?) { warn(text) }

    /// When a `429` says to ask again, from now; a minute when it doesn't say.
    func waitEnds(_ error: any Error) -> Date? {
        guard case CloudAccountError.rateLimited(let retryAfter, _) = error else { return nil }
        return now().addingTimeInterval(retryAfter ?? 60)
    }

    override func contentHeight(width: CGFloat) -> CGFloat { Self.fieldRoom }

    override func layoutContent() {
        field.setLayoutFrame(CGRect(x: 0, y: 0, width: content.bounds.width, height: CloudField.height))
    }
}

/// Sign in with email, the first step: the address, and Send code, which
/// asks the accounts service to email a one-time code
/// (`POST /v1/auth/email/start`), then the code step.
final class CloudEmailViewController: CloudEmailStepViewController {
    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .email }
    /// When Send code can be used again after a `429`.
    private(set) var sendAt: Date?

    /// `email` fills the field in: the last email sign-in's (`CloudLastSignIn`).
    init(context: AppContext, http: any HTTPTransport, email: String? = nil) {
        super.init(context: context, http: http, scene: .closedLock, field: CloudField(prefix: nil, placeholder: Strings.CloudEmail.emailPlaceholder),
                   title: Strings.CloudEmail.emailTitle, body: L.onboarding_welcomeEmailBody,
                   primary: Strings.CloudEmail.send)
        field.text.text = email
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-email-step"
        primary.accessibilityIdentifier = "cloud-email-send"
        primary.titles = [Strings.CloudEmail.send, Strings.CloudEmail.send(in: Self.longestWait)]
        field.text.accessibilityIdentifier = "cloud-email-address"
        field.text.accessibilityLabel = L.native_cloudOnboarding_emailLabel
        field.text.keyboardType = .emailAddress
        field.text.textContentType = .emailAddress
        field.text.returnKeyType = .send
        primary.action = { [weak self] in await self?.send() }
    }

    var address: String { (field.text.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }

    @discardableResult
    override func update() -> Bool {
        let wait = sendAt.map { $0.timeIntervalSince(now()) } ?? 0
        primary.title = wait > 0 ? Strings.CloudEmail.send(in: wait) : Strings.CloudEmail.send
        primary.isEnabled = wait <= 0 && !address.isEmpty
        return wait > 0
    }

    /// The primary button's action; it leaves `isLoading` to the button.
    func send() async {
        let email = address
        Analytics.shared.controlUsed(.emailSendCode, on: .email)
        guard !email.isEmpty else { return say(Strings.CloudEmail.emailMissing) }
        guard email.contains("@") else { return say(Strings.CloudEmail.invalidEmail) }
        say(nil)
        Analytics.shared.cloudSignInStarted(provider: .email)
        do {
            try await CloudAccount.startEmailSignIn(email: email, http: http)
            guard CloudScreens.isShown(self) else { return Analytics.shared.cloudSignInCancelled(provider: .email) }
            let code = CloudEmailCodeViewController(context: context, email: email, http: http, sentAt: now())
            code.now = now
            CloudScreens.pushTyping(code, on: navigationController)
        } catch {
            Analytics.shared.cloudSignInFailed(error, provider: .email)
            say(Strings.CloudEmail.failure(error))
            if let ends = waitEnds(error) { sendAt = ends; tick() }
        }
    }
}

/// Sign in with email, the second step: the 6-digit code sent to the
/// address, checked as soon as the field has all six
/// (`POST /v1/auth/email/verify`), then the servers as after any sign-in.
///
/// The field is one plain `UITextField`: a number pad, `.oneTimeCode`, so
/// iOS offers a code from Messages or Apple Mail over the keyboard, and
/// its own edit menu pastes. However text gets in (a key, that
/// suggestion, Paste), the field then holds the code in it and nothing
/// else (`EmailCode.entered`): "Your code is 493021" pasted is `493021`,
/// checked as typing the sixth digit is. The app itself never reads the
/// pasteboard, so iOS asks no "Allow Paste".
///
/// Under Verify, in the order the person is likely to want them: Resend
/// code, which waits a minute after each code sent, its title counting
/// down; then Change email, the way out of the step, back to the address.
final class CloudEmailCodeViewController: CloudEmailStepViewController {
    override var onboardingStep: AnalyticsEvent.OnboardingStep? { .emailCode }
    static let length = EmailCode.length
    /// Between codes sent.
    static let resendInterval: TimeInterval = 60

    let email: String
    /// Change email, the last action.
    var change: RoundButton? { tertiary }
    /// When Resend code can be used: a minute after the last code sent, or
    /// when a `429` says.
    private(set) var resendAt: Date
    /// When Verify can be used again after a `429`.
    private(set) var verifyAt: Date?
    /// What the field held after the last edit.
    private var entered = ""
    // The first verification continues Send code. After a failure, each retry is a new attempt.
    private var waitingForCode = true

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if waitingForCode && !CloudScreens.isShown(self) {
            waitingForCode = false
            Analytics.shared.cloudSignInCancelled(provider: .email)
        }
    }

    init(context: AppContext, email: String, http: any HTTPTransport, sentAt: Date) {
        self.email = email
        resendAt = sentAt.addingTimeInterval(Self.resendInterval)
        super.init(context: context, http: http, scene: .tickets, field: CloudField(prefix: nil, placeholder: Strings.CloudEmail.codePlaceholder),
                   title: Strings.CloudEmail.codeTitle, body: Strings.CloudEmail.codeMessage(email), primary: Strings.CloudEmail.verify,
                   secondary: Strings.CloudEmail.resend, tertiary: Strings.CloudEmail.changeEmail)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-email-code-step"
        primary.accessibilityIdentifier = "cloud-email-verify"
        primary.titles = [Strings.CloudEmail.verify, Strings.CloudEmail.verify(in: Self.longestWait)]
        secondary?.accessibilityIdentifier = "cloud-email-resend"
        tertiary?.accessibilityIdentifier = "cloud-email-change"
        field.text.accessibilityIdentifier = "cloud-email-code"
        field.text.accessibilityLabel = Strings.CloudEmail.codePlaceholder
        field.text.keyboardType = .numberPad
        field.text.textContentType = .oneTimeCode
        field.text.clearButtonMode = .never
        tertiary?.onTap = { [weak self] in
            Analytics.shared.controlUsed(.emailCodeChangeEmail, on: .emailCode)
            self?.placeLeavesByOwnControl()
            self?.navigationController?.popViewController(animated: true)
        }
        primary.action = { [weak self] in await self?.verify() }
        secondary?.action = { [weak self] in await self?.resend() }
    }

    var code: String { field.text.text ?? "" }

    @discardableResult
    override func update() -> Bool {
        let date = now()
        let verifyWait = verifyAt.map { $0.timeIntervalSince(date) } ?? 0
        let resendWait = resendAt.timeIntervalSince(date)
        primary.title = verifyWait > 0 ? Strings.CloudEmail.verify(in: verifyWait) : Strings.CloudEmail.verify
        primary.isEnabled = verifyWait <= 0 && code.count == Self.length
        secondary?.title = resendWait > 0 ? Strings.CloudEmail.resend(in: resendWait) : Strings.CloudEmail.resend
        secondary?.isEnabled = resendWait <= 0
        return verifyWait > 0 || resendWait > 0
    }

    /// The field after any edit holds the code in what is there now, or
    /// its digits so far (`EmailCode.entered`); the sixth digit checks the
    /// code at once, however it arrived.
    override func edited() {
        let digits = EmailCode.entered(code, after: entered)
        if digits != code { field.text.text = digits }
        // A key past the sixth changes nothing, and checks nothing again.
        let changed = digits != entered
        entered = digits
        say(nil)
        update()
        if changed, digits.count == Self.length, primary.isEnabled { primary.tapped() }
    }

    /// The primary button's action; it leaves `isLoading` to the button.
    func verify() async {
        let code = code
        guard code.count == Self.length else { return }
        Analytics.shared.controlUsed(.emailCodeVerify, on: .emailCode)
        if !waitingForCode { Analytics.shared.cloudSignInStarted(provider: .email) }
        waitingForCode = false
        say(nil)
        do {
            let account = try await CloudAccount.signIn(email: email, code: code, http: http)
            // The keyboard stays while the servers are read, and goes down with the push; Verify spins until then.
            if await CloudScreens.signedIn(account, method: .email, context: context, from: self) { await CloudScreens.gone(self) }
        } catch {
            Analytics.shared.cloudSignInFailed(error, provider: .email)
            say(Strings.CloudEmail.failure(error))
            if let ends = waitEnds(error) { verifyAt = ends } else { clear() }
            tick()
        }
    }

    /// Resend code's action: another code to the same address, and a
    /// minute's wait again, which its title counts down from at once.
    func resend() async {
        Analytics.shared.controlUsed(.emailCodeResend, on: .emailCode)
        say(nil)
        do {
            try await CloudAccount.startEmailSignIn(email: email, http: http)
            resendAt = now().addingTimeInterval(Self.resendInterval)
            clear()
            UIAccessibility.post(notification: .announcement, argument: Strings.CloudEmail.resent)
        } catch {
            say(Strings.CloudEmail.failure(error))
            if let ends = waitEnds(error) { resendAt = max(resendAt, ends) }
        }
        tick()
    }

    /// An empty field, for the next code.
    private func clear() {
        field.text.text = ""
        entered = ""
    }
}
#endif
