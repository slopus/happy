import HappyCore
import XCTest

/// A walk's header shows only with more than one account on the phone
/// (Kirill, 2026-12-15), the one being onboarded among them.
final class OnboardingHeaderTests: XCTestCase {
    func testAWalkShowsItOnlyBesideAnotherAccount() {
        XCTAssertFalse(OnboardingHeader.shows(accounts: 0))
        XCTAssertFalse(OnboardingHeader.shows(accounts: 1), "a first server's walk")
        XCTAssertTrue(OnboardingHeader.shows(accounts: 2))
        XCTAssertTrue(OnboardingHeader.shows(accounts: 3))
    }
}
