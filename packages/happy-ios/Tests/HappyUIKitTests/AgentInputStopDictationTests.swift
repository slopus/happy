#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// The composer's one round button while the agent works: Stop shows, and
/// the microphone stays over it unseen, so a hold dictates the next message
/// and a tap still stops (`AgentInputCardView.updateRecord`,
/// `RecordButton.holdsFirst`).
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

    func testOnlyStopHoldsFirst() {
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

    func testATapOverStopStops() {
        let (card, record) = card(.stop)
        let delegate = Delegate()
        card.delegate = delegate
        record.onTap?()
        XCTAssertEqual(delegate.primaryPresses, 1)
    }
}
#endif
