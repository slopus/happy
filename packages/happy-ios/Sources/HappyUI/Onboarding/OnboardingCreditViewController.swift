#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import SafariServices
import UIKit

/// Add credit (the `payment` gate), for owners: a top-up on Stripe's page,
/// and the server says the gate is done once the team holds credit
/// (`hasCredit`). Add a card's look and its way back from Stripe
/// (`OnboardingCardViewController`), with the gate's amounts to choose
/// from ($10 at first), what credit buys under them (the card step's
/// `OnboardingPerksView`, Kirill 2026-12-16), and Add $10 opening the page
/// that pays it. Why iOS
/// shows it at all is in `OnboardingPlan.passesOver`.
///
/// The browser closing, the app coming back or `payments.updated` syncs
/// payments and reads onboarding again, and the step moves on by itself
/// once its gate is done. A server that can't take payments now
/// (`503 payments_unavailable`) leaves Skip for now where the gate is
/// optional; a required one is retried, never skipped.
final class OnboardingCreditViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    private let skippable: Bool
    /// The top-up it is, outside onboarding (`CreditTopUpNavigationController`); nil in it.
    private weak var topUp: CreditTopUpNavigationController?
    private var place: AnalyticsEvent.Place { topUp == nil ? .gate(.payment) : .screen(.creditPurchase) }
    /// How long a payment Stripe says is done is asked about before the step says it isn't confirmed.
    static var confirmsFor: Duration = .seconds(30)
    let payment: OnboardingGate.Payment
    /// The amount Add opens Stripe's page for, in minor units.
    private(set) var chosen: Int64
    private let amounts: OnboardingAmountsView
    private let perks = OnboardingPerksView()
    /// One per visit, so a repeated tap for the same amount answers the
    /// same top-up and page (`paymentsTopUp`); another once that one ended unpaid.
    private var visit = UUID().uuidString.lowercased()
    private var browser: SFSafariViewController?
    private var closed: CheckedContinuation<Void, Never>?
    /// How Stripe's page sent the person back; nil: closed by hand.
    private var returned: StripePageWatch.Return?
    /// Stripe's page was opened from this step and the gate isn't done yet.
    private(set) var waiting = false
    private let verification = PaymentVerification()
    private var leaving = false
    private var events: Task<Void, Never>?
    nonisolated(unsafe) private var activeObserver: NSObjectProtocol?

    init(context: AppContext, session: Session, payment: OnboardingGate.Payment, optional: Bool, skippable: Bool,
         topUp: CreditTopUpNavigationController? = nil) {
        self.session = session
        self.topUp = topUp
        self.skippable = skippable
        self.payment = payment
        chosen = payment.initial
        typealias Text = Strings.CloudOnboarding
        amounts = OnboardingAmountsView(amounts: payment.amounts.map { Money(minor: $0, currency: payment.currency) })
        super.init(context: context, scene: .mirrorBall, title: Text.creditTitle, body: Text.creditBody(required: payment.requiredForInference),
                   primary: Text.addCredit(Money(minor: payment.initial, currency: payment.currency)), secondary: optional ? Text.skipAction : nil)
        raisesHeader = true
        // Skip in the bar, as the card step has it.
        secondaryInBar = true
        pinsActions = true
        scrollsHeader = true
    }

    isolated deinit {
        activeObserver.map(NotificationCenter.default.removeObserver)
        events?.cancel()
        closed?.resume()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-credit"
        gradient.maximumRate = 30
        primary.accessibilityIdentifier = "onboarding-primary"
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.action = { [weak self] in await self?.addCredit() }
        amounts.accessibilityIdentifier = "onboarding-credit-amounts"
        amounts.select(chosen)
        amounts.picked = { [weak self] amount in self?.choose(amount) }
        content.addSubview(amounts)
        // A top-up shows the amounts alone: whoever ran out has had the
        // welcome credit, and nothing of a promotion is read or said (Kirill, 2026-12-25).
        if topUp == nil {
            perks.accessibilityIdentifier = "onboarding-credit-perks"
            perks.show(OnboardingCardViewController.perks(OnboardingCardViewController.knownPromotion(session)))
            content.addSubview(perks)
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
    }

    /// Another amount: Add says it.
    func choose(_ amount: Int64) {
        guard payment.amounts.contains(amount), !primary.isLoading, !leaving else { return }
        chosen = amount
        amounts.select(amount)
        primary.title = Strings.CloudOnboarding.addCredit(Money(minor: amount, currency: payment.currency))
        relayout()
    }

    // MARK: Adding credit

    /// Stripe's page for the chosen amount, then the wait for the person to
    /// come back from it; the button keeps its spinner until the page
    /// closes. A top-up already paid has no page: it is only synced.
    func addCredit() async {
        warn(nil)
        Analytics.shared.controlUsed(topUp == nil ? .gatePaymentBuy : .billingBuyCredit, on: place)
        let attempt = Analytics.shared.configStarted(.creditPurchase, on: place, surface: topUp == nil ? nil : .other)
        // Ended with the team holding credit, or the step left; else once Stripe's page is closed and the server asked.
        let end = { @MainActor [self] in if leaving { attempt.succeeded() } else { attempt.cancelled() } }
        let amount = Money(minor: chosen, currency: payment.currency)
        let key = "\(visit)-\(chosen)"
        let page: TopUpPage
        do { page = try await session.client.topUp(amount, idempotencyKey: key) }
        catch {
            if Payments.unavailable(error) { attempt.failed(.unsupported); showUnavailable() } else { attempt.ended(error); warn(Strings.CloudOnboarding.creditFailed) }
            return
        }
        topUp?.opened(page, amount: amount, key: key)
        guard let url = page.url else {
            // Over unpaid: the next tap opens a new one.
            if page.state == .ended { visit = UUID().uuidString.lowercased() }
            await checkBack(attempt)
            if !leaving {
                attempt.failed(.timeout)
                if topUp != nil { warn(page.state == .ended ? Strings.CloudOnboarding.creditFailed : Strings.Credit.unconfirmed) }
            }
            return end()
        }
        guard !leaving, view.window != nil else { return end() }
        waiting = true
        returned = nil
        amounts.isUserInteractionEnabled = false
        warn(Strings.CloudOnboarding.creditWaiting)
        await withCheckedContinuation { continuation in
            closed = continuation
            open(url)
        }
        if topUp != nil, returned == .done, !leaving { return await confirm(attempt) }
        // Asked behind the step, not before it: Stripe's page can be opened again, or the step skipped, at once.
        Task {
            await checkBack(attempt)
            end()
        }
        guard !leaving else { return }
        waiting = false
        amounts.isUserInteractionEnabled = true
        if toast.message == Strings.CloudOnboarding.creditWaiting { warn(nil) }
    }

    /// Stripe says it is done: the button stays busy, so nothing is paid
    /// twice, until the server says so too (`showDone`), or it takes too
    /// long. Then the step says that, and still moves on when it hears.
    private func confirm(_ attempt: ConfigAttempt) async {
        warn(Strings.Credit.confirming)
        let deadline = ContinuousClock.now + Self.confirmsFor
        repeat {
            await checkBack()
            if leaving || view.window == nil { break }
            try? await Task.sleep(for: StripePageWatch.every)
        } while !leaving && view.window != nil && ContinuousClock.now < deadline
        if leaving { return attempt.succeeded() }
        attempt.failed(.timeout)
        // Still waiting: back in the app, it is asked again.
        amounts.isUserInteractionEnabled = true
        warn(Strings.Credit.unconfirmed)
    }

    private func open(_ url: URL) {
        let page = SFSafariViewController(url: url)
        page.dismissButtonStyle = .close
        page.delegate = self
        browser = page
        present(page, animated: true)
        // Closes once it is done: the gate turned done (`showDone` puts it away), or Stripe sent the person back.
        StripePageWatch.watch(page, check: { [weak self] in await self?.checkBack() }, back: { [weak self, weak page] how in
            self?.returned = how
            page?.dismiss(animated: true) { MainActor.assumeIsolated { self?.browserClosed() } }
        })
    }

    private func browserClosed() {
        browser = nil
        closed?.resume()
        closed = nil
    }

    /// The server asks Stripe what changed, then onboarding is read again:
    /// a gate done now moves the step on (`showDone`). One at a time.
    func checkBack(_ attempt: ConfigAttempt? = nil) async {
        guard !leaving else { return }
        let error = await verification.check(session, topUp: topUp)
        if !leaving, let error { attempt?.ended(error) }
    }

    /// Payments are off on the server for now: Skip for now is the way on.
    private func showUnavailable() {
        warn(Strings.CloudOnboarding.creditUnavailable(skippable: skippable))
        if skippable { primary.isHidden = true }
        relayout()
    }

    /// The team holds credit: on by itself once the browser is put away.
    func showDone(_ leave: @escaping @MainActor () -> Void) {
        guard !leaving else { return }
        leaving = true
        waiting = false
        secondary?.isHidden = true
        primary.isEnabled = false
        amounts.isUserInteractionEnabled = false
        let go = { [weak self] in
            self?.browserClosed()
            leave()
        }
        if let browser, browser.presentingViewController != nil {
            browser.dismiss(animated: true) { MainActor.assumeIsolated { go() } }
        } else {
            Task { @MainActor in go() }
        }
    }

    func say(_ problem: String?) { warn(problem) }

    // MARK: Layout

    /// Between the amounts and what credit buys.
    private static let perksGap: CGFloat = 16

    override func contentHeight(width: CGFloat) -> CGFloat {
        amounts.height(width: width) + (perks.superview == nil ? 0 : Self.perksGap + perks.height(width: width))
    }

    override func layoutContent() {
        let width = content.bounds.width
        let top = amounts.height(width: width)
        amounts.setLayoutFrame(CGRect(x: 0, y: 0, width: width, height: top))
        guard perks.superview != nil else { return }
        perks.setLayoutFrame(CGRect(x: 0, y: top + Self.perksGap, width: width, height: perks.height(width: width)))
    }
}

/// The amounts a top-up offers, one pill each in a row
/// (`OnboardingAmountsLayout`): glass over the gradient, the chosen one
/// filled as a primary button is.
final class OnboardingAmountsView: UIView {
    private final class Pill: UIControl {
        let amount: Int64
        let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
        let fill = UIView()
        let label: StyledLabel

        init(_ money: Money) {
            amount = money.minor
            label = StyledLabel(style: TextStyle(.semiBold, size: 20, lineHeight: 24, maxScale: CloudStageLayout.Metrics.pillTextMaxScale),
                                color: Palette.startText, lines: 1, alignment: .center)
            super.init(frame: .zero)
            label.string = Strings.CloudOnboarding.amountText(money)
            for part in [glass, fill] {
                part.isUserInteractionEnabled = false
                part.clipsToBounds = true
                part.layer.cornerRadius = OnboardingAmountsLayout.Metrics.radius
                part.layer.cornerCurve = .continuous
            }
            label.isUserInteractionEnabled = false
            fill.backgroundColor = UIColor(Palette.roundButtonFill)
            for part in [glass, fill, label] as [UIView] { addSubview(part) }
            isAccessibilityElement = true
            accessibilityLabel = label.string
            update()
        }

        @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

        override var isSelected: Bool { didSet { update() } }
        override var isHighlighted: Bool { didSet { alpha = isHighlighted && !isSelected ? 0.7 : 1 } }

        private func update() {
            fill.isHidden = !isSelected
            label.color = isSelected ? Palette.roundButtonText : Palette.startText
            accessibilityTraits = isSelected ? [.button, .selected] : .button
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            glass.setLayoutFrame(bounds)
            fill.setLayoutFrame(bounds)
            label.setLayoutFrame(OnboardingAmountsLayout.label(in: bounds.size, height: label.measurable.height(fitting: bounds.width)))
        }
    }

    private let pills: [Pill]
    /// A pill tapped: its amount, in minor units.
    var picked: ((Int64) -> Void)?

    init(amounts: [Money]) {
        pills = amounts.map(Pill.init)
        super.init(frame: .zero)
        for pill in pills {
            pill.addAction(UIAction { [weak self, weak pill] _ in
                guard let self, let pill else { return }
                picked?(pill.amount)
            }, for: .touchUpInside)
            addSubview(pill)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func select(_ amount: Int64) {
        for pill in pills { pill.isSelected = pill.amount == amount }
    }

    func height(width: CGFloat) -> CGFloat { OnboardingAmountsLayout(width: width, count: pills.count).height }

    override func layoutSubviews() {
        super.layoutSubviews()
        for (pill, frame) in zip(pills, OnboardingAmountsLayout(width: bounds.width, count: pills.count).pills) { pill.setLayoutFrame(frame) }
    }
}

extension OnboardingCreditViewController: @MainActor SFSafariViewControllerDelegate {
    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        guard controller === browser else { return }
        browserClosed()
    }
}
#endif
