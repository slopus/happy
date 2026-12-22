#if canImport(UIKit)
#if SWIFT_PACKAGE
import HappyTestSupport
#endif
import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// The card's one round button over Stop and a photo's Send: the microphone
/// stays over it unseen, so a hold reaches dictation and a tap still acts
/// (`AgentInputCardView.updateRecord`, `RecordButton.holdsFirst`). Whether
/// the hold may record is the owner's to say: the chat refuses it while its
/// agent works (`HostedDictationResumeTests`).
@MainActor
final class AgentInputStopDictationTests: XCTestCase {
    private final class Delegate: AgentInputCardDelegate {
        var primaryPresses = 0
        func agentInputCardDidPressPrimary(_ card: AgentInputCardView) { primaryPresses += 1 }
    }

    private func card(_ action: AgentInputPrimaryAction) -> (AgentInputCardView, RecordButton) {
        let card = AgentInputCardView(configuration: AgentInputCardConfiguration(placeholder: "Message"))
        card.frame = CGRect(x: 0, y: 0, width: 390, height: 120)
        let record = RecordButton(style: .composer)
        record.canRecord = { false }
        card.recordButton = record
        card.configuration.primaryAction = action
        card.layoutIfNeeded()
        return (card, record)
    }

    func testStopKeepsTheMicrophoneUnseenToHold() {
        let (_, record) = card(.stop)
        XCTAssertTrue(record.holdsFirst)
        XCTAssertTrue(record.isUserInteractionEnabled, "a hold over Stop reaches the microphone")
        XCTAssertGreaterThan(record.alpha, 0.01, "a hidden view gets no touches")
        XCTAssertFalse(record.isAccessibilityElement, "VoiceOver finds Stop, not the microphone")
    }

    func testWithoutAttachmentsOnlyStopHoldsFirst() {
        let (card, record) = card(.record)
        XCTAssertFalse(record.holdsFirst)
        XCTAssertTrue(record.isAccessibilityElement)
        card.configuration.primaryAction = .stop
        XCTAssertTrue(record.holdsFirst)
        // Typing a follow-up while the agent works: send, no microphone.
        card.configuration.primaryAction = .send
        XCTAssertFalse(record.holdsFirst)
        XCTAssertFalse(record.isUserInteractionEnabled)
        XCTAssertEqual(record.alpha, 0)
    }

    private func attachPhoto(to card: AgentInputCardView, resumes: Bool = true) {
        card.configuration.attachments = [
            AgentInputAttachmentPreview(
                id: "photo", fileURL: TestScratch.directory.appendingPathComponent("photo.jpg"),
                mimeType: "image/jpeg"
            )
        ]
        card.configuration.primaryAction = .resolve(
            hasComposerContent: !card.configuration.attachments.isEmpty, isSendBlocked: false,
            isSendDisabled: false, showAbortButton: false, canAbort: true, canRecord: true
        )
        card.configuration.resumesDictation = resumes
        card.frame.size.height = card.height(fitting: card.bounds.width)
        card.layoutIfNeeded()
    }

    func testHoldAfterAttachingPhotoReachesDictationWithoutSending() {
        let (card, record) = card(.record)
        let delegate = Delegate()
        card.delegate = delegate
        attachPhoto(to: card)
        XCTAssertEqual(card.configuration.primaryAction, .send)
        XCTAssertFalse(record.isAccessibilityElement)
        let center = CGPoint(x: record.bounds.midX, y: record.bounds.midY)
        XCTAssertTrue(card.hitTest(record.convert(center, to: card), with: nil) === record)

        // Exercise the real hold timer up to the microphone permission check.
        let attempted = expectation(description: "dictation requested")
        record.canRecord = {
            attempted.fulfill()
            return false
        }
        XCTAssertTrue(record.beginPress(at: center, time: ProcessInfo.processInfo.systemUptime))
        wait(for: [attempted], timeout: 3)
        record.endTracking(nil, with: nil)
        XCTAssertEqual(delegate.primaryPresses, 0)
        XCTAssertEqual(card.configuration.attachments.map(\.id), ["photo"])
    }

    func testPhotoTapSendsAndRemovingPhotoRestoresTextOnlySend() {
        let (card, record) = card(.send)
        let delegate = Delegate()
        card.delegate = delegate
        card.text = "Caption"
        attachPhoto(to: card)
        XCTAssertTrue(record.holdsFirst)
        XCTAssertTrue(record.beginPress(at: .zero, time: ProcessInfo.processInfo.systemUptime))
        record.endTracking(nil, with: nil)
        XCTAssertEqual(delegate.primaryPresses, 1)
        card.configuration.attachments = []
        card.configuration.resumesDictation = false
        XCTAssertFalse(record.holdsFirst)
        XCTAssertFalse(record.isUserInteractionEnabled)
    }

    /// A channel's composer: its dictation has no place in a draft, and
    /// goes as it is let go.
    func testAPhotoWhereDictationDoesNotResumeHasNoHold() {
        let (card, record) = card(.record)
        attachPhoto(to: card, resumes: false)
        XCTAssertEqual(card.configuration.primaryAction, .send)
        XCTAssertFalse(record.holdsFirst)
        XCTAssertFalse(record.isUserInteractionEnabled)
        XCTAssertEqual(record.alpha, 0)
    }

    func testPhotoArrivingUnderStopDoesNotTurnATapIntoSend() {
        let (card, record) = card(.stop)
        let delegate = Delegate()
        card.delegate = delegate
        XCTAssertTrue(record.beginPress(at: .zero, time: ProcessInfo.processInfo.systemUptime))
        attachPhoto(to: card)
        record.endTracking(nil, with: nil)
        XCTAssertEqual(delegate.primaryPresses, 0)
        card.configuration.primaryAction = .blocked
        XCTAssertFalse(record.isUserInteractionEnabled)
        card.configuration.primaryAction = .send
        XCTAssertTrue(record.holdsFirst)
    }

    func testATapOverStopStops() {
        let (card, record) = card(.stop)
        let delegate = Delegate()
        card.delegate = delegate
        record.onTap?()
        XCTAssertEqual(delegate.primaryPresses, 1)
    }
}
#endif
