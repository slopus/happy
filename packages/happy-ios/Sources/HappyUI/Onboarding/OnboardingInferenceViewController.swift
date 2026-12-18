#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// The inference gate, as desktop's AI step: the providers on the page
/// under the llama (`ProviderRow`), in desktop's order, those the server
/// offers. A row with no accounts gives its offer and
/// a chevron; one with accounts says how many, the team's and the
/// person's own as the server lists them, and offers Add another. A row or
/// its Add another opens that provider's sheet
/// (`OnboardingProviderSheetViewController`). Continue waits for a
/// connection or the gate done; Skip is the bar's, in ⋯'s place, while
/// the gate is optional and nothing is connected (Steve, 2026-12-15).
/// After a connection the step stays for more until Continue.
/// The whole step scrolls, its art, title and line with the rows, while
/// the action stays put (`pinsActions`, `scrollsHeader`). The list is read
/// again on `config.updated`.
final class OnboardingInferenceViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    private let handle: String
    private let spinner = UIActivityIndicatorView(style: .medium)
    private(set) var providerRows: [ProviderRow] = []
    private var rows: [ProviderRow.Provider: CloudServerRow] = [:]
    private var order: [ProviderRow.Provider] = []
    /// Sign-ins the server turned out not to run: offered no more.
    private var unavailable: Set<CloudSignIn.CLI> = []
    /// A provider's sheet is being readied: a second tap waits for it.
    private var opening = false
    private var loading: Task<Void, Never>?
    private var loadAgain = false
    private var watch: Task<Void, Never>?
    private var accessWatch: Watch?
    private var listing: Listing?
    typealias Listing = (offer: CloudAddOffer, providers: [CloudProvider], custom: Int)
    /// The last listing each account read, the step's own or a prefetch's:
    /// a step that comes shows it at once, and reads it again under it.
    private static var lastListing: [String: Listing] = [:]
    private static var prefetching: Set<String> = []
    private var destinations: [CloudProvider.Destination] { Self.destinations(session) }
    /// Failed reads in a row, for the next retry's wait.
    private var failures = 0
    private var retry: Task<Void, Never>?
    /// The gate was done when the step came, or turned done on it.
    private var gateDone = false
    var requestChatGPT = false
    private var readProviders = false

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        offerRequestedPlan()
    }

    private func offerRequestedPlan() {
        guard requestChatGPT, readProviders, viewIfLoaded?.window != nil, !isBeingPresented,
              navigationController?.topViewController === self else { return }
        requestChatGPT = false
        guard !gateDone, !destinations.isEmpty, providerRows.contains(where: { $0.provider == .chatGPT && $0.accounts == 0 }) else { return }
        open(.chatGPT, requested: true)
    }

    init(context: AppContext, session: Session, handle: String, optional: Bool) {
        self.session = session
        self.handle = handle
        super.init(context: context, scene: .llama, title: Strings.CloudOnboarding.inferenceTitle, body: Strings.CloudOnboarding.inferenceBody,
                   primary: Strings.CloudOnboarding.continueAction, secondary: optional ? Strings.CloudOnboarding.skipAction : nil)
        secondaryInBar = true
        pinsActions = true
        raisesHeader = true
        scrollsHeader = true
    }

    deinit {
        watch?.cancel()
        loading?.cancel()
        retry?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-inference"
        // Blurred rows over the gradient: it moves slowly, so 30 frames do.
        gradient.maximumRate = 30
        primary.accessibilityIdentifier = "onboarding-primary"
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.action = { [weak self] in await self?.continueTapped() }
        spinner.color = StartViewController.Colors.text
        content.addSubview(spinner)
        accessWatch = session.watchAccess { [weak self] in
            guard let self else { return }
            (presentedViewController as? OnboardingProviderSheetViewController)?.updateDestinations(destinations)
            showProviders()
            if destinations.contains(.team) { load() }
        }
        watch = Task { @MainActor [weak self] in
            guard let store = self?.session.store else { return }
            for await _ in await store.events(matching: ["config.updated"]) { self?.load() }
        }
        // The last list read, or every provider: the rows draw at once, and
        // the server's word replaces them when it comes.
        listing = Self.lastListing[session.accountID] ?? (.everything, [], 0)
        showProviders()
        update()
        load()
    }

    /// Where the person may add: as their permissions say once read, and
    /// both until then. The server refuses what they may not, in its words.
    private static func destinations(_ session: Session) -> [CloudProvider.Destination] {
        session.isCloud && session.permissions == nil ? CloudProvider.Destination.allCases : CloudProvider.destinations(session.gate)
    }

    /// Reads the list as onboarding starts (`OnboardingPresenter`, while
    /// an earlier step shows), so the step opens with the server's rows.
    static func prefetch(_ session: Session) {
        let account = session.accountID
        guard lastListing[account] == nil, prefetching.insert(account).inserted else { return }
        Task { @MainActor in
            defer { prefetching.remove(account) }
            if let read = try? await read(session.client, team: destinations(session).contains(.team)) { lastListing[account] = read }
        }
    }

    /// What the server offers (its `capabilities` alone: `/v0/provider-clis`
    /// is asked only when ChatGPT's plan is tapped), its connections and
    /// the team's own endpoints, read together.
    private static func read(_ client: AgentClient, team: Bool) async throws -> Listing {
        async let listed = client.cloudProviderListing()
        // The team's own endpoints, as `/v0/config` lists them.
        async let custom = team ? try? client.customProviderIDs() : nil
        let listing = try await listed
        return (listing.offer ?? .everything, listing.providers, await custom?.count ?? 0)
    }

    /// Continue once the gate is done; more can still be connected.
    func showDone(_ leave: @escaping @MainActor () -> Void) {
        gateDone = true
        update()
    }

    private var connected: Bool { providerRows.contains { $0.accounts > 0 } }
    private func continueTapped() async {
        Analytics.shared.controlUsed(.gateContinue, on: .gate(.inference))
        // Connected here before the server's word: read it, then go on.
        if !gateDone { try? await session.onboarding.read() }
        session.onboarding.send(.leave("inference"))
    }

    // MARK: Reading

    /// Reads what the server offers and the connections it lists; one read
    /// at a time, and one more if asked meanwhile. A failed read keeps the
    /// rows shown and is tried again, waiting longer each time.
    func load() {
        guard loading == nil else { loadAgain = true; return }
        retry?.cancel()
        retry = nil
        if providerRows.isEmpty { spinner.startAnimating() }
        let client = session.client
        loading = Task { @MainActor [weak self] in
            defer {
                self?.loading = nil
                if self?.loadAgain == true { self?.loadAgain = false; self?.load() }
            }
            do {
                let team = self?.destinations.contains(.team) == true
                var read = try await Self.read(client, team: team)
                guard let self else { return }
                Self.lastListing[session.accountID] = read
                read.offer.signIns.subtract(unavailable)
                self.listing = read
                failures = 0
                showProviders()
                readProviders = true
                offerRequestedPlan()
                say(nil)
            } catch {
                guard let self, !Task.isCancelled else { return }
                failures += 1
                let wait = min(30.0, pow(2.0, Double(failures - 1)))
                retry = Task { @MainActor [weak self] in
                    try? await Task.sleep(for: .seconds(wait))
                    guard !Task.isCancelled else { return }
                    self?.load()
                }
            }
            self?.spinner.stopAnimating()
            self?.relayout()
        }
    }

    private func showProviders() {
        guard let listing else { return }
        let next = ProviderRow.rows(offer: listing.offer, destinations: destinations, listed: listing.providers, custom: listing.custom)
        guard next != providerRows else { return }
        typealias Text = Strings.CloudOnboarding.Provider
        providerRows = next
        if next.map(\.provider) != order {
            rows.values.forEach { $0.removeFromSuperview() }
            rows = [:]
            order = next.map(\.provider)
            for provider in order {
                let row = CloudServerRow(action: "+ " + Text.addAnother)
                row.compactButton = true
                row.join.glass = .regular
                row.picture.layer.cornerRadius = 12
                row.picture.layer.cornerCurve = .continuous
                row.picture.image = OnboardingProviderMark.tile(provider, side: CloudServerRowLayout.Metrics.picture)
                row.title.string = Text.name(provider)
                row.accessibilityIdentifier = "onboarding-provider-\(provider.rawValue)"
                row.join.accessibilityIdentifier = "onboarding-provider-\(provider.rawValue)-another"
                row.joinLabel = "\(Text.addAnother), \(Text.name(provider))"
                row.join.onTap = { [weak self] in self?.open(provider) }
                row.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(rowTapped(_:))))
                // The row and its Add another open the same sheet: one element.
                row.isAccessibilityElement = true
                row.accessibilityTraits = .button
                content.addSubview(row)
                rows[provider] = row
            }
        }
        for item in next {
            guard let row = rows[item.provider] else { continue }
            row.subtitle.string = item.accounts > 0 ? "✓ " + Text.accounts(item.accounts) : Text.offer(item.provider)
            row.subtitle.color = item.accounts > 0 ? Palette.onboardingConnected : Palette.startTextSecondary
            row.state = item.accounts > 0 ? .join : .opens
            row.accessibilityLabel = "\(Text.name(item.provider)), " + (item.accounts > 0 ? Text.accounts(item.accounts) : Text.offer(item.provider))
        }
        update()
    }

    @objc private func rowTapped(_ recognizer: UITapGestureRecognizer) {
        guard let provider = rows.first(where: { $0.value === recognizer.view })?.key else { return }
        open(provider)
    }

    /// That provider's sheet, alone: no chooser first. ChatGPT's plan is
    /// asked of the server first, so the sheet opens as it stays.
    func open(_ provider: ProviderRow.Provider, requested: Bool = false) {
        guard let listed = providerRows.first(where: { $0.provider == provider }), presentedViewController == nil, !opening else { return }
        Analytics.shared.controlUsed(.gateInferenceConnect, on: .gate(.inference), provider: OnboardingProviderSheetViewController.kind(provider))
        opening = true
        let client = session.client
        Task { @MainActor [weak self] in
            let row = await ChatGPTSignIn.offered(listed, client: client)
            guard let self else { return }
            opening = false
            guard presentedViewController == nil, !row.ways.isEmpty else { return }
            if requested && (!row.ways.contains(.plan) || viewIfLoaded?.window == nil || gateDone) { return }
            presentSheet(row, requested: requested)
        }
    }

    private func presentSheet(_ row: ProviderRow, requested: Bool) {
        let sheet = OnboardingProviderSheetViewController(client: session.client, row: row, destinations: destinations, server: handle) { [weak self] vendor in
            guard let self else { return }
            Analytics.shared.inferenceConnected(vendor: vendor, connection: session.accountID)
            load()
            Task { @MainActor in try? await self.session.onboarding.read() }
        }
        // Keep the destination confirmation when sign-in would share an account with the team.
        sheet.startPrivatePlan = requested && destinations == [.mine]
        sheet.gate = .inference
        sheet.unavailable = { [weak self] cli in
            self?.unavailable.insert(cli)
            self?.load()
        }
        present(sheet.inSheet(), animated: true)
    }

    private func update() {
        primary.isEnabled = connected || gateDone
        // Skip only while nothing is connected: the flow wires its action.
        if connected || gateDone { secondary?.isHidden = true }
        relayout()
    }

    func say(_ problem: String?) { warn(problem) }

    // MARK: Layout

    /// The rows and the spinner while the list is first read.
    private func items(width: CGFloat, steady: Bool = false) -> [CloudColumnLayout.Item] {
        let rowItems = steady ? [] : order.map { CloudColumnLayout.Item(height: rows[$0]?.height ?? CloudServerRowLayout.height(), gap: 8) }
        return rowItems + [
            .init(size: CGSize(width: 44, height: spinner.isAnimating ? 44 : 0), gap: 12, centred: true),
        ]
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }
    override func steadyContentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width, steady: true), width: width).height }

    override func layoutContent() {
        let frames = CloudColumnLayout.stack(items(width: content.bounds.width), width: content.bounds.width).frames
        for (index, provider) in order.enumerated() { rows[provider]?.setLayoutFrame(frames[index]) }
        spinner.setLayoutFrame(frames[frames.count - 1])
    }
}

/// A provider's mark on a white tile, as desktop's rows and dialog draw
/// it (CloudOnboardingProviderMark): the vendor's own where there is one
/// (`AssistantMark`: OpenAI's for ChatGPT, Claude's, Grok's for xAI), else
/// desktop's glyph, Bedrock's a cloud and Custom's code. The tile is white
/// in both themes, so every ink is fixed, never the theme's: the vendors'
/// marks fill the same square, edge to edge, and look one size.
@MainActor
enum OnboardingProviderMark {
    private static var cache: [String: UIImage] = [:]

    static func chatGPTMark(side: CGFloat) -> UIImage {
        let size = CGSize(width: side, height: side)
        return UIGraphicsImageRenderer(size: size).image { renderer in
            draw(.openai, in: CGRect(origin: .zero, size: size), renderer.cgContext)
        }.withRenderingMode(.alwaysTemplate)
    }

    static func tile(_ provider: ProviderRow.Provider, side: CGFloat) -> UIImage? {
        let key = "\(provider.rawValue)-\(side)"
        if let cached = cache[key] { return cached }
        let glyph = side * 0.5
        let square = CGRect(x: (side - glyph) / 2, y: (side - glyph) / 2, width: glyph, height: glyph)
        let ink = UIColor(Palette.assistantInk).resolvedColor(with: UITraitCollection(userInterfaceStyle: .light))
        let image = UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { renderer in
            UIColor.white.setFill()
            UIRectFill(CGRect(x: 0, y: 0, width: side, height: side))
            switch provider {
            case .chatGPT: draw(.openai, in: square, renderer.cgContext)
            case .claude: draw(.claude, in: square, renderer.cgContext)
            case .xai: draw(.grok, in: square, renderer.cgContext)
            case .bedrock: draw(.ionicons("cloud-outline"), ink, centredIn: square)
            case .custom: draw(.ionicons("code-slash-outline"), ink, centredIn: square)
            }
        }
        cache[key] = image
        return image
    }

    /// A glyph at the square's size, in the box RN gives it, centred on the square.
    private static func draw(_ icon: Icon, _ ink: UIColor, centredIn square: CGRect) {
        let image = UIImage.icon(icon, size: square.width).withTintColor(ink, renderingMode: .alwaysOriginal)
        image.draw(at: CGPoint(x: square.midX - image.size.width / 2, y: square.midY - image.size.height / 2))
    }

    private static func draw(_ mark: AssistantMark, in square: CGRect, _ context: CGContext) {
        let scale = square.width / AssistantMark.viewBox.width
        context.addPath(mark.path.applying(scale: scale, offset: square.origin).cgPath)
        context.setFillColor(UIColor(mark.color).resolvedColor(with: UITraitCollection(userInterfaceStyle: .light)).cgColor)
        context.fillPath(using: .evenOdd)
    }
}
#endif
