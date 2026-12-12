#if canImport(UIKit)
import CryptoKit
import HappyCore
import StoreKit
import UIKit

/// Per installation. Keeps at most three hashes and two dates, never a transcript or a rating.
@MainActor
final class ReviewRequests {
    static let shared = ReviewRequests()
    private let defaults: UserDefaults
    private let request: (UIWindowScene) -> Void
    private var pending: Task<Void, Never>?

    init(defaults: UserDefaults = .standard, request: @escaping (UIWindowScene) -> Void = { scene in
        if #available(iOS 18, *) { AppStore.requestReview(in: scene) }
        else { SKStoreReviewController.requestReview(in: scene) }
    }) {
        self.defaults = defaults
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

    /// Called from a chat being popped. An interrupted swipe never gets counted.
    func leaving(_ chat: UIViewController, session: String) {
        guard chat.isMovingFromParent, let navigation = chat.navigationController,
              let home = navigation.topViewController, ShellViewController.isHome(home) else { return }
        let finish = { [weak self, weak home] in
            guard let self, let home, self.completed(session) else { return }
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

    func completed(_ session: String, now: Date = Date(), calendar: Calendar = .current) -> Bool {
        if let last = defaults.object(forKey: "review.requested") as? Date,
           now.timeIntervalSince(last) < 90 * 86_400 { return false }
        var sessions = defaults.stringArray(forKey: "review.sessions") ?? []
        let hash = Data(SHA256.hash(data: Data(session.utf8))).base64EncodedString()
        if sessions.count < 3, !sessions.contains(hash) {
            sessions.append(hash)
            defaults.set(sessions, forKey: "review.sessions")
        }
        guard let first = defaults.object(forKey: "review.first") as? Date else {
            defaults.set(now, forKey: "review.first")
            return false
        }
        return sessions.count >= 3 && calendar.compare(now, to: first, toGranularity: .day) == .orderedDescending
    }

    /// StoreKit offers no result. A request or an opened write-review link starts the same quiet period.
    func recordRequest(now: Date = Date()) {
        pending?.cancel()
        pending = nil
        defaults.set(now, forKey: "review.requested")
        defaults.removeObject(forKey: "review.first")
        defaults.removeObject(forKey: "review.sessions")
    }
}
#endif
