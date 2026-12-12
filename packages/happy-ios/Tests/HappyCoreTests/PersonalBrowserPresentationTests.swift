import Foundation
import XCTest
import HappyWire
@testable import HappyCore

final class PersonalBrowserPresentationTests: XCTestCase {
    private func snapshot(_ connection: PersonalBrowserClient.Connection = .open, browser: PersonalBrowserState?, viewerId: String? = "v2") -> PersonalBrowserClient.Snapshot {
        var snapshot = PersonalBrowserClient.Snapshot()
        snapshot.connection = connection
        snapshot.viewerId = viewerId
        snapshot.browser = browser
        return snapshot
    }

    private var example: PersonalBrowserState { PersonalBrowserState(json: try! JSONValue.decode(Data(personalBrowserExample.utf8)))! }

    func testPhases() {
        XCTAssertEqual(PersonalBrowserPhase(snapshot(.connecting, browser: nil)), .connecting)
        XCTAssertEqual(PersonalBrowserPhase(snapshot(.reconnecting, browser: example)), .reconnecting)
        XCTAssertEqual(PersonalBrowserPhase(snapshot(.unsupported, browser: nil)), .unsupported)
        XCTAssertEqual(PersonalBrowserPhase(snapshot(.forbidden, browser: nil)), .forbidden)
        XCTAssertEqual(PersonalBrowserPhase(snapshot(.revoked, browser: nil)), .revoked)
        XCTAssertEqual(PersonalBrowserPhase(snapshot(browser: nil)), .connecting)
        XCTAssertEqual(PersonalBrowserPhase(snapshot(browser: example)), .live)
        var state = example
        state.tabs = []
        XCTAssertEqual(PersonalBrowserPhase(snapshot(browser: state)), .noTabs)
        for (status, phase) in [(PersonalBrowserState.Status.starting, PersonalBrowserPhase.starting), (.stopping, .stopping), (.stopped, .stopped), (.window, .window)] {
            state.status = status
            XCTAssertEqual(PersonalBrowserPhase(snapshot(browser: state)), phase)
        }
        state.status = nil
        XCTAssertEqual(PersonalBrowserPhase(snapshot(browser: state)), .starting, "a status this app doesn't know")
        state.status = .unavailable
        state.message = "Install Google Chrome."
        XCTAssertEqual(PersonalBrowserPhase(snapshot(browser: state)), .unavailable("Install Google Chrome."))
        state.status = .starting
        state.crash = .init(message: "Chrome exited with code 11.", at: 1, restarting: true)
        XCTAssertEqual(PersonalBrowserPhase(snapshot(browser: state)), .crashed("Chrome exited with code 11.", restarting: true))
        state.status = .stopped
        state.crash?.restarting = false
        XCTAssertEqual(PersonalBrowserPhase(snapshot(browser: state)), .crashed("Chrome exited with code 11.", restarting: false))
    }

    func testWhatTheScreenShows() {
        var live = snapshot(browser: example)
        live.focus = PersonalBrowserFocus(tabId: "T1", editable: true, inputType: "text")
        let shown = PersonalBrowserPresentation(live)
        XCTAssertEqual(shown.phase, .live)
        XCTAssertTrue(shown.interactive)
        XCTAssertEqual(shown.url, "https://mail.google.com/mail/u/0/")
        XCTAssertEqual(shown.host, "mail.google.com")
        XCTAssertTrue(shown.canGoBack)
        XCTAssertEqual(shown.tabs, [.init(id: "T1", title: "Inbox", active: true), .init(id: "T2", title: "", active: false)])
        XCTAssertEqual(shown.otherController, .some("MacBook"))
        XCTAssertFalse(shown.controlling)
        XCTAssertEqual(shown.focus?.inputType, "text")
        XCTAssertEqual(shown.prompts.map(\.id), ["p1", "p2", "p3"])

        // Nobody else in control; this phone is.
        var mine = example
        mine.controllerId = "v2"
        mine.viewers = mine.viewers.map { PersonalBrowserState.Viewer(id: $0.id, name: $0.name, controlling: $0.id == "v2") }
        let driving = PersonalBrowserPresentation(snapshot(browser: mine))
        XCTAssertNil(driving.otherController)
        XCTAssertTrue(driving.controlling)

        // A lost stream takes no input, raises no keyboard and asks nothing.
        var lost = live
        lost.connection = .reconnecting
        let away = PersonalBrowserPresentation(lost)
        XCTAssertFalse(away.interactive)
        XCTAssertNil(away.focus)
        XCTAssertEqual(away.prompts, [])

        // A prompt answered here is gone before the daemon says so.
        var answered = live
        answered.answered = ["p1"]
        XCTAssertEqual(PersonalBrowserPresentation(answered).prompts.map(\.id), ["p2", "p3"])
    }

    func testHosts() {
        XCTAssertEqual(PersonalBrowserPresentation.host("https://www.reddit.com/r/swift/"), "reddit.com")
        XCTAssertEqual(PersonalBrowserPresentation.host("http://localhost:3000/a"), "localhost")
        XCTAssertEqual(PersonalBrowserPresentation.host("about:blank"), "")
        XCTAssertEqual(PersonalBrowserPresentation.host("chrome://newtab/"), "")
        XCTAssertEqual(PersonalBrowserPresentation.host(""), "")
        XCTAssertEqual(PersonalBrowserPresentation.title(.init(id: "a", url: "https://news.ycombinator.com/", title: " ")), "news.ycombinator.com")
    }
}
