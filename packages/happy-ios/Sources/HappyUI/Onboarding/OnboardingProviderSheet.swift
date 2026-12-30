#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyIcons
import HappyLayout
import HappyWire
import UIKit

/// One provider's sheet in onboarding's AI step (happy-desktop
/// CloudOnboardingProviderDialog.tsx), and nothing about any other: its
/// mark and name with a close button, Connect with where the provider has
/// more than one way, then that way's steps: ChatGPT's one button, which
/// opens OpenAI's page over the app; Claude's setup token; an API key;
/// Bedrock's key or AWS keys; a custom endpoint. Once connected it says
/// so, with Add another (the same form again) and Done.
/// The account goes where `saveTo` says, the team's where the role allows
/// it; only the connected view says where.
/// Secrets are sent once and kept nowhere here. Like the provider sign-in
/// pages it is a column of stacked parts, read top to bottom.
final class OnboardingProviderSheetViewController: UIViewController, UITextFieldDelegate, AnalyticsPlaced {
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
    var startPrivatePlan = false
    var unavailable: ((CloudSignIn.CLI) -> Void)?
    /// The onboarding gate that opened it, if one did.
    var gate: AnalyticsEvent.OnboardingGate?
    var analyticsScreen: AnalyticsEvent.Screen? { .providerAdd }
    /// The connection under way, until it ends.
    private var attempt: ConfigAttempt?

    private enum Phase { case idle, busy, done }
    private var phase = Phase.idle
    private var way: ProviderRow.Way
    private var saveTo: CloudProvider.Destination
    /// Bedrock signs with AWS access keys rather than a Bedrock API key.
    private var awsKeys = false
    private var follow: Task<Void, Never>?
    private lazy var chatGPT = ChatGPTSignIn(client: client, anchor: view)

    private let scroll = UIScrollView()
    private let column = UIStackView()
    private let wayPart = UIStackView()
    private let segments = UISegmentedControl()
    private let wayNote = UILabel()
    private let body = UIStackView()
    private let problem = UILabel()
    private let actions = UIStackView()
    private var fields: [String: UITextField] = [:]
    /// The sheet's height at a width, measured once: the tallest of what it
    /// can show, so it never grows or shrinks as the person picks a way,
    /// types, waits or connects. What grows past it (an error) scrolls.
    private var stable: (width: CGFloat, height: CGFloat)?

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

    /// The step's own side, and what stands between two of the sheet's parts.
    private static let side = StartLayout.Metrics.sidePadding
    private static let band: CGFloat = 16

    /// As a sheet over the step, as tall as the tallest of what it shows.
    func inSheet() -> UIViewController {
        modalPresentationStyle = .pageSheet
        if let sheet = sheetPresentationController {
            sheet.detents = [.custom(identifier: .init("fits")) { [weak self] context in
                min(context.maximumDetentValue, self?.stableHeight ?? 480)
            }, .large()]
            sheet.prefersGrabberVisible = true
            sheet.preferredCornerRadius = 38
        }
        return self
    }

    /// Above the bottom safe area, which a custom detent leaves out.
    private var stableHeight: CGFloat {
        loadViewIfNeeded()
        let width = view.bounds.width > 0 ? view.bounds.width : view.window?.bounds.width ?? UIScreen.main.bounds.width
        if let stable, stable.width == width { return stable.height }
        let height = ceil(tallestColumn(width: width - 2 * Self.side)) + Self.band + 12 + 12 + PrimaryButton.height + 16
        stable = (width, height)
        return height
    }

    private func columnHeight(_ width: CGFloat) -> CGFloat {
        column.systemLayoutSizeFitting(CGSize(width: width, height: 0), withHorizontalFittingPriority: .required, verticalFittingPriority: .fittingSizeLevel).height
    }

    /// The column's height in each state it can show (each way, Bedrock's
    /// two kinds of key, connected), the tallest;
    /// the sheet is put back as it was, its fields and what is typed in them.
    private func tallestColumn(width: CGFloat) -> CGFloat {
        let kept = (way: way, awsKeys: awsKeys, phase: phase, problem: problem.text, fields: fields, parts: body.arrangedSubviews)
        problem.text = nil
        var tallest: CGFloat = 0
        for option in ways {
            for keys in provider == .bedrock ? [false, true] : [false] {
                (way, awsKeys, phase) = (option, keys, .idle)
                render(rebuild: true)
                tallest = max(tallest, columnHeight(width))
            }
        }
        phase = .done
        render(rebuild: true)
        tallest = max(tallest, columnHeight(width))
        (way, awsKeys, phase) = (kept.way, kept.awsKeys, kept.phase)
        problem.text = kept.problem
        body.arrangedSubviews.forEach { $0.removeFromSuperview() }
        kept.parts.forEach(body.addArrangedSubview)
        fields = kept.fields
        render(rebuild: false)
        return tallest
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
        // The actions stay at the foot, over the keyboard while it is up.
        actions.axis = .horizontal
        actions.spacing = CloudStageLayout.Metrics.actionGap
        actions.distribution = .fillEqually
        actions.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(actions)
        column.axis = .vertical
        column.spacing = 0
        column.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(column)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: actions.topAnchor, constant: -12),
            column.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: Self.band),
            column.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -12),
            column.leadingAnchor.constraint(equalTo: scroll.frameLayoutGuide.leadingAnchor, constant: Self.side),
            column.trailingAnchor.constraint(equalTo: scroll.frameLayoutGuide.trailingAnchor, constant: -Self.side),
        ])

        column.addArrangedSubview(header())
        column.setCustomSpacing(Self.band, after: column.arrangedSubviews[0])
        buildWayPart()
        column.addArrangedSubview(wayPart)
        column.setCustomSpacing(Self.band, after: wayPart)
        body.axis = .vertical
        body.spacing = Self.band
        column.addArrangedSubview(body)
        column.setCustomSpacing(12, after: body)
        problem.font = Self.font(.regular, 14)
        problem.textColor = UIColor(Palette.textDestructive)
        problem.numberOfLines = 0
        problem.accessibilityIdentifier = "provider-sheet-problem"
        column.addArrangedSubview(problem)
        NSLayoutConstraint.activate([
            actions.leadingAnchor.constraint(equalTo: view.leadingAnchor, constant: Self.side),
            actions.trailingAnchor.constraint(equalTo: view.trailingAnchor, constant: -Self.side),
            actions.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor, constant: -16),
        ])
        render(rebuild: true)
    }

    private func header() -> UIView {
        let mark = UIImageView(image: OnboardingProviderMark.tile(provider, side: SetupStepCardLayout.Metrics.tile))
        mark.layer.cornerRadius = SetupStepCardLayout.Metrics.tileRadius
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
            mark.widthAnchor.constraint(equalToConstant: SetupStepCardLayout.Metrics.tile), mark.heightAnchor.constraint(equalToConstant: SetupStepCardLayout.Metrics.tile),
            close.widthAnchor.constraint(equalToConstant: 32), close.heightAnchor.constraint(equalToConstant: 32),
            row.heightAnchor.constraint(equalToConstant: 44),
        ])
        return row
    }

    private func buildWayPart() {
        wayPart.axis = .vertical
        wayPart.spacing = 8
        // The ways at their own width, under their label; the note across.
        wayPart.alignment = .leading
        wayPart.addArrangedSubview(Self.label(Text.connectWith))
        for (index, option) in ways.enumerated() {
            segments.insertSegment(withTitle: Text.wayLabel(provider, option), at: index, animated: false)
        }
        segments.selectedSegmentIndex = ways.firstIndex(of: way) ?? 0
        segments.accessibilityIdentifier = "provider-sheet-ways"
        segments.addAction(UIAction { [weak self] _ in self?.wayPicked() }, for: .valueChanged)
        segments.heightAnchor.constraint(equalToConstant: 40).isActive = true
        wayPart.addArrangedSubview(Self.tight(segments))
        wayNote.font = Self.font(.regular, 14)
        wayNote.textColor = UIColor(Palette.startText).withAlphaComponent(0.6)
        wayNote.numberOfLines = 0
        wayPart.addArrangedSubview(wayNote)
        wayNote.widthAnchor.constraint(equalTo: wayPart.widthAnchor).isActive = true
    }

    /// The role changed: the account goes where it still may, and a sheet
    /// for the team's alone closes once the team's is gone.
    func updateDestinations(_ allowed: [CloudProvider.Destination]) {
        guard allowed != destinations else { return }
        destinations = allowed
        guard phase == .idle else { return }
        if provider == .bedrock || provider == .custom {
            if !allowed.contains(.team) { dismiss(animated: true) }
        } else if !allowed.contains(saveTo) {
            saveTo = allowed.first ?? .mine
            // The connected view says who can use it, now otherwise: measured again.
            stable = nil
            if let sheet = sheetPresentationController, view.window != nil {
                sheet.animateChanges { sheet.invalidateDetents() }
            }
        }
    }

    // MARK: Showing

    /// The sheet as it stands; `rebuild` makes the way's body again (a new
    /// way, the done state, or the form again).
    private func render(rebuild: Bool) {
        let done = phase == .done
        let busy = phase == .busy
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
        renderActions()
    }

    private func renderActions() {
        actions.arrangedSubviews.forEach { $0.removeFromSuperview() }
        if phase == .done {
            actions.addArrangedSubview(Self.button(Text.addAnother, prominent: false, id: "provider-sheet-another") { [weak self] in
                self?.used(.providerAdd)
                self?.addAnother()
            })
            actions.addArrangedSubview(Self.button(Text.done, prominent: true, id: "provider-sheet-done") { [weak self] in
                self?.used(.done)
                self?.placeLeavesByOwnControl()
                self?.dismiss(animated: true)
            })
            return
        }
        actions.isHidden = false
        let title = switch (way, provider) {
        case (.plan, _): Strings.ChatGPTSignIn.button
        case (.token, _): Text.connect
        case (.endpoint, _): Text.addEndpoint
        case (_, .bedrock): Text.addKeys
        default: Text.addKey
        }
        let submit = Self.button(title, prominent: true, id: way == .plan ? "provider-chatgpt-sign-in" : "provider-sheet-submit") { [weak self] in
            if self?.way == .plan { self?.startSignIn() } else { self?.submit() }
        }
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
            // One button, under the form: nothing to read or type.
            return []
        case (.token, _):
            let command = UILabel()
            command.text = Text.command
            command.font = UIFont(name: FontFace.mono.rawValue, size: 15) ?? .monospacedSystemFont(ofSize: 15, weight: .regular)
            command.textColor = UIColor(Palette.startText)
            let copy = Self.small(Text.copy, dark: false, id: "provider-token-copy") { [weak self] in
                self?.used(.copy)
                UIPasteboard.general.string = Text.command
            }
            let commandRow = UIStackView(arrangedSubviews: [command, UIView(), copy])
            commandRow.alignment = .center
            commandRow.isLayoutMarginsRelativeArrangement = true
            commandRow.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 6, leading: 12, bottom: 6, trailing: 6)
            commandRow.backgroundColor = UIColor(Palette.onboardingField)
            commandRow.layer.cornerRadius = SheetField.radius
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
            let top = Self.labelled(Text.signWith, Self.leading(Self.tight(sign)))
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
            let open = Self.small(Text.open(provider), dark: false, id: "provider-sheet-keys", external: true) { [weak self, provider] in
                self?.used(.open)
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
        used(.close)
        dismiss(animated: true)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        placeAppeared(analyticsScreen)
        if startPrivatePlan {
            startPrivatePlan = false
            if way == .plan, saveTo == .mine { startSignIn(pressed: false) }
        }
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        placeWillDisappear()
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        guard isBeingDismissed || presentingViewController == nil else { return }
        placeDisappeared(analyticsScreen, gate: gate)
        abandonSignIn()
    }

    /// The vendor a provider's row names (its plan's), for its controls;
    /// none for a custom endpoint.
    static func kind(_ provider: ProviderRow.Provider) -> AnalyticsEvent.ProviderKind? {
        switch provider {
        case .chatGPT: .codex
        case .claude: .claude
        case .xai: .grok
        case .bedrock: .bedrock
        case .custom: nil
        }
    }

    private func used(_ control: AnalyticsEvent.Control, provider: AnalyticsEvent.ProviderKind? = nil) {
        Analytics.shared.controlUsed(control, on: .providerAdd, provider: provider, gate: gate)
    }

    /// `action` begins, from the sheet: in onboarding when a gate opened it.
    private func begin(_ action: AnalyticsEvent.ConfigAction, provider: AnalyticsEvent.ProviderKind?) -> ConfigAttempt {
        Analytics.shared.configStarted(action, on: .providerAdd, surface: gate == nil ? nil : .onboarding, provider: provider, gate: gate)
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
    }

    private func addAnother() {
        abandonSignIn()
        way = ways.first ?? .key
        segments.selectedSegmentIndex = 0
        awsKeys = false
        phase = .idle
        problem.text = nil
        render(rebuild: true)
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
            let token = value("token").filter { !$0.isWhitespace }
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
        let named = vendor.map(AnalyticsEvent.ProviderKind.init(vendor:))
        used(.providerConnect, provider: named)
        let attempt = begin(.providerConnect, provider: named)
        Task { @MainActor [weak self] in
            do {
                try await send()
                attempt.succeeded()
                self?.connected(vendor: vendor)
            } catch {
                attempt.ended(error)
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

    /// ChatGPT's sign-in into where the account is kept: OpenAI's page
    /// over the app and the button spinning until the server's word. A
    /// closed page puts the button back; anything else is a system alert.
    /// `pressed` false: it began as the sheet opened, from a button elsewhere that said itself.
    private func startSignIn(pressed: Bool = true) {
        guard phase == .idle else { return }
        abandonSignIn()
        phase = .busy
        problem.text = nil
        render(rebuild: false)
        if pressed { used(.providerSignIn, provider: .codex) }
        let attempt = begin(.providerSignIn, provider: .codex)
        self.attempt = attempt
        let container = saveTo.container(vendor: "codex"), run = chatGPT
        follow = Task { @MainActor [weak self] in
            do {
                _ = try await run.run(container: container)
                guard !Task.isCancelled, let self else { return attempt.cancelled() }
                attempt.succeeded()
                follow = nil
                connected(vendor: "codex")
            } catch is CancellationError {
                attempt.cancelled()
            } catch {
                attempt.ended(error)
                guard !Task.isCancelled, let self else { return }
                follow = nil
                // Offered no more next time; this sheet stays as it is.
                if ChatGPTSignIn.unavailable(error) { unavailable?(.codex) }
                phase = .idle
                render(rebuild: false)
                if let alert = ChatGPTSignIn.alert(error) { present(alert, animated: true) }
            }
        }
    }

    /// Lets go of a sign-in this sheet started; the run cancels it on the
    /// server.
    private func abandonSignIn() {
        attempt?.cancelled()
        attempt = nil
        follow?.cancel()
        follow = nil
        chatGPT.close()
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
        stack.spacing = 12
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
        row.spacing = 12
        row.alignment = .top
        return row
    }

    /// Segments only as wide as their options, each the widest one's.
    private static func tight(_ control: UISegmentedControl) -> UISegmentedControl {
        control.apportionsSegmentWidthsByContent = false
        control.setContentHuggingPriority(.required, for: .horizontal)
        return control
    }

    /// A button (or segments) at its own width, at the column's leading edge.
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
        if prominent { return PrimaryButton.make(title, id: id, action: action) }
        var look = UIButton.Configuration.gray()
        look.cornerStyle = .capsule
        look.baseForegroundColor = UIColor(Palette.startText)
        look.attributedTitle = AttributedString(title, attributes: AttributeContainer([.font: font(.semiBold, 17)]))
        let button = UIButton(configuration: look, primaryAction: UIAction { _ in action() })
        button.accessibilityIdentifier = id
        button.heightAnchor.constraint(equalToConstant: PrimaryButton.height).isActive = true
        return button
    }
}

/// A field in the sheet: a rounded box, its text inset.
private final class SheetField: UITextField {
    static let radius: CGFloat = 14

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(Palette.onboardingField)
        layer.cornerRadius = Self.radius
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
