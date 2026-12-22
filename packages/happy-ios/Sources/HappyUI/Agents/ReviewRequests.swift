#if canImport(UIKit)
import HappyCore
import StoreKit
import UIKit

/// Offer the boba card on a quiet return to Home. Only “Yeah!” requests an in-app review.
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
                guard !Task.isCancelled, let home, self.progress.eligible(),
                      let scene = Self.activeScene(for: home) else { return }
                let choice = RatingChoiceViewController(progress: self.progress) { [weak self, weak home, weak scene] in
                    guard let self, let home, let scene, Self.activeScene(for: home) === scene else { return }
                    self.request(scene)
                }
                home.present(choice, animated: true)
            }
        }
        if let transition = chat.transitionCoordinator {
            transition.animate(alongsideTransition: nil) { if !$0.isCancelled { finish() } }
        } else { finish() }
    }

    private static func activeScene(for home: UIViewController) -> UIWindowScene? {
        guard let navigation = home.navigationController, navigation.topViewController === home,
              navigation.transitionCoordinator == nil, home.presentedViewController == nil,
              !CallController.shared.isShowing, (PhoneDrawer.of(navigation)?.progress ?? 0) == 0,
              let window = home.viewIfLoaded?.window, window.isKeyWindow,
              window.rootViewController?.presentedViewController == nil,
              let scene = window.windowScene, scene.activationState == .foregroundActive else { return nil }
        return scene
    }
}
#endif
