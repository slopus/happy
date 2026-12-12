#if canImport(UIKit)
import HappyCore
import StoreKit
import UIKit

/// Only the foreground return to Home can present an automatic StoreKit request.
@MainActor
final class ReviewRequests {
    static let shared = ReviewRequests()
    private let progress: ReviewProgress
    private let request: (UIWindowScene) -> Void
    private var pending: Task<Void, Never>?

    init(progress: ReviewProgress = .shared, request: @escaping (UIWindowScene) -> Void = { scene in
        if #available(iOS 18, *) { AppStore.requestReview(in: scene) }
        else { SKStoreReviewController.requestReview(in: scene) }
    }) {
        self.progress = progress
        self.request = request
    }

    static func isComplete(_ chat: ChatSnapshot) -> Bool {
        guard chat.synced, !chat.working, chat.queued == 0, chat.error == nil, !chat.notFound,
              case .turnEnd(let end) = chat.items.last?.role else { return false }
        return end.reason == "completed"
    }

    static func isComplete(_ facts: ChatSnapshotFacts, session: ChatSessionState, settings: AccountSettings) -> Bool {
        facts.isLoaded && facts.endsWithReply && facts.delivery.isEmpty && !facts.hasPendingQuestion
            && session.record != nil && !session.thinking && !session.hasPendingPermission
            && !settings.bool("reviewPromptAnswered") && settings["reviewPromptLikedApp"]?.boolValue == nil
    }

    /// Called from a chat being popped. An interrupted swipe never asks.
    func leaving(_ chat: UIViewController) {
        guard chat.isMovingFromParent, let navigation = chat.navigationController,
              let home = navigation.topViewController, ShellViewController.isHome(home) else { return }
        let finish = { [weak self, weak home] in
            guard let self, let home, self.progress.eligible() else { return }
            self.pending?.cancel()
            self.pending = Task { [weak home] in
                try? await Task.sleep(for: .seconds(2))
                guard !Task.isCancelled, let home, let navigation = home.navigationController,
                      navigation.topViewController === home, navigation.transitionCoordinator == nil,
                      home.presentedViewController == nil, !CallController.shared.isShowing,
                      (PhoneDrawer.of(navigation)?.progress ?? 0) == 0,
                      let window = home.viewIfLoaded?.window, window.isKeyWindow,
                      window.rootViewController?.presentedViewController == nil,
                      let scene = window.windowScene, scene.activationState == .foregroundActive else { return }
                self.recordRequest()
                self.request(scene)
            }
        }
        if let transition = chat.transitionCoordinator {
            transition.animate(alongsideTransition: nil) { if !$0.isCancelled { finish() } }
        } else { finish() }
    }

    /// StoreKit offers no result. A request or an opened write-review link starts the same quiet period.
    func recordRequest(now: Date = Date()) {
        pending?.cancel()
        pending = nil
        progress.recordRequest(now: now)
    }
}
#endif
