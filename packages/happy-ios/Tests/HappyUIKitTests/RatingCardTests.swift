#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyStore
import Lottie
@testable import HappyUI
import UIKit
import XCTest

@MainActor
final class RatingCardTests: XCTestCase {
    func testImpressionNeedsHalfTheAffirmativeButtonVisible() {
        let viewport = CGRect(x: 0, y: 0, width: 342, height: 250)
        let button = CGRect(x: 22, y: 223, width: 298, height: 54)
        XCTAssertTrue(RatingChoiceViewController.visible(button, in: viewport))
        XCTAssertFalse(RatingChoiceViewController.visible(button.offsetBy(dx: 0, dy: 1), in: viewport))
        XCTAssertFalse(RatingChoiceViewController.visible(.zero, in: viewport))
    }

    func testOnlyAFinishedAgentTurnCounts() {
        var chat = ChatSnapshot()
        chat.synced = true
        XCTAssertFalse(ReviewRequests.isComplete(chat))
        for reason in ["error", "abort", "steering", "completed"] {
            chat.items = [ChatItem(id: "end", role: .turnEnd(.init(reason: reason, durationMs: nil, tools: 1, copyText: nil)), pieces: [], delivery: .sent)]
            XCTAssertEqual(ReviewRequests.isComplete(chat), reason == "completed")
        }
        chat.working = true
        XCTAssertFalse(ReviewRequests.isComplete(chat))
        chat.working = false
        chat.queued = 1
        XCTAssertFalse(ReviewRequests.isComplete(chat))
    }

    func testCLIRespectsEarlierAnswersAndUnfinishedWork() {
        let record = SessionRecord(id: "chat", seq: 1, createdAt: 0, updatedAt: 1, active: true, activeAt: 1, projectId: nil,
                                   metadataVersion: 0, metadataCipher: "", metadata: nil, agentStateVersion: 0, agentStateCipher: nil,
                                   agentState: nil, dataKeyCipher: nil, decryptable: true)
        var session = ChatSessionState(record: record, settings: AccountSettings())
        let reply = ChatMessage.agentText(AgentTextMessage(id: "answer", createdAt: 0, text: "Done"))
        let facts = ChatSnapshotFacts(LegacyChatSnapshot(sessionId: "chat", messages: [reply], isLoaded: true))
        XCTAssertTrue(ReviewRequests.isComplete(facts, session: session, settings: AccountSettings()))
        XCTAssertFalse(ReviewRequests.isComplete(facts, session: session, settings: AccountSettings(["reviewPromptAnswered": .bool(true)])))
        for liked in [true, false] {
            XCTAssertFalse(ReviewRequests.isComplete(facts, session: session, settings: AccountSettings(["reviewPromptLikedApp": .bool(liked)])))
        }
        session.record?.thinking = true
        XCTAssertFalse(ReviewRequests.isComplete(facts, session: session, settings: AccountSettings()))
    }

    func testYesRunsOnlyOnceAfterDismissalAndDeclinesHaveNoCallback() async throws {
        for choice in ["yes", "no", "escape"] {
            let name = UUID().uuidString
            let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
            defer { defaults.removePersistentDomain(forName: name) }
            let progress = ReviewProgress(defaults: defaults)
            var callbacks = 0
            var dismissals = 0
            var completion: (() -> Void)?
            let modal = RatingChoiceViewController(progress: progress, dismissChoice: { _, done in
                dismissals += 1
                completion = done
            }, afterYes: { callbacks += 1 })
            modal.loadViewIfNeeded()
            XCTAssertNil(defaults.object(forKey: "review.requested"))
            modal.beginAppearanceTransition(true, animated: false)
            modal.endAppearanceTransition()
            XCTAssertNotNil(defaults.object(forKey: "review.requested"))
            switch choice {
            case "yes": modal.card.yes.sendActions(for: .touchUpInside)
            case "no": modal.card.no.sendActions(for: .touchUpInside)
            default: XCTAssertTrue(modal.accessibilityPerformEscape())
            }
            modal.card.yes.sendActions(for: .touchUpInside)
            XCTAssertEqual(dismissals, 1)
            XCTAssertEqual(callbacks, 0, "The callback must wait for dismissal")
            completion?()
            XCTAssertEqual(callbacks, choice == "yes" ? 1 : 0)
        }
    }

    func testCardChoicesAndReplay() async throws {
        let card = RatingCardView()
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 400))
        window.addSubview(card)
        window.isHidden = false
        defer { window.isHidden = true }
        let size = card.sizeThatFits(CGSize(width: RatingCardLayout.width(in: window.bounds), height: 0))
        card.frame = RatingCardLayout.viewport(in: window.bounds, height: size.height)
        card.layoutIfNeeded()
        XCTAssertEqual(card.boba.scene, .boba)
        XCTAssertEqual(card.boba.isAccessibilityElement, !UIAccessibility.isReduceMotionEnabled)
        XCTAssertGreaterThanOrEqual(card.yes.frame.height, 44)
        XCTAssertTrue(card.boba.isLoaded, "The boba must be ready on the first frame")
        XCTAssertEqual(card.yes.frame.height, 54)
        XCTAssertEqual(card.no.frame.height, 63)
        XCTAssertEqual(card.yes.frame.maxY, card.no.frame.minY)
        XCTAssertEqual(card.yes.currentTitle, Strings.Rating.yes)
        XCTAssertEqual(card.no.currentTitle, Strings.Rating.no)
        for _ in 0..<250 where !card.boba.isLoaded || card.boba.progress < 0.999 { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(card.boba.isLoaded)
        XCTAssertEqual(card.boba.progress, 1, accuracy: 0.01)
        // As in StateSceneShots, the Core Animation tree isn't available to an
        // offscreen renderer. Rasterize the same file at the tested rest pose.
        let art = LottieAnimationView(animation: try XCTUnwrap(StateSceneView.read(.boba)), configuration: LottieConfiguration(renderingEngine: .mainThread))
        art.frame = card.boba.frame
        art.contentMode = .scaleAspectFit
        art.currentProgress = 1
        card.addSubview(art)
        card.boba.isHidden = true
        for style in [UIUserInterfaceStyle.light, .dark] {
            window.overrideUserInterfaceStyle = style
            window.backgroundColor = UIColor(Palette.settingsGround)
            window.layoutIfNeeded()
            let image = UIGraphicsImageRenderer(bounds: window.bounds).image { window.layer.render(in: $0.cgContext) }
            let shot = XCTAttachment(image: image)
            shot.name = style == .dark ? "Rating-dark" : "Rating-light"
            shot.lifetime = .keepAlways
            add(shot)
        }
        art.removeFromSuperview()
        card.boba.isHidden = false
        XCTAssertEqual(card.boba.accessibilityActivate(), !UIAccessibility.isReduceMotionEnabled)
    }
}
#endif
