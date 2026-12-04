#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Reserve your team handle (happy-desktop's waitlist): an account on no
/// server yet picks the handle its team will use, in its first sign-in's
/// place. The tickets over the title, where the first screen's slides
/// keep their art (`keepsArtWithSlides`); the `@handle` field checked as
/// the person pauses typing, as Create your server's is, in a status line
/// whose room is always kept; Reserve my team's handle once it is free.
/// No picture and no setup steps. Back leaves Happy Cloud (and signs out,
/// `signsOutOnBack`).
///
/// Reserving asks for the server as Create does (`POST /v1/servers`, the
/// handle alone), then You're on the waitlist takes this step's place. It
/// adds nothing to the app and opens nothing: the server is the team's
/// once there's room.
final class CloudReserveViewController: CloudStageViewController, UITextFieldDelegate {
    private let account: CloudAccount
    let field = CloudField(prefix: "@", placeholder: Strings.CloudConnect.namePlaceholder)
    let status = CloudStageViewController.bodyLabel("")
    private var checking: Task<Void, Never>?
    /// The requests' stand-ins in the harness's screenshots.
    var reserve: ((String) async throws -> CloudServer)?
    var availability: ((String) async throws -> CloudAccount.Availability)?

    init(context: AppContext, account: CloudAccount) {
        self.account = account
        super.init(context: context, scene: .tickets, title: Strings.CloudWaitlist.reserveTitle, body: Strings.CloudWaitlist.reserveMessage,
                   primary: Strings.CloudWaitlist.reserveAction)
        keepsArtWithSlides = true
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-reserve"
        primary.accessibilityIdentifier = "cloud-reserve-save"
        primary.isEnabled = false
        field.text.accessibilityIdentifier = "cloud-reserve-name"
        field.text.accessibilityLabel = Strings.CloudConnect.serverName
        field.text.returnKeyType = .done
        field.text.delegate = self
        field.text.addTarget(self, action: #selector(edited), for: .editingChanged)
        primary.action = { [weak self] in await self?.reserveHandle() }
        status.accessibilityIdentifier = "cloud-reserve-status"
        for subview in [field, status] as [UIView] { content.addSubview(subview) }
    }

    /// The field takes the keyboard only when tapped: the step comes in
    /// with its art where the welcome's was, nothing moved by a keyboard.
    override var typingField: UITextField? { field.text.isFirstResponder ? field.text : nil }

    private var name: String { Strings.HappyCloud.bareName(field.text.text ?? "") }

    private func say(_ text: String, problem: Bool = false) {
        status.string = problem ? "" : text
        warn(problem ? text : nil)
        relayout()
    }

    /// As Create your server's: idle, Checking…, available, or taken,
    /// reserved and invalid in the toast.
    @objc func edited() {
        checking?.cancel()
        primary.isEnabled = false
        say("")
        let name = name
        guard !name.isEmpty else { return }
        guard HappyCloud.isValidName(name) else { return say(Strings.CloudConnect.invalidName, problem: true) }
        say(Strings.CloudConnect.checking)
        let ask = availability ?? { [account] in try await account.availability($0) }
        checking = Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(300))
            guard !Task.isCancelled else { return }
            let answer: Result<CloudAccount.Availability, any Error>
            do { answer = .success(try await ask(name)) } catch { answer = .failure(error) }
            guard !Task.isCancelled, let self, self.name == name else { return }
            switch answer {
            case .success(.available):
                say(Strings.CloudConnect.available(name))
                primary.isEnabled = true
            case .success(let answer): say(Strings.CloudConnect.unavailable(answer, name: name) ?? "", problem: true)
            case .failure(CloudAccountError.signInRequired): CloudScreens.signedOut(context: context, from: self)
            case .failure(let error): say(Strings.HappyCloud.failure(error), problem: true)
            }
        }
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if primary.isEnabled { primary.tapped() }
        return false
    }

    /// The field, and the hint's two lines kept, so typing never moves the page.
    private func items(width: CGFloat, steady: Bool = false) -> [CloudColumnLayout.Item] {
        [
            .init(height: CloudField.height),
            .init(height: steady ? Self.statusRoom : Self.statusHeight(status, width: width), gap: 12),
        ]
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }
    override func steadyContentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width, steady: true), width: width).height }

    override func layoutContent() {
        let frames = CloudColumnLayout.stack(items(width: content.bounds.width), width: content.bounds.width).frames
        field.setLayoutFrame(frames[0])
        status.setLayoutFrame(frames[1])
    }

    /// The primary button's action (`RoundButton` spins meanwhile): the
    /// handle asked for, then You're on the waitlist in this step's place.
    func reserveHandle() async {
        let name = name
        guard HappyCloud.isValidName(name) else { return say(Strings.CloudConnect.invalidName, problem: true) }
        warn(nil)
        field.text.isEnabled = false
        defer { field.text.isEnabled = true }
        let server: CloudServer
        do {
            if let reserve { server = try await reserve(name) } else { server = try await account.create(name) }
        } catch CloudAccountError.signInRequired {
            return CloudScreens.signedOut(context: context, from: self)
        } catch {
            return say(Strings.HappyCloud.failure(error), problem: true)
        }
        guard CloudScreens.isCurrent(self) else { return }
        let waitlisted = CloudWaitlistedViewController(context: context, name: server.name.isEmpty ? name : server.name) { [account] in
            try? await account.me().email
        }
        waitlisted.signsOutOnBack = signsOutOnBack
        CloudScreens.replace(from: self, with: waitlisted)
    }
}

/// You're on the waitlist, once a handle is reserved: who will write and
/// to where (the account's email, bold, read once), and the handle's card
/// (`CloudWaitlistCard`). Done closes Happy Cloud; nothing was added.
final class CloudWaitlistedViewController: CloudStageViewController {
    let card: CloudWaitlistCard
    private let email: () async -> String?

    init(context: AppContext, name: String, email: @escaping () async -> String?) {
        card = CloudWaitlistCard(name: name)
        self.email = email
        super.init(context: context, scene: .snail, title: Strings.CloudWaitlist.title, body: Strings.CloudWaitlist.body(email: nil),
                   primary: Strings.CloudWaitlist.done)
        keepsArtWithSlides = true
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-reserved"
        navigationItem.rightBarButtonItem = StartMenu.helpButton(from: self, identifier: "cloud-access-more")
        primary.accessibilityIdentifier = "cloud-waitlist-done"
        primary.onTap = { [weak self] in self?.done() }
        content.addSubview(card.row)
        Task { [weak self] in
            guard let self else { return }
            let email = await email()
            CloudWaitlistCard.say(email: email, on: bodyLabel)
            relayout()
        }
    }

    private func done() {
        context.account.cancelAddingAccount()
        CloudScreens.finish(from: self, opened: false)
    }

    override func contentHeight(width: CGFloat) -> CGFloat { card.row.height }
    override func layoutContent() { card.row.setLayoutFrame(content.bounds) }
}

/// The waitlist's card: the server's placeholder picture, seeded by its
/// name as the server's own will be, `@handle`, and "Reserved for your
/// team". Nothing to tap. With the line over it, naming the email bold.
@MainActor
final class CloudWaitlistCard {
    let row = CloudServerRow()

    init(name: String) {
        let handle = HappyCloud.handle(name)
        row.state = .plain
        row.title.string = handle
        row.subtitle.string = Strings.CloudWaitlist.reserved
        row.isAccessibilityElement = true
        row.accessibilityLabel = "\(handle), \(Strings.CloudWaitlist.reserved)"
        row.accessibilityIdentifier = "cloud-waitlist-card"
        let side = CloudServerRowLayout.Metrics.picture
        row.picture.image = AvatarPlaceholderImages.cached(seed: name, side: side) ?? AvatarPlaceholderImages.pending(side: side)
        Task { [weak row] in
            guard let image = await AvatarPlaceholderImages.image(seed: name, side: side) else { return }
            row?.picture.image = image
        }
    }

    /// The line over the card: who will write, to `email` in bold where
    /// it is known.
    static func say(email: String?, on label: StyledLabel) {
        label.string = Strings.CloudWaitlist.body(email: email)
        label.decoration = { text in
            StartGalleryView.noOrphan(text)
            guard let email, !email.isEmpty else { return }
            let range = (text.string as NSString).range(of: email)
            guard range.location != NSNotFound else { return }
            text.enumerateAttribute(.font, in: range) { value, part, _ in
                guard let font = value as? UIFont else { return }
                text.addAttribute(.font, value: Fonts.ui(.semiBold, size: font.pointSize), range: part)
            }
        }
    }
}
#endif
