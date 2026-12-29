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
}
