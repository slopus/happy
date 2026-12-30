import XCTest
@testable import HappyCore

final class OnboardingCompanionTests: XCTestCase {
    func testDesktopChatCannotOfferAPluginOrCompleteHere() throws {
        var state = OnboardingChatState()
        for status in ["waiting", "completable"] {
            let json = """
            {"continue_on_desktop":true,"status":"\(status)","items":[],"cursor":"1",
             "input":{"kind":"step","step":"plugins"},"awaiting":"a1","text_open":true,
             "server":{"id":"s","name":"acme","url":"https://example.org"}}
            """
            state.apply(try JSONDecoder().decode(OnboardingChatRead.self, from: Data(json.utf8)))
            XCTAssertNil(state.awaitedStep)
            XCTAssertNil(state.textReplyTo)
            XCTAssertFalse(state.completable)
        }
    }

    func testOpenChatChecksOwnershipBeforeTheNativePluginsWalk() throws {
        var answer = try OnboardingTests.read(#"""
        {"chat":{"status":"open"},"finished":false,"desktopHandoff":{"state":"none","required":false,"desktop":true},
         "gates":[{"id":"plugins","scope":"member","requirement":"optional","status":"open","canComplete":true}]}
        """#)
        XCTAssertTrue(answer.hasOpenChat)
        XCTAssertEqual(answer.computerStep().gates.map(\.id), ["plugins"])
        answer.continueOnDesktop = true
        var flow = OnboardingFlow(onboarding: answer.computerStep())
        XCTAssertNil(flow.step(.opened(joined: true)))
        XCTAssertNil(flow.step(.shown(.home)))
        XCTAssertEqual(flow.pinned, Onboarding.setupGate)
        XCTAssertFalse(try XCTUnwrap(flow.plan).skippable)
        XCTAssertFalse(answer.canFinishOnPhone)
    }
}
