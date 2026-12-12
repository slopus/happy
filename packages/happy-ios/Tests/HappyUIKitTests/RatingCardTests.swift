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
    func testThreeDistinctSessionsOnTwoDaysPersistAndResetAfterCooldown() throws {
        let name = UUID().uuidString
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let requests = ReviewRequests(defaults: defaults)
        let first = Date(timeIntervalSince1970: 1_800_000_000)
        let tomorrow = first.addingTimeInterval(86_400)
        XCTAssertFalse(requests.completed("a", now: first))
        XCTAssertFalse(requests.completed("b", now: first))
        XCTAssertFalse(requests.completed("a", now: tomorrow))
        XCTAssertFalse(requests.completed("c", now: first))
        let restored = ReviewRequests(defaults: defaults)
        XCTAssertTrue(restored.completed("c", now: tomorrow))
        restored.recordRequest(now: tomorrow)
        for id in ["d", "e", "f"] { XCTAssertFalse(restored.completed(id, now: tomorrow.addingTimeInterval(90 * 86_400 - 1))) }
        XCTAssertFalse(restored.completed("g", now: tomorrow.addingTimeInterval(90 * 86_400)))
        XCTAssertFalse(restored.completed("h", now: tomorrow.addingTimeInterval(91 * 86_400)))
        XCTAssertTrue(restored.completed("i", now: tomorrow.addingTimeInterval(91 * 86_400)))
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

    func testImpressionRequiresHalfTheButtonAboveTheInset() {
        let card = RatingCardView { _ in XCTFail("A visibility check cannot open the store") }
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 360))
        let scroll = UIScrollView(frame: window.bounds)
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.contentInset.bottom = 34
        window.addSubview(scroll)
        scroll.addSubview(card)
        scroll.contentSize = CGSize(width: 393, height: 900)
        card.frame = CGRect(origin: CGPoint(x: 16, y: 400), size: card.sizeThatFits(CGSize(width: 361, height: 0)))
        card.layoutIfNeeded()
        let half = card.frame.minY + card.button.frame.midY - scroll.bounds.height + scroll.contentInset.bottom
        scroll.contentOffset.y = half - 1
        XCTAssertFalse(card.buttonIsVisible(in: scroll))
        scroll.contentOffset.y = half
        XCTAssertTrue(card.buttonIsVisible(in: scroll))
        card.isHidden = true
        XCTAssertFalse(card.buttonIsVisible(in: scroll))
        card.isHidden = false
        scroll.contentOffset.y = card.frame.minY + card.button.frame.midY + 1
        XCTAssertFalse(card.buttonIsVisible(in: scroll))
    }

    func testScrollableCardLinkAndReplay() async throws {
        var opened: URL?
        let card = RatingCardView { opened = $0 }
        let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 360))
        let scroll = UIScrollView(frame: window.bounds)
        scroll.contentInsetAdjustmentBehavior = .never
        window.addSubview(scroll)
        scroll.addSubview(card)
        window.isHidden = false
        defer { window.isHidden = true }
        scroll.contentSize = CGSize(width: 393, height: 800)
        card.frame = CGRect(origin: CGPoint(x: 16, y: 400), size: card.sizeThatFits(CGSize(width: 361, height: 0)))
        card.layoutIfNeeded()
        card.updateVisibility(in: scroll)
        XCTAssertTrue(card.boba.isHidden)
        scroll.contentOffset.y = 370
        card.updateVisibility(in: scroll)
        XCTAssertFalse(card.boba.isHidden)
        XCTAssertEqual(card.boba.scene, .boba)
        XCTAssertEqual(card.boba.isAccessibilityElement, !UIAccessibility.isReduceMotionEnabled)
        XCTAssertGreaterThanOrEqual(card.button.frame.height, 44)
        XCTAssertEqual(card.button.currentTitle, Strings.Rating.action)
        XCTAssertNil(opened)
        card.button.sendActions(for: .touchUpInside)
        XCTAssertEqual(opened?.absoluteString, "https://apps.apple.com/app/id6748571505?action=write-review")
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
            scroll.overrideUserInterfaceStyle = style
            scroll.backgroundColor = UIColor(Palette.settingsGround)
            scroll.layoutIfNeeded()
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
