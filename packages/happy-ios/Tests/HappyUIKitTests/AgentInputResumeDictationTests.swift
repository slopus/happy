#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// Going on with a draft by voice, in the card alone: the microphone under
/// Send only where the owner allows it, and words written into the middle
/// of the text without touching what follows them.
@MainActor
final class AgentInputResumeDictationTests: XCTestCase {
    private final class Delegate: AgentInputCardDelegate {
        var primaryPresses = 0
        func agentInputCardDidPressPrimary(_ card: AgentInputCardView) { primaryPresses += 1 }
    }

    private func card(_ text: String = "", caret: Int = 0) -> AgentInputCardView {
        let card = AgentInputCardView(configuration: AgentInputCardConfiguration(placeholder: "Message"))
        card.frame = CGRect(x: 0, y: 0, width: 390, height: 120)
        card.setText(text, selection: NSRange(location: caret, length: 0))
        card.layoutIfNeeded()
        return card
    }

    private func alpha(_ card: AgentInputCardView, at index: Int) -> CGFloat {
        let color = card.textView.textStorage.attribute(.foregroundColor, at: index, effectiveRange: nil) as? UIColor
        var alpha: CGFloat = 0
        color?.getRed(nil, green: nil, blue: nil, alpha: &alpha)
        return alpha
    }

    // MARK: The button

    func testSendKeepsTheMicrophoneOnlyWhileTheDraftMayGoOn() {
        let card = card("Buy milk")
        let delegate = Delegate()
        card.delegate = delegate
        let record = RecordButton(style: .composer)
        record.canRecord = { false }
        card.recordButton = record
        card.configuration.primaryAction = .send
        XCTAssertFalse(record.holdsFirst)
        XCTAssertFalse(record.isUserInteractionEnabled)

        card.configuration.resumesDictation = true
        XCTAssertTrue(record.holdsFirst)
        XCTAssertTrue(record.isUserInteractionEnabled)
        XCTAssertFalse(record.isAccessibilityElement, "VoiceOver finds Send, not the microphone")

        // A tap is Send's, and Send shows the press.
        XCTAssertTrue(record.beginPress(at: .zero, time: ProcessInfo.processInfo.systemUptime))
        XCTAssertTrue(card.primaryControl.isHighlighted)
        record.endTracking(nil, with: nil)
        XCTAssertFalse(card.primaryControl.isHighlighted)
        XCTAssertEqual(delegate.primaryPresses, 1)

        // Turned off under a finger: that press is over.
        XCTAssertTrue(record.beginPress(at: .zero, time: ProcessInfo.processInfo.systemUptime))
        card.configuration.resumesDictation = false
        XCTAssertFalse(card.primaryControl.isHighlighted)
        XCTAssertFalse(record.holdsFirst)
        XCTAssertFalse(record.isUserInteractionEnabled)
        record.endTracking(nil, with: nil)
        XCTAssertEqual(delegate.primaryPresses, 1)
    }

    func testABlockedOrBusySendHasNoMicrophone() {
        let card = card("Buy milk")
        let record = RecordButton(style: .composer)
        card.recordButton = record
        card.configuration.resumesDictation = true
        card.configuration.primaryAction = .blocked
        XCTAssertFalse(record.holdsFirst)
        card.configuration.primaryAction = .send
        XCTAssertTrue(record.holdsFirst)
        card.configuration.isPrimaryBusy = true
        XCTAssertFalse(record.holdsFirst)
    }

    /// What the chat does while its agent works: the hold is taken and
    /// refused, so lifting the finger after it neither stops nor sends.
    func testARefusedHoldOverStopOrSendDoesNothingAndATapStillActs() {
        for action in [AgentInputPrimaryAction.stop, .send] {
            let card = card(action == .send ? "Buy milk" : "")
            let delegate = Delegate()
            card.delegate = delegate
            let record = RecordButton(style: .composer)
            let asked = expectation(description: "asked over \(action)")
            record.canRecord = { asked.fulfill(); return false }
            card.recordButton = record
            card.configuration.resumesDictation = true
            card.configuration.primaryAction = action

            XCTAssertTrue(record.beginPress(at: .zero, time: ProcessInfo.processInfo.systemUptime))
            wait(for: [asked], timeout: 3)
            XCTAssertFalse(card.primaryControl.isHighlighted)
            record.endTracking(nil, with: nil)
            XCTAssertFalse(record.isRecording)
            XCTAssertEqual(delegate.primaryPresses, 0, "a hold over \(action) acted")

            XCTAssertTrue(record.beginPress(at: .zero, time: ProcessInfo.processInfo.systemUptime))
            record.endTracking(nil, with: nil)
            XCTAssertEqual(delegate.primaryPresses, 1, "a tap over \(action) did nothing")
        }
    }

    func testASecondPressWhileOneWaitsIsRefusedAndAsksOnce() {
        let card = card("Buy milk")
        let delegate = Delegate()
        card.delegate = delegate
        let record = RecordButton(style: .composer)
        // Fulfilled twice, it fails.
        let asked = expectation(description: "asked once")
        record.canRecord = { asked.fulfill(); return false }
        card.recordButton = record
        card.configuration.resumesDictation = true
        card.configuration.primaryAction = .send

        XCTAssertTrue(record.beginPress(at: .zero, time: ProcessInfo.processInfo.systemUptime))
        XCTAssertFalse(record.beginPress(at: .zero, time: ProcessInfo.processInfo.systemUptime))
        wait(for: [asked], timeout: 3)
        RunLoop.main.run(until: Date(timeIntervalSinceNow: RecordButton.holdDelay * 2))
        record.endTracking(nil, with: nil)
        XCTAssertEqual(delegate.primaryPresses, 0)
    }

    // MARK: The words

    func testLettingGoOfTheTextDrawsItAsTypedAndChangesNothingElse() {
        let card = card()
        card.setDictatedText("Buy flash milk", volatileLength: 10)
        XCTAssertEqual(alpha(card, at: 5), AgentInputCardView.dictatedTailAlpha, accuracy: 0.01)
        card.textView.selectedRange = NSRange(location: 4, length: 5)
        card.settleDictatedText()
        XCTAssertEqual(card.text, "Buy flash milk")
        XCTAssertEqual(card.selectedRange, NSRange(location: 4, length: 5))
        for index in 0..<14 { XCTAssertEqual(alpha(card, at: index), 1, accuracy: 0.01, "still dimmed at \(index)") }
    }

    /// An edit moves the dimmed letters, and one typed after them takes
    /// their colour: the next words leave none dimmed that are settled.
    func testNothingStaysDimmedAfterAnEditMovedTheWords() {
        let deleted = card("Buy", caret: 3)
        deleted.setDictatedText("Buy fresh", volatileLength: 5, previousEnd: 3)
        deleted.textView.textStorage.replaceCharacters(in: NSRange(location: 0, length: 4), with: "")
        XCTAssertEqual(alpha(deleted, at: 0), AgentInputCardView.dictatedTailAlpha, accuracy: 0.01)
        deleted.setDictatedText("fresh", volatileLength: 0, previousEnd: 5)
        for index in 0..<5 { XCTAssertEqual(alpha(deleted, at: index), 1, accuracy: 0.01, "still dimmed at \(index)") }

        let typed = card("Buy milk", caret: 4)
        typed.setDictatedText("Buy fresh milk", volatileLength: 5, trailingLength: 5, previousEnd: 4)
        typed.textView.textStorage.replaceCharacters(in: NSRange(location: 9, length: 0), with: ",")
        typed.setDictatedText("Buy fresh oat, milk", volatileLength: 3, trailingLength: 6, previousEnd: 9)
        for index in 0..<19 {
            let dimmed = (10..<13).contains(index)
            XCTAssertEqual(alpha(typed, at: index), dimmed ? AgentInputCardView.dictatedTailAlpha : 1, accuracy: 0.01, "at \(index)")
        }
    }

    func testWordsInTheMiddleDimAloneAndTheCaretFollowsThem() async {
        let card = card("Buy milk", caret: 3)
        card.setDictatedText("Buy fresh oat milk", volatileLength: 3, trailingLength: 5, previousEnd: 3)
        XCTAssertEqual(card.text, "Buy fresh oat milk")
        XCTAssertEqual(card.selectedRange, NSRange(location: 13, length: 0))
        XCTAssertEqual(alpha(card, at: 4), 1, accuracy: 0.01)
        XCTAssertEqual(alpha(card, at: 10), AgentInputCardView.dictatedTailAlpha, accuracy: 0.01)
        XCTAssertEqual(alpha(card, at: 12), AgentInputCardView.dictatedTailAlpha, accuracy: 0.01)
        XCTAssertEqual(alpha(card, at: 13), 1, accuracy: 0.01)
        XCTAssertEqual(alpha(card, at: 17), 1, accuracy: 0.01)

        card.setDictatedText("Buy fresh oats milk", volatileLength: 0, trailingLength: 5, previousEnd: 13)
        XCTAssertEqual(card.selectedRange, NSRange(location: 14, length: 0))
        for index in 0..<19 { XCTAssertEqual(alpha(card, at: index), 1, accuracy: 0.01, "still dimmed at \(index)") }

        // Thrown away: the text as it was, the caret where it was.
        card.setDictatedText("Buy milk", volatileLength: 0, trailingLength: 5, previousEnd: 14)
        XCTAssertEqual(card.text, "Buy milk")
        XCTAssertEqual(card.selectedRange, NSRange(location: 3, length: 0))
        let snapshot = await card.textSnapshot.text()
        XCTAssertEqual(snapshot, "Buy milk")
        XCTAssertEqual(card.textMirrorResets, 0)
    }

    func testACaretInTheTextAfterTheWordsMovesWithIt() {
        let card = card("Buy milk", caret: 6)
        card.setDictatedText("Buy fresh milk", volatileLength: 0, trailingLength: 5, previousEnd: 3)
        XCTAssertEqual(card.selectedRange, NSRange(location: 12, length: 0))
        card.textView.selectedRange = NSRange(location: 1, length: 1)
        card.setDictatedText("Buy oat milk", volatileLength: 0, trailingLength: 5, previousEnd: 9)
        XCTAssertEqual(card.selectedRange, NSRange(location: 1, length: 1))
    }

    /// "more" begins as "milk" does: the caret after its "m" stays there.
    func testACaretStaysInTextTheWordsBeginLike() {
        let card = card("Buy milk", caret: 5)
        card.setDictatedText("Buy more milk", volatileLength: 0, trailingLength: 5, previousEnd: 4, previousTail: 4)
        XCTAssertEqual(card.selectedRange, NSRange(location: 10, length: 0))
    }

    /// The words and the text after them end and start with the same
    /// letters or share an emoji's units: nothing is split or doubled.
    func testTheTextAfterTheWordsIsNeverCutInto() {
        let card = card("a👩🏽‍💻", caret: 1)
        let tail = ("👩🏽‍💻" as NSString).length
        card.setDictatedText("a 👩🏽‍🔬 👩🏽‍💻", volatileLength: tail, trailingLength: tail + 1, previousEnd: 1)
        XCTAssertEqual(card.text, "a 👩🏽‍🔬 👩🏽‍💻")
        card.setDictatedText("a 👩🏽‍💻 👩🏽‍💻", volatileLength: 0, trailingLength: tail + 1, previousEnd: 2 + tail)
        XCTAssertEqual(card.text, "a 👩🏽‍💻 👩🏽‍💻")
        XCTAssertEqual(card.selectedRange, NSRange(location: 2 + tail, length: 0))
        card.setDictatedText("a👩🏽‍💻", volatileLength: 0, trailingLength: tail, previousEnd: 2 + tail)
        XCTAssertEqual(card.text, "a👩🏽‍💻")
        XCTAssertEqual(card.selectedRange, NSRange(location: 1, length: 0))
    }
}
#endif
