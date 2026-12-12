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
/// (`OnboardingProviderSheetViewController`). Continue is off until an
/// account is connected or the gate is done; Skip for now while optional
/// and open. After a connection the step stays for more until Continue.
/// The rows scroll under the line while the actions stay put
/// (`pinsActions`). The list is read again on `config.updated`.
final class OnboardingInferenceViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    private let handle: String
    private let spinner = UIActivityIndicatorView(style: .medium)
    private(set) var providerRows: [ProviderRow] = []
    private var rows: [ProviderRow.Provider: CloudServerRow] = [:]
    private var order: [ProviderRow.Provider] = []
    /// Sign-ins the server turned out not to run: offered no more.
    private var unavailable: Set<CloudSignIn.CLI> = []
    private var loading: Task<Void, Never>?
    private var loadAgain = false
    private var watch: Task<Void, Never>?
    private var accessWatch: Watch?
    private var listing: (offer: CloudAddOffer, providers: [CloudProvider], custom: Int)?
    private var destinations: [CloudProvider.Destination] { CloudProvider.destinations(session.gate) }
    /// The gate was done when the step came, or turned done on it.
    private var gateDone = false

    init(context: AppContext, session: Session, handle: String, optional: Bool) {
        self.session = session
        self.handle = handle
        super.init(context: context, scene: .llama, title: Strings.CloudOnboarding.inferenceTitle, body: Strings.CloudOnboarding.inferenceBody,
                   primary: Strings.CloudOnboarding.continueAction, secondary: optional ? Strings.CloudOnboarding.skip : nil)
        pinsActions = true
        raisesHeader = true
    }

    deinit {
        watch?.cancel()
        loading?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-inference"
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
        update()
        load()
    }

    /// Continue once the gate is done; more can still be connected.
    func showDone(_ leave: @escaping @MainActor () -> Void) {
        gateDone = true
        update()
    }

    private var connected: Bool { providerRows.contains { $0.accounts > 0 } }

    private func continueTapped() async {
        // Connected here before the server's word: read it, then go on.
        if !gateDone { try? await session.onboarding.read() }
        session.onboarding.send(.leave("inference"))
    }

    // MARK: Reading

    /// Reads what the server offers and the connections it lists; one read
    /// at a time, and one more if asked meanwhile.
    func load() {
        guard loading == nil else { loadAgain = true; return }
        if providerRows.isEmpty { spinner.startAnimating() }
        let client = session.client
        loading = Task { @MainActor [weak self] in
            defer {
                self?.loading = nil
                if self?.loadAgain == true { self?.loadAgain = false; self?.load() }
            }
            do {
                let listing = try await client.cloudProviderListing()
                var offer = await ProvidersViewController.offer(listing.offer, client)
                // The team's own endpoints, as `/v0/config` lists them.
                let custom = self?.destinations.contains(.team) == true ? try? await client.customProviderIDs() : nil
                guard let self else { return }
                offer.signIns.subtract(unavailable)
                self.listing = (offer, listing.providers, custom?.count ?? 0)
                showProviders()
                say(nil)
            } catch {
                guard let self else { return }
                if providerRows.isEmpty { say(Strings.CloudOnboarding.inferenceFailed) }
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

    /// That provider's sheet, alone: no chooser first.
    func open(_ provider: ProviderRow.Provider) {
        guard let row = providerRows.first(where: { $0.provider == provider }), presentedViewController == nil else { return }
        let sheet = OnboardingProviderSheetViewController(client: session.client, row: row, destinations: destinations, server: handle) { [weak self] vendor in
            guard let self else { return }
            Analytics.shared.inferenceConnected(vendor: vendor, connection: session.accountID)
            load()
            Task { @MainActor in try? await self.session.onboarding.read() }
        }
        sheet.unavailable = { [weak self] cli in
            self?.unavailable.insert(cli)
            self?.load()
        }
        present(sheet.inSheet(), animated: true)
    }

    private func update() {
        primary.isEnabled = connected || gateDone
        if gateDone { secondary?.isHidden = true }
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
/// it: the vendor's own where the app has one (ChatGPT's, Claude's), else
/// the glyph the chooser uses (Grok's flash, Custom's code), Bedrock's a cloud.
@MainActor
enum OnboardingProviderMark {
    private static var cache: [String: UIImage] = [:]

    static func tile(_ provider: ProviderRow.Provider, side: CGFloat) -> UIImage? {
        let key = "\(provider.rawValue)-\(side)"
        if let cached = cache[key] { return cached }
        let glyph = side * 0.5
        let mark: UIImage? = switch provider {
        case .chatGPT: UIImage.happy("icon-gpt")?.withTintColor(.black, renderingMode: .alwaysOriginal)
        case .claude: UIImage.happy("icon-claude")?.withTintColor(UIColor(red: 0.851, green: 0.467, blue: 0.341, alpha: 1), renderingMode: .alwaysOriginal)
        case .xai: UIImage.icon(.ionicons("flash-outline"), size: glyph).withTintColor(.black, renderingMode: .alwaysOriginal)
        case .bedrock: UIImage(systemName: "cloud", withConfiguration: UIImage.SymbolConfiguration(pointSize: glyph * 0.8, weight: .medium))?
            .withTintColor(UIColor(Palette.startText), renderingMode: .alwaysOriginal)
        case .custom: UIImage.icon(.ionicons("code-slash-outline"), size: glyph).withTintColor(UIColor(Palette.startText), renderingMode: .alwaysOriginal)
        }
        let image = UIGraphicsImageRenderer(size: CGSize(width: side, height: side)).image { _ in
            UIColor.white.setFill()
            UIRectFill(CGRect(x: 0, y: 0, width: side, height: side))
            guard let mark else { return }
            let fit = min(glyph / mark.size.width, glyph / mark.size.height)
            let drawn = CGSize(width: mark.size.width * fit, height: mark.size.height * fit)
            mark.draw(in: CGRect(x: (side - drawn.width) / 2, y: (side - drawn.height) / 2, width: drawn.width, height: drawn.height))
        }
        cache[key] = image
        return image
    }
}
#endif
