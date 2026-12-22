import XCTest
@testable import HappyCore

final class DictationInsertionTests: XCTestCase {
    private func at(_ location: Int, _ length: Int = 0) -> NSRange { NSRange(location: location, length: length) }

    private func said(_ words: String, in text: String, at location: Int) -> String {
        var place = DictationInsertion(text: text, selection: at(location))
        place.say(words)
        return place.text
    }

    // MARK: Where the words go

    func testWordsGoInAtTheCaretAndEachReadingReplacesTheLast() {
        var place = DictationInsertion(text: "Buy milk\nand eggs", selection: at(3))
        XCTAssertEqual(place.end, 3)
        place.say("flash")
        XCTAssertEqual(place.text, "Buy flash milk\nand eggs")
        place.say("fresh oat")
        XCTAssertEqual(place.text, "Buy fresh oat milk\nand eggs")
        XCTAssertEqual(place.end, 13)
        XCTAssertEqual(place.trailingLength, (" milk\nand eggs" as String).utf16.count)
    }

    func testNoWordsLeaveTheTextToTheLetter() {
        for text in ["", "  First\n\n  last ", "a\u{301}b", "👩🏽‍💻 x"] {
            for location in 0...text.utf16.count {
                var place = DictationInsertion(text: text, selection: at(location))
                place.say("never mind")
                place.say("")
                XCTAssertEqual(place.text, text)
            }
        }
    }

    func testSelectedTextIsKeptAndTheWordsFollowIt() {
        var place = DictationInsertion(text: "Buy milk today", selection: at(4, 4))
        place.say("and eggs")
        XCTAssertEqual(place.text, "Buy milk and eggs today")
        XCTAssertEqual(place.selection, at(4, 4))
    }

    func testASelectionPastTheEndOrInsideACharacterIsMovedOffIt() {
        XCTAssertEqual(said("more", in: "Buy", at: 40), "Buy more")
        XCTAssertEqual(said("more", in: "👩🏽‍💻", at: 3), "👩🏽‍💻 more")
    }

    func testOffsetsAreUTF16() {
        var place = DictationInsertion(text: "👍 x", selection: at(2))
        place.say("ok")
        XCTAssertEqual(place.text, "👍 ok x")
        XCTAssertEqual(place.end, 5)
    }

    func testSpacesOnlyWhereTheyBelong() {
        XCTAssertEqual(said("and eggs", in: "Buy milk", at: 8), "Buy milk and eggs")
        XCTAssertEqual(said("and eggs", in: "Buy milk\n", at: 9), "Buy milk\nand eggs")
        XCTAssertEqual(said("Please", in: "buy milk", at: 0), "Please buy milk")
        XCTAssertEqual(said("fresh", in: "Buy  milk", at: 4), "Buy fresh milk")
        XCTAssertEqual(said("milk", in: "Buy, please", at: 3), "Buy milk, please")
        XCTAssertEqual(said("two", in: "Milk ()", at: 6), "Milk (two)")
        XCTAssertEqual(said("牛乳", in: "買う", at: 2), "買う牛乳")
    }

    func testAnythingInTheComposerMakesItADraftToGoOnWith() {
        var empty = DictationInsertion(text: "", selection: at(0))
        XCTAssertFalse(empty.continuesDraft)
        empty.say("Buy")
        XCTAssertTrue(empty.rebase(onto: "Buy"))
        empty.say("Buy milk")
        XCTAssertFalse(empty.staysDraft, "the words alone made it a draft")
        for text in [" ", " \n", "\nBuy"] {
            let place = DictationInsertion(text: text, selection: at(0))
            XCTAssertTrue(place.continuesDraft)
            XCTAssertTrue(place.staysDraft)
        }
    }

    // MARK: Edited meanwhile

    func testAnEditAtOrBeforeThePlaceStaysAheadOfTheWords() {
        var place = DictationInsertion(text: "Start end", selection: at(5))
        XCTAssertTrue(place.rebase(onto: "Start typed end"))
        XCTAssertEqual(place.end, 11)
        XCTAssertNil(place.selection)
        place.say("words")
        XCTAssertEqual(place.text, "Start typed words end")

        XCTAssertTrue(place.rebase(onto: "Restart typed words end"))
        place.say("more words")
        XCTAssertEqual(place.text, "Restart typed more words end")
    }

    func testAnEditAfterTheWordsStaysBehindThem() {
        var place = DictationInsertion(text: "Start end", selection: at(5))
        place.say("words")
        XCTAssertTrue(place.rebase(onto: "Start words end, really"))
        place.say("")
        XCTAssertEqual(place.text, "Start end, really")
    }

    /// Each edit is taken in as it is made: together, the two leave neither
    /// end of the text as it was.
    func testEditsOnBothSidesOneAfterTheOtherKeepThePlace() {
        var place = DictationInsertion(text: "Buy milk", selection: at(4))
        XCTAssertTrue(place.rebase(onto: "Please Buy milk", caret: 7))
        XCTAssertEqual(place.end, 11)
        XCTAssertTrue(place.rebase(onto: "Please Buy milk today", caret: 21))
        XCTAssertEqual(place.end, 11)
        place.say("fresh")
        XCTAssertEqual(place.text, "Please Buy fresh milk today")
    }

    /// The same letters on both sides of an edit: only the caret says on
    /// which side of the place it was made.
    func testTheCaretTellsWhichSideARepeatedLetterWasTypedOn() {
        var behind = DictationInsertion(text: "Buy\n\nmilk", selection: at(3))
        XCTAssertTrue(behind.rebase(onto: "Buy\n\n\nmilk", caret: 6))
        behind.say("eggs")
        XCTAssertEqual(behind.text, "Buy eggs\n\n\nmilk")

        var ahead = DictationInsertion(text: "Buy\n\nmilk", selection: at(3))
        XCTAssertTrue(ahead.rebase(onto: "Buy\n\n\nmilk", caret: 4))
        ahead.say("eggs")
        XCTAssertEqual(ahead.text, "Buy\neggs\n\nmilk")
    }

    func testPunctuationTypedAtTheWordsStaysWithThem() {
        var place = DictationInsertion(text: "Buy milk", selection: at(4))
        place.say("fresh")
        XCTAssertTrue(place.rebase(onto: "Buy fresh, milk", caret: 10))
        XCTAssertEqual(place.text, "Buy fresh, milk")
        XCTAssertEqual(place.end, 9)
        place.say("fresh oat")
        XCTAssertEqual(place.text, "Buy fresh oat, milk")
        XCTAssertEqual(place.trailingLength, 6)

        // More typed at it, then taken back.
        XCTAssertTrue(place.rebase(onto: "Buy fresh oat,! milk", caret: 15))
        XCTAssertTrue(place.rebase(onto: "Buy fresh oat, milk", caret: 14))
        place.say("ripe")
        XCTAssertEqual(place.text, "Buy ripe, milk")

        // Without the words the comma closes up, one space after it.
        place.say("")
        XCTAssertEqual(place.text, "Buy, milk")
        XCTAssertEqual(place.end, 3)
        place.say("fresh")
        XCTAssertEqual(place.text, "Buy fresh, milk")
    }

    func testCancelledWordsLeaveNoExtraSpaceBesideWhatWasTypedAtThem() {
        func cancelled(_ text: String, at location: Int, shown: String, edited: String, caret: Int) -> String {
            var place = DictationInsertion(text: text, selection: at(location))
            place.say("fresh")
            XCTAssertEqual(place.text, shown)
            XCTAssertTrue(place.rebase(onto: edited, caret: caret))
            place.say("")
            return place.text
        }
        XCTAssertEqual(cancelled("Buy milk", at: 3, shown: "Buy fresh milk", edited: "Buy fresh, milk", caret: 10), "Buy, milk")
        XCTAssertEqual(cancelled("Buy milk", at: 4, shown: "Buy fresh milk", edited: "Buy fresh bread milk", caret: 15), "Buy bread milk")
        XCTAssertEqual(cancelled("Buy milk", at: 4, shown: "Buy fresh milk", edited: "Buy fresh  milk", caret: 10), "Buy milk")
        XCTAssertEqual(cancelled("Buy ", at: 4, shown: "Buy fresh", edited: "Buy fresh.", caret: 10), "Buy.")
        XCTAssertEqual(cancelled("Buy milk", at: 3, shown: "Buy fresh milk", edited: "Buy some fresh milk", caret: 9), "Buy some milk")
        // The generated space deleted by hand.
        XCTAssertEqual(cancelled("Buy milk", at: 4, shown: "Buy fresh milk", edited: "Buy freshmilk", caret: 9), "Buy milk")
        XCTAssertEqual(cancelled("Buy", at: 3, shown: "Buy fresh", edited: "fresh", caret: 0), "")
    }

    /// "car" replaced by "cargo" and "go" typed after "car" leave the same
    /// text: only what was replaced tells them apart.
    func testWordsReplacedByLongerOnesAreAnEditIntoThem() {
        var place = DictationInsertion(text: "Send details", selection: at(5))
        place.say("car")
        XCTAssertEqual(place.text, "Send car details")
        var typed = place
        XCTAssertFalse(place.rebase(onto: "Send cargo details", caret: 10, replaced: at(5, 3)))
        XCTAssertTrue(typed.rebase(onto: "Send cargo details", caret: 10, replaced: at(8)))
        typed.say("card")
        XCTAssertEqual(typed.text, "Send cardgo details")

        // One that can't have made the change: the texts are compared.
        var wrong = DictationInsertion(text: "Send details", selection: at(5))
        wrong.say("car")
        for replaced in [at(0, 2), at(12, 40), at(9, 2)] {
            var place = wrong
            XCTAssertTrue(place.rebase(onto: "Send car, details", caret: 9, replaced: replaced))
            XCTAssertEqual(place.trailingLength, 9)
        }
    }

    func testASpaceDeletedBesideTheWordsStaysGone() {
        // The generated one after them, then one that was there.
        for location in [6, 5] {
            var place = DictationInsertion(text: "Check mail", selection: at(location))
            place.say("voice")
            XCTAssertEqual(place.text, "Check voice mail")
            XCTAssertTrue(place.rebase(onto: "Check voicemail", caret: 11, replaced: at(11, 1)))
            place.say("voice")
            XCTAssertEqual(place.text, "Check voicemail")
            place.say("the voice")
            XCTAssertEqual(place.text, "Check the voicemail")
        }
        // The same before them.
        for (text, location) in [("Under", 5), ("Under ", 6)] {
            var place = DictationInsertion(text: text, selection: at(location))
            place.say("way")
            XCTAssertEqual(place.text, "Under way")
            XCTAssertTrue(place.rebase(onto: "Underway", caret: 5, replaced: at(5, 1)))
            place.say("ways")
            XCTAssertEqual(place.text, "Underways")
        }
        // One typed there, which took the generated one's place.
        var typed = DictationInsertion(text: "Check mail", selection: at(6))
        typed.say("voice")
        XCTAssertTrue(typed.rebase(onto: "Check voice  mail", caret: 12, replaced: at(11)))
        typed.say("voice")
        XCTAssertEqual(typed.text, "Check voice mail")
        XCTAssertTrue(typed.rebase(onto: "Check voicemail", caret: 11, replaced: at(11, 1)))
        typed.say("voice")
        XCTAssertEqual(typed.text, "Check voicemail")
        // An edit elsewhere takes no space away.
        var place = DictationInsertion(text: "Check mail", selection: at(6))
        place.say("voice")
        XCTAssertTrue(place.rebase(onto: "Check voice mails", caret: 17, replaced: at(16)))
        place.say("my")
        XCTAssertEqual(place.text, "Check my mails")
    }

    func testTheSameTextIsNoEdit() {
        var place = DictationInsertion(text: "Start end", selection: at(5, 2))
        XCTAssertTrue(place.rebase(onto: "Start end"))
        XCTAssertEqual(place.selection, at(5, 2))
    }

    func testAnEditReachingIntoTheWordsChangesNothing() {
        var place = DictationInsertion(text: "Start end", selection: at(5))
        place.say("some words")
        let before = place
        XCTAssertFalse(place.rebase(onto: "Start some other words end!"))
        XCTAssertEqual(place, before)
    }

    func testAnEditSinceThePressMakesItADraft() {
        var beside = DictationInsertion(text: "", selection: at(0))
        beside.say("Buy milk")
        XCTAssertTrue(beside.rebase(onto: "Buy milk\n"))
        XCTAssertFalse(beside.continuesDraft)
        XCTAssertTrue(beside.staysDraft)

        var other = DictationInsertion(text: "", selection: at(0))
        other.restart(text: "Else", selection: at(4))
        XCTAssertTrue(other.staysDraft)

        var into = DictationInsertion(text: "", selection: at(0))
        into.say("Buy milk")
        XCTAssertFalse(into.rebase(onto: "Buy oat"))
        XCTAssertFalse(into.isAbandoned)
        into.abandon()
        XCTAssertTrue(into.isAbandoned)
        XCTAssertTrue(into.staysDraft)
        XCTAssertNil(into.selection)
    }

    func testAnotherTextTakesTheWordsAtItsCaretAndStaysADraft() {
        var place = DictationInsertion(text: "Start end", selection: at(5))
        XCTAssertFalse(place.rebase(onto: "Else"))
        place.restart(text: "Else", selection: at(4))
        place.say("words")
        XCTAssertEqual(place.text, "Else words")
        XCTAssertTrue(place.continuesDraft)
    }

    /// A caret past the words: with what was typed right at them, also once
    /// they are gone, or with the text after them.
    func testAnOffsetPastTheWordsMovesWithTheTextItIsIn() {
        func moved(_ text: String, _ caret: Int, said: String, typed live: String, then words: String, _ offset: Int) -> (String, Int) {
            var place = DictationInsertion(text: text, selection: at(caret))
            place.say(said)
            XCTAssertTrue(place.rebase(onto: live))
            let before = place
            place.say(words)
            return (place.text, place.offset(offset, from: before))
        }
        // "milk" typed against "oat", which is thrown away: after the "k".
        XCTAssertTrue(moved("Buy", 3, said: "oat", typed: "Buy oatmilk", then: "", 11) == ("Buy milk", 8))
        XCTAssertTrue(moved("Buy", 3, said: "oat", typed: "Buy oatmilk", then: "", 9) == ("Buy milk", 6))
        // After the comma, and in the text behind it.
        XCTAssertTrue(moved("Buy milk", 4, said: "fresh", typed: "Buy fresh, milk", then: "", 10) == ("Buy, milk", 4))
        XCTAssertTrue(moved("Buy milk", 4, said: "fresh", typed: "Buy fresh, milk", then: "", 12) == ("Buy, milk", 6))
        XCTAssertTrue(moved("Buy milk", 4, said: "fresh", typed: "Buy fresh, milk", then: "fresh oat", 10) == ("Buy fresh oat, milk", 14))
        // A typed space takes the place of the one put there.
        XCTAssertTrue(moved("Buy milk", 4, said: "fresh", typed: "Buy fresh  milk", then: "fresh", 10) == ("Buy fresh milk", 10))
    }
}
