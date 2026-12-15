#if canImport(UIKit)
import HappyCore
import HappyLayout
import SafariServices
import UIKit

/// Add a card (the `paymentMethod` gate), for owners: Stripe's page puts a
/// card on file, and the server says the gate is done once it has one
/// (`hasPaymentMethod`). Desktop's step (AppCloudOnboarding.tsx), on the
/// phone; why iOS shows it at all is in `OnboardingPlan.passesOver`.
///
/// While the `card-bonus` promotion is available to this account, the step
/// says what it gives (`GET /v0/promotions/card-bonus`); a 404 or any other
/// failure is no promotion. Add card opens Stripe's page in the app's own
/// browser and waits; the browser closing, the app coming back or
/// `payments.updated` syncs payments and reads onboarding again, and the
/// step moves on by itself once its gate is done. A server that can't take
/// payments now (`503 payments_unavailable`) leaves Skip for now.
final class OnboardingCardViewController: CloudStageViewController, OnboardingStepScreen {
    private let session: Session
    private let skippable: Bool
    /// What the step says when it isn't waiting: the promotion's offer once read.
    private var body: String
    private(set) var promotion: Promotion?
    private var browser: SFSafariViewController?
    private var closed: CheckedContinuation<Void, Never>?
    /// Stripe's page was opened from this step and the gate isn't done yet.
    private(set) var waiting = false
    private var checking = false
    private var leaving = false
    /// `503 payments_unavailable` answered Add card.
    private var unavailable = false
    private var events: Task<Void, Never>?
    private var reading: Task<Void, Never>?
    nonisolated(unsafe) private var activeObserver: NSObjectProtocol?

    init(context: AppContext, session: Session, optional: Bool, skippable: Bool) {
        self.session = session
        self.skippable = skippable
        body = Strings.CloudOnboarding.cardBody
        super.init(context: context, scene: .mirrorBall, title: Strings.CloudOnboarding.cardTitle, body: body,
                   primary: Strings.CloudOnboarding.addCard, secondary: optional ? Strings.CloudOnboarding.skip : nil)
        raisesHeader = true
        // Skip for now in the bar, as the other steps have it (Steve, 2026-12-15).
        secondaryInBar = true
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
        primary.accessibilityIdentifier = "onboarding-primary"
        secondary?.accessibilityIdentifier = "onboarding-secondary"
        primary.action = { [weak self] in await self?.addCard() }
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
            show(promotion)
        }
    }

    /// What the promotion offers, if it is available to this account.
    func show(_ promotion: Promotion?) {
        self.promotion = promotion
        body = promotion?.offer.map { Strings.CloudOnboarding.cardBonus($0) } ?? Strings.CloudOnboarding.cardBody
        if !waiting, !unavailable { say(body: body) }
    }

    private func say(body: String) {
        guard bodyLabel.string != body else { return }
        bodyLabel.string = body
        relayout()
    }

    // MARK: Adding a card

    /// Stripe's page, then the wait for the person to come back from it;
    /// the button keeps its spinner until onboarding is read again.
    func addCard() async {
        warn(nil)
        let url: URL
        do { url = try await session.client.paymentsSetup() }
        catch {
            if Payments.unavailable(error) { showUnavailable() } else { warn(Strings.CloudOnboarding.cardFailed) }
            return
        }
        guard !leaving, view.window != nil else { return }
        waiting = true
        say(body: Strings.CloudOnboarding.cardWaiting)
        await withCheckedContinuation { continuation in
            closed = continuation
            open(url)
        }
        await checkBack()
        guard !leaving else { return }
        waiting = false
        say(body: body)
    }

    private func open(_ url: URL) {
        let page = SFSafariViewController(url: url)
        page.dismissButtonStyle = .close
        page.delegate = self
        browser = page
        present(page, animated: true)
    }

    /// The browser closed by hand, or put away for the step to move on.
    private func browserClosed() {
        browser = nil
        closed?.resume()
        closed = nil
    }

    /// The server asks Stripe what changed, then onboarding is read again:
    /// a gate done now moves the step on (`showDone`). One at a time.
    func checkBack() async {
        guard !checking, !leaving else { return }
        checking = true
        defer { checking = false }
        try? await session.client.paymentsSync()
        try? await session.onboarding.read()
    }

    /// Payments are off on the server for now: Skip for now is the way on.
    private func showUnavailable() {
        unavailable = true
        say(body: Strings.CloudOnboarding.cardUnavailable(skippable: skippable))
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
}

extension OnboardingCardViewController: @MainActor SFSafariViewControllerDelegate {
    func safariViewControllerDidFinish(_ controller: SFSafariViewController) {
        guard controller === browser else { return }
        browserClosed()
    }
}
#endif
