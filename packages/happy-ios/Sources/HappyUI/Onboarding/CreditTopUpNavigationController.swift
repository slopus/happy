#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Add credit from a conversation the team's Happy credits ran out in
/// (`Failure.creditsSpent`; Kirill asked for it): onboarding's own Add
/// credit step over the conversation with a Close, whether or not its
/// `payment` gate is open and whether or not a card is on file: Stripe's
/// page takes the card. No promotion is read or shown. Paying through
/// Stripe here is what onboarding does (`OnboardingPlan.passesOver`);
/// Settings › Billing stays read-only.
///
/// What the step asks after Stripe's page is read here (`read`) in place of
/// onboarding: the server saying that a top-up opened here is paid closes
/// it, back on the conversation, whose card then offers Retry.
final class CreditTopUpNavigationController: UINavigationController {
    private struct Opened {
        var amount: Money
        var key: String
    }

    private let session: Session
    /// The top-ups opened here and not known to have ended, by ID.
    private var pending: [String: Opened] = [:]

    private init(session: Session, context: AppContext, account: PaymentsAccount) {
        self.session = session
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .fullScreen
        AppCoordinator.applyAppearance(to: navigationBar)
        let step = OnboardingCreditViewController(
            context: context, session: session, payment: TopUp.payment(onboarding: session.onboarding.flow.onboarding, account: account),
            optional: false, skippable: false, topUp: self)
        step.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in
            Analytics.shared.controlUsed(.close, on: .creditPurchase)
            self?.dismiss(animated: true)
        })
        step.navigationItem.leftBarButtonItem?.accessibilityIdentifier = "top-up-close"
        setViewControllers([step], animated: false)
        Analytics.shared.screenViewed(.creditPurchase)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var supportedInterfaceOrientations: UIInterfaceOrientationMask { topOrientations }

    // MARK: Opening

    private static var opening = false

    /// Over `controller`, once the account is read. A server that can't take
    /// payments, or won't from this person, says so in an alert instead;
    /// a team that has credit by now, or whose monthly cap is reached, is
    /// asked for nothing: `needless` has the card say so.
    static func open(session: Session, from controller: UIViewController, needless: @escaping @MainActor () -> Void = {}) {
        guard !opening, let context = session.context else { return }
        opening = true
        Task { @MainActor [weak controller] in
            defer { opening = false }
            let read: Result<PaymentsAccount, Error>
            do { read = .success(try await session.readPayments()) } catch { read = .failure(error) }
            guard let controller, controller.viewIfLoaded?.window != nil, controller.presentedViewController == nil else { return }
            switch read {
            case .failure(let error):
                Alerts.show(Strings.Credit.add, words(error), on: controller)
            case .success(let account) where !account.enabled:
                Alerts.show(Strings.Credit.add, Strings.CloudOnboarding.creditUnavailable(skippable: false), on: controller)
            case .success(let account):
                guard !account.hasCredit, !account.capReached else { return needless() }
                controller.present(CreditTopUpNavigationController(session: session, context: context, account: account), animated: true)
            }
        }
    }

    private static func words(_ error: Error) -> String {
        if PaymentsRefusal.hides(error) { return Strings.Credit.askOwner }
        if Payments.unavailable(error) { return Strings.CloudOnboarding.creditUnavailable(skippable: false) }
        let said = Store.describe(error)
        return said.isEmpty ? Strings.CloudOnboarding.creditFailed : said
    }

    // MARK: What the server says

    /// Add credit opened `page`, or was answered how it stands.
    func opened(_ page: TopUpPage, amount: Money, key: String) {
        guard let id = page.id, page.state != .ended else { return }
        pending[id] = Opened(amount: amount, key: key)
    }

    /// The team's account now, after Stripe was asked again, and what
    /// follows from it for the step on screen.
    func read() async throws {
        let account = try await session.readPayments()
        // One the account no longer lists as pending was paid or ended: only
        // the server's word on that very top-up says which, never a balance
        // that something else may have raised.
        for (id, top) in pending where !account.pendingTopUps.contains(where: { $0.id == id }) {
            let page = try await session.client.topUp(top.amount, idempotencyKey: top.key)
            switch page.state {
            case .paid:
                (topViewController as? OnboardingCreditViewController)?.showDone { [weak self] in self?.dismiss(animated: true) }
                return
            case .ended: pending[id] = nil
            case .open, .unknown: break
            }
        }
    }
}
#endif
