import HappyCore
import XCTest

/// The sign-in code in whatever a person copied out of their mail app.
final class EmailCodeTests: XCTestCase {
    func testTheCodeAloneIsTheCode() {
        XCTAssertEqual(EmailCode.find(in: "123456"), "123456")
        XCTAssertEqual(EmailCode.find(in: " 123456\n"), "123456")
        XCTAssertEqual(EmailCode.find(in: "000000"), "000000")
    }

    func testTheFirstRunOfExactlySixDigitsIsTaken() {
        XCTAssertEqual(EmailCode.find(in: "Your Happy sign-in code is 428913. It expires in 10 minutes."), "428913")
        XCTAssertEqual(EmailCode.find(in: "428913 is your code"), "428913")
        XCTAssertEqual(EmailCode.find(in: "Code: 428913\nDidn’t ask for it? Ignore this email."), "428913")
        XCTAssertEqual(EmailCode.find(in: "111111 or 222222"), "111111", "the first")
        // A longer or shorter number beside it isn't the code.
        XCTAssertEqual(EmailCode.find(in: "Order 20261128, code 428913"), "428913")
        XCTAssertEqual(EmailCode.find(in: "© 2026 Happy. Code 428913, ref 12345678"), "428913")
        XCTAssertEqual(EmailCode.find(in: "10 minutes left for 428913"), "428913")
        XCTAssertEqual(EmailCode.find(in: "https://auth.happy.engineering/?code=428913&x=1"), "428913")
    }

    func testSixDigitsInAllAreTheCodeHoweverTheyAreSpaced() {
        XCTAssertEqual(EmailCode.find(in: "123 456"), "123456")
        XCTAssertEqual(EmailCode.find(in: "123-456"), "123456")
        XCTAssertEqual(EmailCode.find(in: "1 2 3 4 5 6"), "123456")
        XCTAssertEqual(EmailCode.find(in: "Code: 12 34 56."), "123456")
    }

    func testTextWithoutACodeHasNone() {
        for text in ["", "hello", "12345", "1234567", "12345678901", "123 4567", "call 555 0100 2368", "2026-11-28 03:22", "１２３４５６", "١٢٣٤٥٦", "12345\u{301}6"] {
            XCTAssertNil(EmailCode.find(in: text), text)
        }
    }

    /// A code typed a key at a time: its digits so far, six at most.
    func testTypingKeepsTheDigitsSoFar() {
        XCTAssertEqual(EmailCode.entered("4", after: ""), "4")
        XCTAssertEqual(EmailCode.entered("4930", after: "493"), "4930")
        XCTAssertEqual(EmailCode.entered("493021", after: "49302"), "493021")
        XCTAssertEqual(EmailCode.entered("4930217", after: "493021"), "493021", "a key past the sixth changes nothing")
        XCTAssertEqual(EmailCode.entered("49302", after: "493021"), "49302", "deleting")
        XCTAssertEqual(EmailCode.entered("", after: "4"), "")
        XCTAssertEqual(EmailCode.entered("49a", after: "49"), "49", "only digits")
    }

    /// Text arriving whole (the edit menu's Paste, the keyboard's
    /// suggestion): the code in it, whatever the field held.
    func testTextArrivingWholeGivesItsCode() {
        XCTAssertEqual(EmailCode.entered("Your code is 493021", after: ""), "493021")
        XCTAssertEqual(EmailCode.entered("493021", after: ""), "493021", "the keyboard's suggestion")
        XCTAssertEqual(EmailCode.entered("493 021", after: ""), "493021")
        XCTAssertEqual(EmailCode.entered("12Your Happy code is 493021. It expires in 10 minutes.", after: "12"), "493021", "over what was typed")
        XCTAssertEqual(EmailCode.entered("Order 20261128, code 493021", after: ""), "493021")
        XCTAssertEqual(EmailCode.entered("493", after: ""), "493", "part of one is kept, to go on from")
    }

    /// Text arriving whole with no code in it: nothing of it is taken, so
    /// digits cut out of a sentence or a phone number are never checked as
    /// a code. Digits alone, six at most, are part of one and are kept.
    func testTextArrivingWholeWithoutACodeIsRefusedWhole() {
        XCTAssertEqual(EmailCode.entered("call 555 0100 2368", after: ""), "")
        XCTAssertEqual(EmailCode.entered("12call 555 0100 2368", after: "12"), "12")
        XCTAssertEqual(EmailCode.entered("https://example.com/1234567", after: "12"), "12")
        XCTAssertEqual(EmailCode.entered("12See you at 9", after: "12"), "12")
        XCTAssertEqual(EmailCode.entered("12hello", after: "12"), "12")
        XCTAssertEqual(EmailCode.entered("hello", after: ""), "")
        XCTAssertEqual(EmailCode.entered("12345678", after: "12"), "12", "more digits than a code")
        XCTAssertEqual(EmailCode.entered("12493", after: "12"), "12493", "digits alone go on from what is there")
    }

    func testTheLengthIsSix() {
        XCTAssertEqual(EmailCode.length, 6)
    }
}
