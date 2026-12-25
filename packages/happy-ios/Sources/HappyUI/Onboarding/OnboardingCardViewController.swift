#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import SafariServices
import UIKit

/// Add a card (the `paymentMethod` gate), for owners: Stripe's page puts a
/// card on file, and the server says the gate is done once it has one
/// (`hasPaymentMethod`). Desktop's step (AppCloudOnboarding.tsx), on the
/// phone; why iOS shows it at all is in `OnboardingPlan.passesOver`.
///
/// The step always sells what credit buys, a list that scrolls alone over a
/// pinned Add card: the perks `GET /v0/promotions/card-bonus` gives, else
/// the app's own (`Strings.CloudOnboarding.creditPerks`, Kirill
/// 2026-12-16). The promotion is read as the walk starts (`prefetch`), so
/// the step opens with it rather than swapping it in. While the promotion is available to this account its
/// headline is the title and the reward is under it (Steve, 2026-12-15);
/// otherwise the words are calm: Add a card and a plain line, no amount
/// promised. Its words wait for that answer, a
/// moment at most, so the calm words never flash before the offer. Add card opens Stripe's page in the app's own
/// browser and waits; the browser closing, the app coming back or
/// `payments.updated` syncs payments and reads onboarding again, and the
/// step moves on by itself once its gate is done. A server that can't take
/// payments now (`503 payments_unavailable`) leaves Skip for now.
final class OnboardingCardViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    private let skippable: Bool
    private(set) var promotion: Promotion?
    private var browser: SFSafariViewController?
    private var closed: CheckedContinuation<Void, Never>?
    /// Stripe's page was opened from this step and the gate isn't done yet.
    private(set) var waiting = false
    private let verification = PaymentVerification()
    private var leaving = false
    private var events: Task<Void, Never>?
    private var reading: Task<Void, Never>?
    private let perks = OnboardingPerksView()
    /// How long the words wait for the promotion before the calm ones show.
    static var promotionWait: Duration = .seconds(2)
    /// The card bonus each account last read, a prefetch's or a step's; a
    /// nil inside: read, and there is none.
    private static var lastPromotion: [String: Promotion?] = [:]
    private static var prefetching: Set<String> = []

    /// Reads the card bonus as onboarding starts (`OnboardingPresenter`,
    /// while an earlier step shows), so Add a card and Add credit open with it.
    static func prefetch(_ session: Session) {
        let account = session.accountID
        let client = session.client
        guard lastPromotion[account] == nil, prefetching.insert(account).inserted else { return }
        Task { @MainActor in
            defer { prefetching.remove(account) }
            let promotion = try? await client.promotion(Promotion.cardBonus)
            lastPromotion.updateValue(promotion, forKey: account)
        }
    }

    /// The card bonus as last read for [session]'s account; nil while unread or where there is none.
    static func knownPromotion(_ session: Session) -> Promotion? { lastPromotion[session.accountID] ?? nil }

    /// What credit buys: the promotion's perks where it gives any, else the app's own.
    static func perks(_ promotion: Promotion?) -> [Promotion.Perk] {
        let given = promotion?.shownPerks ?? []
        return given.isEmpty ? Strings.CloudOnboarding.creditPerks : given
    }
    nonisolated(unsafe) private var activeObserver: NSObjectProtocol?

    init(context: AppContext, session: Session, optional: Bool, skippable: Bool) {
        self.session = session
        self.skippable = skippable
        super.init(context: context, scene: .mirrorBall, title: Strings.CloudOnboarding.cardTitle, body: Strings.CloudOnboarding.cardBody,
                   primary: Strings.CloudOnboarding.addCard, secondary: optional ? Strings.CloudOnboarding.skipAction : nil)
        raisesHeader = true
        // Skip in the bar, as the other steps have it (Steve, 2026-12-15; Kirill, 2026-12-16).
        secondaryInBar = true
        // The perks scroll alone; Add card stays in reach (the List template).
        pinsActions = true
        scrollsHeader = true
    }

    isolated deinit {
        activeObserver.map(NotificationCenter.default.removeObserver)
        events?.cancel()
        reading?.cancel()
        closed?.resume()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-card"
        // Match the other onboarding lists: only the slow-moving background is capped.
        gradient.maximumRate = 30
        primary.accessibilityIdentifier = "onboarding-primary"
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.action = { [weak self] in await self?.addCard() }
        perks.accessibilityIdentifier = "onboarding-card-perks"
        content.addSubview(perks)
        if let read = Self.lastPromotion[session.accountID] {
            // Prefetched: the step opens as it will stay; read again under it.
            show(read)
        } else {
            perks.show(Self.perks(nil))
            for words in [titleLabel, bodyLabel, perks] as [UIView] { words.alpha = 0 }
        }
        activeObserver = NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self, self.waiting else { return }
                Task { await self.checkBack() }
            }
        }
        let store = session.store
        events = Task { [weak self] in
            for await _ in await store.events(matching: Payments.refreshEvents) {
                guard !Task.isCancelled, let self else { return }
                await checkBack()
            }
        }
        let client = session.client
        reading = Task { [weak self] in
            let promotion = try? await client.promotion(Promotion.cardBonus)
            guard !Task.isCancelled, let self else { return }
            Self.lastPromotion.updateValue(promotion, forKey: self.session.accountID)
            show(promotion)
        }
        Task { [weak self] in
            try await Task.sleep(for: Self.promotionWait)
            self?.reveal()
        }
    }

    /// The promotion's offer, if it is available to this account; else the
    /// calm step.
    func show(_ promotion: Promotion?) {
        self.promotion = promotion
        typealias Text = Strings.CloudOnboarding
        let offer = promotion?.offer
        let copy = offer.map { Text.cardBonus($0) }
        titleLabel.string = copy?.title ?? Text.cardTitle
        bodyLabel.string = copy?.body ?? Text.cardBody
        perks.show(Self.perks(promotion))
        relayout()
        reveal()
    }

    /// The words, once the promotion answered or the wait for it ended.
    private func reveal() {
        guard titleLabel.alpha == 0 else { return }
        let words: [UIView] = [titleLabel, bodyLabel, perks]
        guard view.window != nil, !UIAccessibility.isReduceMotionEnabled else { return words.forEach { $0.alpha = 1 } }
        UIView.animate(withDuration: 0.2) { words.forEach { $0.alpha = 1 } }
    }

    // MARK: Adding a card

    /// Stripe's page, then the wait for the person to come back from it;
    /// the button keeps its spinner until the page closes.
    func addCard() async {
        warn(nil)
        Analytics.shared.controlUsed(.gatePaymentMethodAdd, on: .gate(.paymentMethod))
        let attempt = Analytics.shared.configStarted(.paymentMethodAdd, on: .gate(.paymentMethod))
        // Ended with the card on file, or the step left; else once Stripe's page is closed and the server asked.
        let end = { @MainActor [self] in if leaving { attempt.succeeded() } else { attempt.cancelled() } }
        let url: URL
        do { url = try await session.client.paymentsSetup() }
        catch {
            if Payments.unavailable(error) { attempt.failed(.unsupported); showUnavailable() } else { attempt.ended(error); warn(Strings.CloudOnboarding.cardFailed) }
            return
        }
        guard !leaving, view.window != nil else { return end() }
        waiting = true
        warn(Strings.CloudOnboarding.cardWaiting)
        await withCheckedContinuation { continuation in
            closed = continuation
            open(url)
        }
        // Asked behind the step, not before it: Stripe's page can be opened again, or the step skipped, at once.
        Task {
            await checkBack(attempt)
            end()
        }
        guard !leaving else { return }
        waiting = false
        if toast.message == Strings.CloudOnboarding.cardWaiting { warn(nil) }
    }

    private func open(_ url: URL) {
        let page = SFSafariViewController(url: url)
        page.dismissButtonStyle = .close
        page.delegate = self
        browser = page
        present(page, animated: true)
        // Closes once it is done: the gate turned done (`showDone` puts it away), or Stripe sent the person back.
        StripePageWatch.watch(page, check: { [weak self] in await self?.checkBack() }, back: { [weak self, weak page] _ in
            page?.dismiss(animated: true) { MainActor.assumeIsolated { self?.browserClosed() } }
        })
    }

    /// The browser closed by hand, or put away for the step to move on.
    private func browserClosed() {
        browser = nil
        closed?.resume()
        closed = nil
    }

    /// The server asks Stripe what changed, then onboarding is read again:
    /// a gate done now moves the step on (`showDone`). One at a time.
    func checkBack(_ attempt: ConfigAttempt? = nil) async {
        guard !leaving else { return }
        let error = await verification.check(session)
        if !leaving, let error { attempt?.ended(error) }
    }

    /// Payments are off on the server for now: Skip for now is the way on.
    private func showUnavailable() {
        warn(Strings.CloudOnboarding.cardUnavailable(skippable: skippable))
        if skippable { primary.isHidden = true }
        relayout()
    }

    /// The card is on file: on by itself, as desktop's step goes, once the
    /// browser is put away.
    func showDone(_ leave: @escaping @MainActor () -> Void) {
        guard !leaving else { return }
        leaving = true
        waiting = false
        secondary?.isHidden = true
        primary.isEnabled = false
        let go = { [weak self] in
            self?.browserClosed()
            leave()
        }
        if let browser, browser.presentingViewController != nil {
            browser.dismiss(animated: true) { MainActor.assumeIsolated { go() } }
        } else {
            // Not from inside the presenter's render, which made this call.
            Task { @MainActor in go() }
        }
    }

    func say(_ problem: String?) { warn(problem) }

    // MARK: Layout

    override func contentHeight(width: CGFloat) -> CGFloat { perks.height(width: width) }

    override func layoutContent() {
        perks.setLayoutFrame(CGRect(x: 0, y: 0, width: content.bounds.width, height: perks.height(width: content.bounds.width)))
    }
}

/// Foreground, store events and browser dismissal can arrive together.
/// All callers wait for the same result. Even after a sync failure the
/// onboarding read can confirm payment through a webhook. In a top-up the
/// team's account is read in onboarding's place: no gate need be open.
@MainActor
final class PaymentVerification {
    private var running: Task<Error?, Never>?

    func check(_ session: Session, topUp: CreditTopUpNavigationController? = nil) async -> Error? {
        if let running { return await running.value }
        let task = Task<Error?, Never> {
            var syncError: Error?
            do { try await session.client.paymentsSync() }
            catch { syncError = error }
            do { if let topUp { try await topUp.read() } else { try await session.onboarding.read() } }
            catch { return error }
            return syncError
        }
        running = task
        defer { running = nil }
        return await task.value
    }
}

/// What the card's credit buys, on glass over the gradient: each perk's
/// emoji, its title, and its line under it (`OnboardingPerksLayout`).
final class OnboardingPerksView: UIView {
    private let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    private var rows: [(emoji: UILabel, title: StyledLabel, detail: StyledLabel)] = []

    override init(frame: CGRect) {
        super.init(frame: frame)
        glass.clipsToBounds = true
        glass.layer.cornerRadius = 22
        glass.layer.cornerCurve = .continuous
        glass.isUserInteractionEnabled = false
        addSubview(glass)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ perks: [Promotion.Perk]) {
        rows.forEach { $0.emoji.removeFromSuperview(); $0.title.removeFromSuperview(); $0.detail.removeFromSuperview() }
        rows = perks.map { perk in
            let emoji = UILabel()
            emoji.text = perk.emoji
            emoji.font = .systemFont(ofSize: 26)
            emoji.textAlignment = .center
            emoji.isAccessibilityElement = false
            let title = StyledLabel(style: TextStyle(.semiBold, size: 17, lineHeight: 22, maxScale: CloudStageLayout.Metrics.pillTextMaxScale),
                                    color: Palette.startText, lines: 0)
            title.string = perk.title
            let detail = StyledLabel(style: TextStyle(.regular, size: 15, lineHeight: 20, maxScale: CloudStageLayout.Metrics.pillTextMaxScale),
                                     color: Palette.startTextSecondary, lines: 0)
            detail.string = perk.detail
            for view in [emoji, title, detail] as [UIView] { addSubview(view) }
            return (emoji, title, detail)
        }
        isHidden = rows.isEmpty
        setNeedsLayout()
    }

    private func layout(width: CGFloat) -> OnboardingPerksLayout {
        let text = OnboardingPerksLayout.textWidth(width)
        return OnboardingPerksLayout(width: width, rows: rows.map { row in
            (row.title.measurable.height(fitting: text), row.detail.string.isEmpty ? 0 : row.detail.measurable.height(fitting: text))
        })
    }

    func height(width: CGFloat) -> CGFloat { rows.isEmpty ? 0 : layout(width: width).height }

    override func layoutSubviews() {
        super.layoutSubviews()
        glass.setLayoutFrame(bounds)
        for (row, frames) in zip(rows, layout(width: bounds.width).rows) {
            row.emoji.setLayoutFrame(frames.emoji)
            row.title.setLayoutFrame(frames.title)
            row.detail.setLayoutFrame(frames.detail)
        }
    }
}

extension OnboardingCardViewController: @MainActor SFSafariViewControllerDelegate {
    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        guard controller === browser else { return }
        browserClosed()
    }
}
#endif
