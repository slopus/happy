#if canImport(UIKit)
import HappyCore
import HappyLayout
@testable import HappyUI
import UIKit
import XCTest

/// A link in the composer is a chip: one piece to the caret and to
/// Backspace, back with undo, and the Markdown it was when saved.
@MainActor
final class ComposerChipTests: XCTestCase {
    private var window: UIWindow!
    private var card: AgentInputCardView!
    private let link = "[Launch plan](https://acme.happybases.com/agents/a1)"
    private let chip = "\u{202F}@Launch plan\u{202F}\u{2060}"

    override func setUp() async throws {
        LegacyFonts.registerBundledFonts()
        window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 852))
        card = AgentInputCardView(configuration: AgentInputCardConfiguration(placeholder: "Message"))
        card.mentionHome = Mentions.Home(instanceId: "i1", server: "acme")
        window.addSubview(card)
        window.isHidden = false
        card.frame = CGRect(x: 0, y: 0, width: 377, height: 120)
        card.layoutIfNeeded()
    }

    override func tearDown() async throws { window.isHidden = true; window = nil; card = nil }

    private var editor: AgentInputTextView { card.textView }

    func testALinkIsAChipAndIsSavedAsItWas() {
        card.setMarkdown("See \(link) now", animatesHeight: false)
        XCTAssertEqual(card.text, "See \(chip) now")
        XCTAssertEqual(card.markdown, "See \(link) now")
        XCTAssertNotNil(editor.textStorage.attribute(.composerChip, at: 5, effectiveRange: nil))
        XCTAssertNil(editor.textStorage.attribute(.composerChip, at: 1, effectiveRange: nil))
        XCTAssertNotNil(editor.textLayoutManager, "still TextKit 2")
    }

    func testAComputerAndARepositoryAreChips() {
        let saved = "Build [happy](happy://repositories/r1) on [core](happy://computers/01a24d4f-c3c4-73bb-8856-99259eac94fd)"
        card.setMarkdown(saved, animatesHeight: false)
        XCTAssertEqual(card.text, "Build \u{202F}@happy\u{202F}\u{2060} on \u{202F}@core\u{202F}\u{2060}")
        XCTAssertEqual(card.markdown, saved)
        XCTAssertNotNil(editor.textStorage.attribute(.composerChip, at: 7, effectiveRange: nil))
    }

    func testBackspaceTakesItWholeAndUndoPutsItBack() throws {
        card.setMarkdown("See \(link)", animatesHeight: false)
        XCTAssertTrue(editor.becomeFirstResponder())
        let undo = try XCTUnwrap(editor.undoManager)
        undo.removeAllActions()
        editor.selectedRange = NSRange(location: (card.text as NSString).length, length: 0)
        editor.deleteBackward()
        XCTAssertEqual(card.text, "See ")
        XCTAssertEqual(card.markdown, "See ")
        XCTAssertTrue(undo.canUndo)
        undo.undo()
        XCTAssertEqual(card.markdown, "See \(link)")
        XCTAssertNotNil(editor.textStorage.attribute(.composerChip, at: 5, effectiveRange: nil), "a chip again")
    }

    func testTheCaretStepsOverIt() {
        card.setMarkdown("See \(link) now", animatesHeight: false)
        let end = 4 + (chip as NSString).length
        editor.selectedRange = NSRange(location: 4, length: 0)
        editor.selectedRange = NSRange(location: 5, length: 0)
        XCTAssertEqual(editor.selectedRange, NSRange(location: end, length: 0), "forward")
        editor.selectedRange = NSRange(location: end - 1, length: 0)
        XCTAssertEqual(editor.selectedRange, NSRange(location: 4, length: 0), "back")
    }

    func testTypingBesideItIsPlain() {
        card.setMarkdown(link, animatesHeight: false)
        editor.selectedRange = NSRange(location: (card.text as NSString).length, length: 0)
        editor.insertText("!")
        XCTAssertEqual(card.markdown, link + "!")
        XCTAssertNil(editor.textStorage.attribute(.composerChip, at: (chip as NSString).length, effectiveRange: nil))
        let ink = editor.textStorage.attribute(.foregroundColor, at: (chip as NSString).length, effectiveRange: nil) as? UIColor
        XCTAssertEqual(ink?.resolvedColor(with: editor.traitCollection), UIColor(Palette.inputText).resolvedColor(with: editor.traitCollection))
    }

    func testAKeyboardsBackspaceIsAskedOfTheCardOnce() {
        card.setMarkdown("See \(link)", animatesHeight: false)
        let end = (card.text as NSString).length
        // As the software keyboard does: it asks for the last character alone.
        XCTAssertEqual(editor.delegate?.textView?(editor, shouldChangeTextIn: NSRange(location: end - 1, length: 1), replacementText: ""), false)
        XCTAssertEqual(card.markdown, "See ")
    }

    func testTwoOfOneNameKeepTheirLinks() {
        let other = link.replacingOccurrences(of: "a1", with: "a2")
        card.setMarkdown("\(link) \(other)", animatesHeight: false)
        XCTAssertEqual(card.markdown, "\(link) \(other)")
        editor.selectedRange = NSRange(location: (chip as NSString).length, length: 0)
        editor.deleteBackward()
        XCTAssertEqual(card.markdown, " \(other)")
    }
}
#endif
