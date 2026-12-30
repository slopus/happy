#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// The teammates gate: inviting people by email (`POST /v0/invites`), one
/// address after another, each a row under the field once sent: Sent with
/// a check, or Share Link where its email didn't go out. A server that
/// can't send email (`email_not_configured`) makes a link instead, shared
/// from the share sheet. The first invite completes the gate, but the step
/// stays (`holds`) for more until Continue. A server without the route
/// sends the person to the web. Skip for now, a ghost pill, while
/// optional and nothing is sent. Send Invite is always enabled: without
/// an address it shakes the field. The invites sent scroll under the title while the actions
/// stay put (`pinsActions`).
final class OnboardingTeammatesViewController: CloudStageViewController, UITextFieldDelegate, OnboardingStepScreen {
    private let session: Session
    private let web: URL?
    let emailField = CloudField(prefix: nil, placeholder: Strings.CloudOnboarding.emailPlaceholder)

    struct Sent {
        var email: String?
        var invite: TeamInvite
    }
    private(set) var sent: [Sent] = []
    private var rows: [CloudServerRow] = []
    /// No email from this server: links only.
    private var linksOnly = false
    /// No invite route on this server: the web.
    private var unsupported = false
    /// The toast says what went wrong, gone once the address changes.
    private var saysProblem = false

    init(context: AppContext, session: Session, handle: String, optional: Bool, web: URL?) {
        self.session = session
        self.web = web
        super.init(context: context, scene: .openHands, title: Strings.CloudOnboarding.teammatesTitle, body: Strings.CloudOnboarding.teammatesBody(handle),
                   primary: Strings.CloudOnboarding.sendInvite, secondary: optional ? Strings.CloudOnboarding.skipAction : nil)
        secondaryInBar = true
        // However many are sent, Send Invite and Continue stay in place.
        pinsActions = true
        raisesHeader = true
    }

    /// The gate was done when the step came, or turned done on it.
    private var gateDone = false

    /// Continue once the field is empty, as after a send; more can still
    /// be sent.
    func showDone(_ leave: @escaping @MainActor () -> Void) {
        gateDone = true
        update()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-teammates"
        primary.accessibilityIdentifier = "onboarding-primary"
        primary.titles = [Strings.CloudOnboarding.sendInvite, Strings.CloudOnboarding.shareInviteLink, Strings.CloudOnboarding.openWeb, Strings.CloudOnboarding.continueAction]
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.action = { [weak self] in await self?.primaryTapped() }
        let field = emailField.text
        field.keyboardType = .emailAddress
        field.textContentType = .emailAddress
        field.returnKeyType = .send
        // No suggestions row coming and going over the keyboard while typing.
        field.autocorrectionType = .no
        field.spellCheckingType = .no
        field.accessibilityIdentifier = "onboarding-invite-email"
        field.accessibilityLabel = Strings.CloudOnboarding.emailLabel
        field.delegate = self
        field.addTarget(self, action: #selector(edited), for: .editingChanged)
        content.addSubview(emailField)
        update()
    }

    /// The words come first; the keyboard waits for a tap on the field.
    /// With it up, Send Invite and Skip for now ride right over it, the
    /// step's bottom margin away (Steve, 2026-12-15).
    override var typingField: UITextField? { nil }

    // MARK: Inviting

    private var email: String { (emailField.text.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }

    @objc func edited() {
        if saysProblem { say(nil) }
        update()
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if !email.isEmpty { primary.tapped() }
        return false
    }

    /// Send Invite with an address typed; Continue once one is sent and
    /// the field is empty; Share Invite Link without email; the web
    /// without the route.
    private func update() {
        typealias Text = Strings.CloudOnboarding
        emailField.isHidden = linksOnly || unsupported
        if unsupported {
            primary.title = Text.openWeb
            primary.isEnabled = web != nil
        } else if linksOnly {
            primary.title = sent.isEmpty && !gateDone ? Text.shareInviteLink : Strings.CloudConnect.continueAction
            primary.isEnabled = true
        } else if email.isEmpty, !sent.isEmpty || gateDone {
            primary.title = Strings.CloudConnect.continueAction
            primary.isEnabled = true
        } else {
            primary.title = Text.sendInvite
            // Always tappable: an address that isn't one shakes the field.
            primary.isEnabled = true
        }
        if !sent.isEmpty || gateDone { secondary?.isHidden = true }
        relayout()
    }

    private func primaryTapped() async {
        let used = { (control: AnalyticsEvent.Control) in Analytics.shared.controlUsed(control, on: .gate(.teammates)) }
        if unsupported {
            used(.open)
            if let web { await UIApplication.shared.open(web) }
        } else if linksOnly {
            if sent.isEmpty && !gateDone {
                used(.gateTeammatesCopyLink)
                await invite(email: nil)
            } else {
                used(.gateContinue)
                session.onboarding.send(.leave("teammates"))
            }
        } else if email.isEmpty, !sent.isEmpty || gateDone {
            used(.gateContinue)
            session.onboarding.send(.leave("teammates"))
        } else if EmailAddress.looksValid(email) {
            used(.gateTeammatesSendEmail)
            await invite(email: email)
        } else {
            shakeField()
            emailField.text.becomeFirstResponder()
        }
    }

    func invite(email: String?) async {
        say(nil)
        emailField.text.isEnabled = false
        secondary?.isEnabled = false
        defer { emailField.text.isEnabled = true; secondary?.isEnabled = true; update() }
        let attempt = Analytics.shared.configStarted(email == nil ? .inviteLinkCreate : .inviteEmailSend, on: .gate(.teammates))
        do {
            let invite = try await session.client.invite(email: email)
            attempt.succeeded()
            Analytics.shared.inviteCreated(email: email != nil, owner: false, onboarding: true, connection: session.accountID)
            add(Sent(email: email, invite: invite))
            if email == nil { share(invite, from: rows.last?.join) }
            else { emailField.text.text = "" }
            // The gate is done now; the step holds until Continue.
            try? await session.onboarding.read()
        } catch TeamInviteRefusal.emailNotConfigured {
            attempt.failed(.unsupported)
            linksOnly = true
            say(Strings.CloudOnboarding.noEmail)
        } catch TeamInviteRefusal.unsupported {
            attempt.failed(.unsupported)
            unsupported = true
            say(Strings.CloudOnboarding.invitesOnWeb)
        } catch TeamInviteRefusal.refused(let message) {
            attempt.failed(.refused)
            say(message ?? Strings.CloudOnboarding.inviteFailed)
        } catch {
            attempt.ended(error)
            say(Strings.CloudOnboarding.inviteFailed)
        }
    }

    private func add(_ sent: Sent) {
        typealias Text = Strings.CloudOnboarding
        self.sent.append(sent)
        let row = CloudServerRow(action: Text.shareLink, done: Text.sent)
        let side = CloudServerRowLayout.Metrics.picture
        if let email = sent.email {
            // A long address keeps its start and its domain.
            row.title.decoration = { text in
                text.enumerateAttribute(.paragraphStyle, in: NSRange(location: 0, length: text.length)) { value, range, _ in
                    let style = (value as? NSParagraphStyle)?.mutableCopy() as? NSMutableParagraphStyle ?? NSMutableParagraphStyle()
                    style.lineBreakMode = .byTruncatingMiddle
                    text.addAttribute(.paragraphStyle, value: style, range: range)
                }
            }
            row.title.string = email
            // As desktop's: the address alone, Invited at the end; one not mailed says so under it.
            row.subtitle.string = sent.invite.emailFailed ? Text.emailFailed : ""
            row.state = sent.invite.emailFailed && sent.invite.link != nil ? .join : .joined
            row.picture.image = AvatarPlaceholderImages.cached(seed: email, side: side) ?? AvatarPlaceholderImages.pending(side: side)
            Task { [weak row] in
                guard let image = await AvatarPlaceholderImages.image(seed: email, side: side) else { return }
                row?.picture.image = image
            }
        } else {
            row.title.string = Text.inviteLink
            row.subtitle.string = Text.inviteLinkNote
            row.state = .join
            row.picture.image = Self.linkGlyph
        }
        row.joinLabel = "\(Text.shareLink) \(row.title.string)"
        row.join.accessibilityIdentifier = "onboarding-invite-share-\(rows.count)"
        row.join.onTap = { [weak self, weak row] in
            Analytics.shared.controlUsed(.share, on: .gate(.teammates))
            self?.share(sent.invite, from: row?.join)
        }
        content.addSubview(row)
        rows.append(row)
        relayout()
    }

    /// The invite's link in the share sheet.
    private func share(_ invite: TeamInvite, from source: UIView?) {
        guard let link = invite.link.flatMap(URL.init(string:)) else { return }
        let sheet = UIActivityViewController(activityItems: [link], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = source ?? primary
        present(sheet, animated: true)
    }

    private static let linkGlyph: UIImage? = {
        let side = CloudServerRowLayout.Metrics.picture
        let symbol = UIImage(systemName: "link", withConfiguration: UIImage.SymbolConfiguration(pointSize: 20, weight: .semibold))?
            .withTintColor(UIColor(Palette.startText), renderingMode: .alwaysOriginal)
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in
            UIColor(Palette.startDot).setFill()
            UIRectFill(CGRect(x: 0, y: 0, width: side, height: side))
            guard let symbol else { return }
            symbol.draw(at: CGPoint(x: (side - symbol.size.width) / 2, y: (side - symbol.size.height) / 2))
        }
    }()

    /// Send Invite without an address: the field shakes, as a refused
    /// send does (Shaker.tsx's swings, wider for a field).
    private func shakeField() {
        let shake = ComposerShake(offsets: ComposerShake.shakerKeyframes(amplitude: 8), step: 0.05)
        let animation = CAKeyframeAnimation(keyPath: "transform.translation.x")
        animation.values = shake.values.map { Double($0) }
        animation.keyTimes = shake.keyTimes.map { NSNumber(value: $0) }
        animation.duration = shake.duration
        animation.timingFunctions = Array(repeating: CAMediaTimingFunction(name: .easeInEaseOut), count: max(0, shake.values.count - 1))
        animation.isAdditive = true
        emailField.layer.add(animation, forKey: "shake")
        UINotificationFeedbackGenerator().notificationOccurred(.error)
    }

    func say(_ problem: String?) {
        saysProblem = problem != nil
        warn(problem)
    }

    // MARK: Layout

    /// The field and the invites sent under it.
    private func items(width: CGFloat, steady: Bool = false) -> [CloudColumnLayout.Item] {
        let field = CloudColumnLayout.Item(height: emailField.isHidden ? 0 : CloudField.height)
        let sent = steady ? [] : rows.map { CloudColumnLayout.Item(height: $0.height, gap: 12) }
        return [field] + sent
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }
    override func steadyContentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width, steady: true), width: width).height }

    override func layoutContent() {
        let frames = CloudColumnLayout.stack(items(width: content.bounds.width), width: content.bounds.width).frames
        emailField.setLayoutFrame(frames[0])
        for (index, row) in rows.enumerated() { row.setLayoutFrame(frames[index + 1]) }
    }
}
#endif
