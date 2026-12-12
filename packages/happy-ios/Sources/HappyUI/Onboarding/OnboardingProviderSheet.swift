#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import HappyWire
import UIKit

/// One provider's sheet in onboarding's AI step (happy-desktop
/// CloudOnboardingProviderDialog.tsx), and nothing about any other: its
/// mark and name with a close button, the save line (where the account is
/// kept, with the switch where the role allows both), Connect with where
/// the provider has more than one way, then that way's steps: ChatGPT's
/// code to enter at OpenAI, which finishes by itself; Claude's setup
/// token; an API key; Bedrock's key or AWS keys; a custom endpoint. Once
/// connected it says so, with Add another (the same form again) and Done.
/// Secrets are sent once and kept nowhere here. Like the provider sign-in
/// pages it is a column of stacked parts, read top to bottom.
final class OnboardingProviderSheetViewController: UIViewController, UITextFieldDelegate {
    private typealias Text = Strings.CloudOnboarding.Provider

    private let client: AgentClient
    private let provider: ProviderRow.Provider
    private var ways: [ProviderRow.Way]
    private var destinations: [CloudProvider.Destination]
    private let server: String
    /// Something was connected, under the credential vendor it was saved
    /// as (nil for a custom endpoint): the step reads its rows and
    /// onboarding again.
    private let added: (String?) -> Void
    /// The server has no such sign-in: it is offered no more.
    var unavailable: ((CloudSignIn.CLI) -> Void)?

    private enum Phase { case idle, busy, waiting, done }
    private var phase = Phase.idle
    private var way: ProviderRow.Way
    private var saveTo: CloudProvider.Destination
    /// Bedrock signs with AWS access keys rather than a Bedrock API key.
    private var awsKeys = false
    private var signIn: CloudSignIn?
    private var follow: Task<Void, Never>?

    private let scroll = UIScrollView()
    private let column = UIStackView()
    private let saveIcon = UIImageView()
    private let saveText = UILabel()
    private let saveSwitch = UIButton(type: .system)
    private let saveLine = UIStackView()
    private let wayPart = UIStackView()
    private let segments = UISegmentedControl()
    private let wayNote = UILabel()
    private let body = UIStackView()
    private let problem = UILabel()
    private let actions = UIStackView()
    private var fields: [String: UITextField] = [:]
    // ChatGPT's plan, updated in place as its sign-in moves.
    private let code = UILabel()
    private let codeSpinner = UIActivityIndicatorView(style: .medium)
    private var copyButton: UIButton?
    private var openButton: UIButton?
    private let waitSpinner = UIActivityIndicatorView(style: .medium)
    private let waitText = UILabel()
    private var tryAgainButton: UIButton?

    init(client: AgentClient, row: ProviderRow, destinations: [CloudProvider.Destination], server: String, added: @escaping (String?) -> Void) {
        self.client = client
        provider = row.provider
        ways = row.ways
        self.destinations = destinations
        self.server = server
        self.added = added
        way = row.ways.first ?? .key
        // The team's where the role allows it, as desktop opens it; Bedrock's
        // and a custom endpoint are the team's alone.
        saveTo = destinations.contains(.team) ? .team : .mine
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { follow?.cancel() }

    /// As a sheet over the step, as tall as what it shows.
    func inSheet() -> UIViewController {
        modalPresentationStyle = .pageSheet
        if let sheet = sheetPresentationController {
            sheet.detents = [.custom(identifier: .init("fits")) { [weak self] context in
                min(context.maximumDetentValue, self?.fittingHeight ?? 480)
            }, .large()]
            sheet.prefersGrabberVisible = true
            sheet.preferredCornerRadius = 38
        }
        return self
    }

    private var fittingHeight: CGFloat {
        let width = view.bounds.width > 0 ? view.bounds.width : UIScreen.main.bounds.width
        let size = column.systemLayoutSizeFitting(CGSize(width: width - 40, height: 0), withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel)
        return ceil(size.height) + 20 + 24 + view.safeAreaInsets.bottom
    }

    // MARK: Building

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "provider-sheet"
        view.backgroundColor = UIColor(Palette.onboardingSheet)
        scroll.alwaysBounceVertical = false
        scroll.keyboardDismissMode = .interactive
        scroll.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scroll)
        column.axis = .vertical
        column.spacing = 0
        column.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(column)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            column.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 20),
            column.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -24),
            column.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: 20),
            column.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -20),
        ])

        column.addArrangedSubview(header())
        column.setCustomSpacing(12, after: column.arrangedSubviews[0])
        buildSaveLine()
        column.addArrangedSubview(saveLine)
        column.setCustomSpacing(18, after: saveLine)
        buildWayPart()
        column.addArrangedSubview(wayPart)
        column.setCustomSpacing(20, after: wayPart)
        body.axis = .vertical
        body.spacing = 18
        column.addArrangedSubview(body)
        column.setCustomSpacing(10, after: body)
        problem.font = Self.font(.regular, 14)
        problem.textColor = UIColor(Palette.textDestructive)
        problem.numberOfLines = 0
        problem.accessibilityIdentifier = "provider-sheet-problem"
        column.addArrangedSubview(problem)
        column.setCustomSpacing(24, after: problem)
        actions.axis = .horizontal
        actions.spacing = 10
        actions.distribution = .fillEqually
        column.addArrangedSubview(actions)
        render(rebuild: true)
        if way == .plan { startSignIn() }
    }

    private func header() -> UIView {
        let mark = UIImageView(image: OnboardingProviderMark.tile(provider, side: 36))
        mark.layer.cornerRadius = 10
        mark.layer.cornerCurve = .continuous
        mark.clipsToBounds = true
        mark.layer.borderWidth = 1
        mark.layer.borderColor = UIColor(Palette.startText).withAlphaComponent(0.06).cgColor
        let name = UILabel()
        name.text = Text.name(provider)
        name.font = Self.font(.semiBold, 20)
        name.textColor = UIColor(Palette.startText)
        name.accessibilityTraits = .header
        var look = UIButton.Configuration.gray()
        look.image = UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 13, weight: .semibold))
        look.cornerStyle = .capsule
        look.baseForegroundColor = UIColor(Palette.startText).withAlphaComponent(0.6)
        let close = UIButton(configuration: look, primaryAction: UIAction { [weak self] _ in self?.close() })
        close.accessibilityLabel = Text.close
        close.accessibilityIdentifier = "provider-sheet-close"
        let row = UIStackView(arrangedSubviews: [mark, name, close])
        row.spacing = 12
        row.alignment = .center
        NSLayoutConstraint.activate([
            mark.widthAnchor.constraint(equalToConstant: 36), mark.heightAnchor.constraint(equalToConstant: 36),
            close.widthAnchor.constraint(equalToConstant: 32), close.heightAnchor.constraint(equalToConstant: 32),
            row.heightAnchor.constraint(equalToConstant: 44),
        ])
        return row
    }

    private func buildSaveLine() {
        saveIcon.tintColor = UIColor(Palette.startText).withAlphaComponent(0.6)
        saveIcon.contentMode = .center
        saveIcon.setContentHuggingPriority(.required, for: .horizontal)
        saveText.font = Self.font(.regular, 14)
        saveText.textColor = UIColor(Palette.startText).withAlphaComponent(0.8)
        saveText.numberOfLines = 0
        saveText.accessibilityIdentifier = "provider-sheet-save"
        var look = UIButton.Configuration.plain()
        look.contentInsets = .zero
        saveSwitch.configuration = look
        saveSwitch.tintColor = UIColor(red: 0.263, green: 0.22, blue: 0.792, alpha: 1)
        saveSwitch.setContentHuggingPriority(.required, for: .horizontal)
        saveSwitch.setContentCompressionResistancePriority(.required, for: .horizontal)
        saveSwitch.accessibilityIdentifier = "provider-sheet-save-switch"
        saveSwitch.addAction(UIAction { [weak self] _ in self?.flipSaveTo() }, for: .touchUpInside)
        for part in [saveIcon, saveText, saveSwitch] { saveLine.addArrangedSubview(part) }
        saveLine.spacing = 8
        saveLine.alignment = .center
        saveLine.isLayoutMarginsRelativeArrangement = true
        saveLine.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 10, leading: 12, bottom: 10, trailing: 12)
        saveLine.backgroundColor = UIColor(Palette.startText).withAlphaComponent(0.04)
        saveLine.layer.cornerRadius = 14
        saveLine.layer.cornerCurve = .continuous
    }

    private func buildWayPart() {
        wayPart.axis = .vertical
        wayPart.spacing = 8
        wayPart.addArrangedSubview(Self.label(Text.connectWith))
        for (index, option) in ways.enumerated() {
            segments.insertSegment(withTitle: Text.wayLabel(provider, option), at: index, animated: false)
        }
        segments.selectedSegmentIndex = ways.firstIndex(of: way) ?? 0
        segments.accessibilityIdentifier = "provider-sheet-ways"
        segments.addAction(UIAction { [weak self] _ in self?.wayPicked() }, for: .valueChanged)
        segments.heightAnchor.constraint(equalToConstant: 40).isActive = true
        wayPart.addArrangedSubview(segments)
        wayNote.font = Self.font(.regular, 14)
        wayNote.textColor = UIColor(Palette.startText).withAlphaComponent(0.6)
        wayNote.numberOfLines = 0
        wayPart.addArrangedSubview(wayNote)
    }

    func updateDestinations(_ allowed: [CloudProvider.Destination]) {
        guard allowed != destinations else { return }
        destinations = allowed
        guard phase == .idle else { return }
        if provider == .bedrock || provider == .custom {
            if !allowed.contains(.team) { dismiss(animated: true) }
        } else if !allowed.contains(saveTo) {
            saveTo = allowed.first ?? .mine
        }
        render(rebuild: false)
    }

    // MARK: Showing

    /// The sheet as it stands; `rebuild` makes the way's body again (a new
    /// way, the done state, or the form again).
    private func render(rebuild: Bool) {
        let done = phase == .done
        let busy = phase == .busy
        let team = saveTo == .team || provider == .bedrock || provider == .custom
        saveIcon.image = UIImage.icon(.ionicons(team ? "people-outline" : "person-outline"), size: 16)
        saveText.text = provider == .bedrock ? Text.savedBedrock : team ? Text.savedTeam(server) : Text.savedPrivate
        saveSwitch.configuration?.attributedTitle = AttributedString(team ? Text.keepPrivate : Text.shareWithTeam,
                                                                     attributes: AttributeContainer([.font: Self.font(.semiBold, 14)]))
        saveSwitch.isHidden = done || !switchable
        saveSwitch.isEnabled = !busy
        wayPart.isHidden = done || ways.count < 2
        segments.isEnabled = !busy
        wayNote.text = Text.wayNote(provider, way)
        isModalInPresentation = busy
        if rebuild {
            body.arrangedSubviews.forEach { $0.removeFromSuperview() }
            fields = [:]
            for part in done ? [success()] : form() { body.addArrangedSubview(part) }
        }
        for field in fields.values { field.isEnabled = !busy }
        // The plan's failure is said in its own step.
        problem.isHidden = way == .plan && !done
        updateSignIn()
        renderActions()
        if let sheet = sheetPresentationController, view.window != nil {
            view.layoutIfNeeded()
            sheet.animateChanges { sheet.invalidateDetents() }
        }
    }

    /// Where the account is kept can change: the role allows both, and the
    /// provider isn't the team's alone.
    private var switchable: Bool {
        destinations.contains(.team) && destinations.contains(.mine) && provider != .bedrock && provider != .custom
    }

    private func renderActions() {
        actions.arrangedSubviews.forEach { $0.removeFromSuperview() }
        if phase == .done {
            actions.addArrangedSubview(Self.button(Text.addAnother, prominent: false, id: "provider-sheet-another") { [weak self] in self?.addAnother() })
            actions.addArrangedSubview(Self.button(Text.done, prominent: true, id: "provider-sheet-done") { [weak self] in self?.dismiss(animated: true) })
            return
        }
        // ChatGPT's plan finishes by itself: no button under it.
        guard way != .plan else { return actions.isHidden = true }
        actions.isHidden = false
        let title = switch (way, provider) {
        case (.token, _): Text.connect
        case (.endpoint, _): Text.addEndpoint
        case (_, .bedrock): Text.addKeys
        default: Text.addKey
        }
        let submit = Self.button(title, prominent: true, id: "provider-sheet-submit") { [weak self] in self?.submit() }
        submit.configuration?.showsActivityIndicator = phase == .busy
        submit.isEnabled = phase != .busy
        actions.addArrangedSubview(submit)
    }

    private func success() -> UIView {
        let ring = UIView()
        ring.backgroundColor = UIColor(red: 0.89, green: 0.96, blue: 0.918, alpha: 1)
        ring.layer.cornerRadius = 28
        let check = UIImageView(image: UIImage(systemName: "checkmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 24, weight: .bold)))
        check.tintColor = UIColor(Palette.onboardingConnected)
        check.translatesAutoresizingMaskIntoConstraints = false
        ring.addSubview(check)
        NSLayoutConstraint.activate([
            ring.widthAnchor.constraint(equalToConstant: 56), ring.heightAnchor.constraint(equalToConstant: 56),
            check.centerXAnchor.constraint(equalTo: ring.centerXAnchor), check.centerYAnchor.constraint(equalTo: ring.centerYAnchor),
        ])
        let title = UILabel()
        title.text = Text.connected(provider)
        title.font = Self.font(.semiBold, 20)
        title.textColor = UIColor(Palette.startText)
        title.accessibilityIdentifier = "provider-sheet-connected"
        let detail = UILabel()
        detail.text = Text.connectedDetail(provider, way, team: saveTo == .team || provider == .bedrock || provider == .custom, server: server)
        detail.font = Self.font(.regular, 15)
        detail.textColor = UIColor(Palette.startText).withAlphaComponent(0.65)
        detail.numberOfLines = 0
        detail.textAlignment = .center
        let stack = UIStackView(arrangedSubviews: [ring, title, detail])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 6
        stack.setCustomSpacing(14, after: ring)
        stack.isLayoutMarginsRelativeArrangement = true
        stack.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 8, leading: 8, bottom: 0, trailing: 8)
        return stack
    }

    /// The way's own steps.
    private func form() -> [UIView] {
        switch (way, provider) {
        case (.plan, _):
            code.font = UIFont(name: FontFace.mono.rawValue, size: 22) ?? .monospacedSystemFont(ofSize: 22, weight: .regular)
            code.textColor = UIColor(Palette.startText)
            code.accessibilityIdentifier = "provider-device-code"
            let copy = Self.small(Text.copy, dark: false, id: "provider-device-copy") { [weak self] in self?.copyCode() }
            copyButton = copy
            let codeRow = UIStackView(arrangedSubviews: [codeSpinner, code, copy, UIView()])
            codeRow.spacing = 10
            codeRow.alignment = .center
            let open = Self.small(Text.copyAndOpen, dark: true, id: "provider-device-open", external: true) { [weak self] in
                self?.copyCode()
                if let url = self?.signIn?.url { UIApplication.shared.open(url) }
            }
            openButton = open
            waitText.font = Self.font(.regular, 14)
            waitText.numberOfLines = 0
            waitText.accessibilityIdentifier = "provider-device-wait"
            let wait = UIStackView(arrangedSubviews: [waitSpinner, waitText])
            wait.spacing = 8
            wait.alignment = .center
            let again = Self.small(Text.tryAgain, dark: false, id: "provider-device-again") { [weak self] in self?.startSignIn() }
            tryAgainButton = again
            return [
                Self.step(1, Text.copyCode, [codeRow]),
                Self.step(2, Text.enterAtOpenAI, [Self.leading(open)]),
                Self.step(3, Text.comeBack, [wait, Self.leading(again)]),
            ]
        case (.token, _):
            let command = UILabel()
            command.text = Text.command
            command.font = UIFont(name: FontFace.mono.rawValue, size: 15) ?? .monospacedSystemFont(ofSize: 15, weight: .regular)
            command.textColor = UIColor(Palette.startText)
            let copy = Self.small(Text.copy, dark: false, id: "provider-token-copy") { UIPasteboard.general.string = Text.command }
            let commandRow = UIStackView(arrangedSubviews: [command, UIView(), copy])
            commandRow.alignment = .center
            commandRow.isLayoutMarginsRelativeArrangement = true
            commandRow.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 6)
            commandRow.backgroundColor = UIColor(Palette.onboardingField)
            commandRow.layer.cornerRadius = 10
            let token = field("token", placeholder: Text.tokenPlaceholder, secret: true)
            return [
                Self.step(1, Text.runCommand, [commandRow]),
                Self.step(2, Text.pasteToken, [token, Self.note(Text.tokenHint)]),
            ]
        case (.endpoint, _):
            typealias Providers = Strings.Providers
            return [
                Self.labelled(Providers.customName, field("name", placeholder: Providers.customNamePlaceholder)),
                Self.labelled(Providers.customBaseUrl, field("baseUrl", placeholder: "https://api.example.com/v1", keyboard: .URL), note: Providers.customBaseUrlHelp),
                Self.labelled(Providers.customModel, field("model", placeholder: Providers.customModelPlaceholder)),
                Self.labelled(Providers.apiKey, field("apiKey", placeholder: "", secret: true)),
            ]
        case (_, .bedrock):
            let sign = UISegmentedControl(items: [Text.bedrockKey, Text.awsKeys])
            sign.selectedSegmentIndex = awsKeys ? 1 : 0
            sign.accessibilityIdentifier = "provider-sheet-sign-with"
            sign.addAction(UIAction { [weak self, weak sign] _ in
                self?.awsKeys = sign?.selectedSegmentIndex == 1
                self?.problem.text = nil
                self?.render(rebuild: true)
            }, for: .valueChanged)
            let top = Self.labelled(Text.signWith, sign)
            if awsKeys {
                return [
                    top,
                    Self.pair(Self.labelled(Text.accessKeyId, field("accessKeyId", placeholder: Text.accessKeyPlaceholder)),
                              Self.labelled(Text.region, field("region", placeholder: Text.regionPlaceholder))),
                    Self.labelled(Text.secretAccessKey, field("secretAccessKey", placeholder: "", secret: true), note: Text.awsHint),
                ]
            }
            return [
                top,
                Self.pair(Self.labelled(Text.bedrockKey, field("key", placeholder: Text.keyPlaceholder(provider), secret: true)),
                          Self.labelled(Text.region, field("region", placeholder: Text.regionPlaceholder))),
                Self.note(Text.regionHint),
            ]
        default:
            let open = Self.small(Text.open(provider), dark: false, id: "provider-sheet-keys", external: true) { [provider] in
                if let url = Text.keysURL(provider) { UIApplication.shared.open(url) }
            }
            let title = UILabel()
            title.text = Text.noKey
            title.font = Self.font(.semiBold, 15)
            title.textColor = UIColor(Palette.startText)
            let help = UIStackView(arrangedSubviews: [title, Self.note(Text.noKeyNote(provider)), Self.leading(open)])
            help.axis = .vertical
            help.spacing = 6
            return [
                Self.labelled(Text.wayLabel(provider, .key), field("key", placeholder: Text.keyPlaceholder(provider), secret: true), note: Text.keyHint(provider)),
                help,
            ]
        }
    }

    private func field(_ key: String, placeholder: String, secret: Bool = false, keyboard: UIKeyboardType = .asciiCapable) -> UITextField {
        let field = SheetField()
        field.placeholder = placeholder
        field.isSecureTextEntry = secret
        field.keyboardType = keyboard
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.spellCheckingType = .no
        if secret { field.textContentType = .password }
        field.returnKeyType = .done
        field.delegate = self
        field.accessibilityIdentifier = "provider-sheet-\(key)"
        field.addAction(UIAction { [weak self] _ in self?.problem.text = nil }, for: .editingChanged)
        fields[key] = field
        return field
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return false
    }

    // MARK: Acting

    private func close() {
        guard phase != .busy else { return }
        dismiss(animated: true)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        guard isBeingDismissed || presentingViewController == nil else { return }
        abandonSignIn()
    }

    private func wayPicked() {
        guard ways.indices.contains(segments.selectedSegmentIndex) else { return }
        let picked = ways[segments.selectedSegmentIndex]
        guard picked != way else { return }
        abandonSignIn()
        way = picked
        phase = .idle
        problem.text = nil
        render(rebuild: true)
        if way == .plan { startSignIn() }
    }

    /// A sign-in already started was for the other place: it is let go and
    /// started again for this one.
    private func flipSaveTo() {
        guard phase != .busy, switchable else { return }
        saveTo = saveTo == .team ? .mine : .team
        render(rebuild: false)
        if way == .plan { startSignIn() }
    }

    private func addAnother() {
        abandonSignIn()
        way = ways.first ?? .key
        segments.selectedSegmentIndex = 0
        awsKeys = false
        phase = .idle
        problem.text = nil
        render(rebuild: true)
        if way == .plan { startSignIn() }
    }

    private func value(_ key: String) -> String {
        (fields[key]?.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private func submit() {
        guard phase == .idle else { return }
        let client = client
        let send: () async throws -> Void
        var vendor: String?
        switch (way, provider) {
        case (.token, _):
            let token = value("token")
            guard !token.isEmpty else { return }
            let container = saveTo.container(vendor: "claude-code")
            vendor = "claude-code"
            send = { try await client.addCloudCredential(container: container, vendor: "claude-code", kind: "oauth_token", secret: token) }
        case (.endpoint, _):
            let custom = CustomProvider(name: value("name"), baseUrl: value("baseUrl"), model: value("model"), apiKey: value("apiKey"))
            guard custom.isComplete else { return problem.text = Strings.Providers.customBaseUrlHelp }
            send = { try await client.putCustomProvider(custom) }
        case (_, .bedrock) where awsKeys:
            let id = value("accessKeyId"), secret = value("secretAccessKey"), region = value("region")
            guard !id.isEmpty, !secret.isEmpty else { return }
            var keys: [String: JSONValue] = ["accessKeyId": .string(id), "secretAccessKey": .string(secret)]
            if !region.isEmpty { keys["region"] = .string(region) }
            let text = String(decoding: (try? JSONEncoder().encode(JSONValue.object(keys))) ?? Data(), as: UTF8.self)
            vendor = "bedrock"
            send = { try await client.addCloudCredential(container: "bedrock", vendor: "bedrock", kind: "aws_keys", secret: text) }
        case (_, .bedrock):
            let key = value("key"), region = value("region")
            guard !key.isEmpty else { return }
            vendor = "bedrock"
            send = {
                if !region.isEmpty { try await client.setBedrockRegion(region) }
                try await client.addCloudCredential(container: "bedrock", vendor: "bedrock", kind: "api_key", secret: key)
            }
        default:
            let key = value("key")
            guard !key.isEmpty, let keyVendor = ProviderRow.keyVendor(provider) else { return }
            let container = saveTo.container(vendor: keyVendor)
            vendor = keyVendor
            send = { try await client.addCloudCredential(container: container, vendor: keyVendor, kind: "api_key", secret: key) }
        }
        view.endEditing(true)
        problem.text = nil
        phase = .busy
        render(rebuild: false)
        Task { @MainActor [weak self] in
            do {
                try await send()
                self?.connected(vendor: vendor)
            } catch {
                guard let self else { return }
                phase = .idle
                problem.text = ProviderFlows.words(error)
                render(rebuild: false)
            }
        }
    }

    private func connected(vendor: String?) {
        phase = .done
        problem.text = nil
        added(vendor)
        render(rebuild: true)
    }

    // MARK: ChatGPT's plan

    /// Starts (or starts again) ChatGPT's device sign-in into where the
    /// account is kept: the code comes a moment after, from the server.
    private func startSignIn() {
        abandonSignIn()
        phase = .busy
        problem.text = nil
        render(rebuild: false)
        let client = client, container = saveTo.container(vendor: "codex")
        follow = Task { @MainActor [weak self] in
            do {
                let started = try await client.startCloudSignIn(.codex, container: container)
                guard !Task.isCancelled else { return await client.cancelCloudSignIn(.codex) }
                self?.show(started)
                let end = try await client.waitForCloudSignIn(started, tick: { [weak self] next in
                    Task { @MainActor [weak self] in if !Task.isCancelled { self?.show(next) } }
                })
                guard !Task.isCancelled, let self else { return }
                signIn = end
                switch end.status {
                case .succeeded: connected(vendor: "codex")
                case .cancelled: phase = .idle; render(rebuild: false)
                default:
                    phase = .idle
                    problem.text = end.failureText
                    render(rebuild: false)
                }
            } catch is CancellationError {
            } catch {
                guard !Task.isCancelled, let self else { return }
                if AgentClient.unavailable(error) {
                    unavailable?(.codex)
                    ways.removeAll { $0 == .plan }
                }
                phase = .idle
                problem.text = AgentClient.unavailable(error) ? Strings.Providers.notAvailable : ProviderFlows.words(error)
                render(rebuild: false)
            }
        }
    }

    private func show(_ next: CloudSignIn) {
        signIn = next
        if phase == .busy, next.userCode != nil || next.url != nil { phase = .waiting }
        updateSignIn()
    }

    /// The code, the buttons and the wait line as the sign-in stands.
    private func updateSignIn() {
        guard way == .plan, phase != .done else { return }
        let current = signIn.flatMap { $0.ended ? nil : $0 }
        code.text = current?.userCode
        code.isHidden = current?.userCode == nil
        if current?.userCode == nil, problem.text == nil { codeSpinner.startAnimating() } else { codeSpinner.stopAnimating() }
        copyButton?.isHidden = current?.userCode == nil
        openButton?.isEnabled = current?.url != nil
        let stopped = phase == .idle
        waitText.text = stopped ? problem.text ?? Text.waitingOpenAI : Text.waitingOpenAI
        waitText.textColor = stopped && problem.text != nil ? UIColor(Palette.textDestructive) : UIColor(Palette.startText).withAlphaComponent(0.6)
        if stopped { waitSpinner.stopAnimating() } else { waitSpinner.startAnimating() }
        tryAgainButton?.isHidden = !stopped
    }

    private func copyCode() {
        guard let value = signIn?.userCode else { return }
        UIPasteboard.general.string = value
        copyButton?.configuration?.title = Text.copied
    }

    /// Lets go of a sign-in this sheet started, cancelling it on the server.
    private func abandonSignIn() {
        follow?.cancel()
        follow = nil
        guard let running = signIn, !running.ended else { signIn = nil; return }
        signIn = nil
        let client = client
        Task { await client.cancelCloudSignIn(.codex) }
    }

    // MARK: Parts

    static func font(_ face: FontFace, _ size: CGFloat) -> UIFont {
        UIFont(name: face.rawValue, size: size) ?? .systemFont(ofSize: size, weight: face == .semiBold ? .semibold : .regular)
    }

    private static func label(_ text: String) -> UILabel {
        let label = UILabel()
        label.text = text
        label.font = font(.semiBold, 13)
        label.textColor = UIColor(Palette.startText).withAlphaComponent(0.6)
        return label
    }

    private static func note(_ text: String) -> UILabel {
        let label = UILabel()
        label.text = text
        label.font = font(.regular, 14)
        label.textColor = UIColor(Palette.startText).withAlphaComponent(0.6)
        label.numberOfLines = 0
        return label
    }

    private static func labelled(_ title: String, _ control: UIView, note text: String? = nil) -> UIView {
        let stack = UIStackView(arrangedSubviews: [label(title), control] + (text.map { [note($0)] } ?? []))
        stack.axis = .vertical
        stack.spacing = 8
        return stack
    }

    private static func pair(_ wide: UIView, _ narrow: UIView) -> UIView {
        let stack = UIStackView(arrangedSubviews: [wide, narrow])
        stack.spacing = 10
        stack.alignment = .top
        narrow.widthAnchor.constraint(equalTo: wide.widthAnchor, multiplier: 0.55).isActive = true
        return stack
    }

    /// A numbered step: what to do, then what it needs.
    private static func step(_ number: Int, _ title: String, _ parts: [UIView]) -> UIView {
        let n = UILabel()
        n.text = "\(number)."
        n.font = font(.semiBold, 16)
        n.textColor = UIColor(Palette.startText).withAlphaComponent(0.55)
        n.widthAnchor.constraint(equalToConstant: 18).isActive = true
        n.setContentHuggingPriority(.required, for: .horizontal)
        let heading = UILabel()
        heading.text = title
        heading.font = font(.semiBold, 16)
        heading.textColor = UIColor(Palette.startText)
        heading.numberOfLines = 0
        let content = UIStackView(arrangedSubviews: [heading] + parts)
        content.axis = .vertical
        content.spacing = 8
        let row = UIStackView(arrangedSubviews: [n, content])
        row.spacing = 10
        row.alignment = .top
        return row
    }

    /// A button at its own width, at the column's leading edge.
    private static func leading(_ view: UIView) -> UIView {
        let row = UIStackView(arrangedSubviews: [view, UIView()])
        row.alignment = .center
        return row
    }

    private static func small(_ title: String, dark: Bool, id: String, external: Bool = false, action: @escaping () -> Void) -> UIButton {
        var look = dark ? UIButton.Configuration.filled() : UIButton.Configuration.gray()
        look.cornerStyle = .capsule
        look.baseBackgroundColor = dark ? .black : nil
        look.baseForegroundColor = dark ? .white : UIColor(Palette.startText)
        look.attributedTitle = AttributedString(title, attributes: AttributeContainer([.font: font(.semiBold, 15)]))
        look.contentInsets = NSDirectionalEdgeInsets(top: 7, leading: 14, bottom: 7, trailing: 14)
        if external {
            look.image = UIImage(systemName: "arrow.up.forward.square", withConfiguration: UIImage.SymbolConfiguration(pointSize: 12, weight: .semibold))
            look.imagePlacement = .trailing
            look.imagePadding = 6
        }
        let button = UIButton(configuration: look, primaryAction: UIAction { _ in action() })
        button.accessibilityIdentifier = id
        return button
    }

    private static func button(_ title: String, prominent: Bool, id: String, action: @escaping () -> Void) -> UIButton {
        var look = prominent ? UIButton.Configuration.filled() : UIButton.Configuration.gray()
        look.cornerStyle = .capsule
        look.baseBackgroundColor = prominent ? .black : nil
        look.baseForegroundColor = prominent ? .white : UIColor(Palette.startText)
        look.attributedTitle = AttributedString(title, attributes: AttributeContainer([.font: font(.semiBold, 17)]))
        let button = UIButton(configuration: look, primaryAction: UIAction { _ in action() })
        button.accessibilityIdentifier = id
        button.heightAnchor.constraint(equalToConstant: 52).isActive = true
        return button
    }
}

/// A field in the sheet: a rounded box, its text inset.
private final class SheetField: UITextField {
    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(Palette.onboardingField)
        layer.cornerRadius = 14
        layer.cornerCurve = .continuous
        layer.borderWidth = 1
        layer.borderColor = UIColor(Palette.startText).withAlphaComponent(0.1).cgColor
        font = OnboardingProviderSheetViewController.font(.regular, 17)
        textColor = UIColor(Palette.startText)
        clearButtonMode = .whileEditing
        heightAnchor.constraint(equalToConstant: 50).isActive = true
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func textRect(forBounds bounds: CGRect) -> CGRect { bounds.insetBy(dx: 14, dy: 0) }
    override func editingRect(forBounds bounds: CGRect) -> CGRect { bounds.insetBy(dx: 14, dy: 0) }
    override func placeholderRect(forBounds bounds: CGRect) -> CGRect { bounds.insetBy(dx: 14, dy: 0) }
}
#endif
