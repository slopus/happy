import HappyCore
import XCTest

/// Onboarding's header shows only with more than one account on the phone
/// (Kirill, 2026-12-15), the one being onboarded counted alike.
final class OnboardingHeaderTests: XCTestCase {
    func testAWalkShowsItOnlyBesideAnotherAccount() {
        XCTAssertFalse(OnboardingHeader.shows(accounts: 1, adding: false), "a first server's walk")
        XCTAssertTrue(OnboardingHeader.shows(accounts: 2, adding: false))
        XCTAssertTrue(OnboardingHeader.shows(accounts: 3, adding: false))
    }

    /// Before the walk the account being added isn't on the phone yet: it counts as one more.
    func testBeforeTheWalkTheAccountBeingAddedCountsAsOneMore() {
        XCTAssertFalse(OnboardingHeader.shows(accounts: 0, adding: true), "first launch")
        XCTAssertTrue(OnboardingHeader.shows(accounts: 1, adding: true))
        XCTAssertTrue(OnboardingHeader.shows(accounts: 2, adding: true))
    }

    /// The same phone reads the same before and after its account is added.
    func testAddingTheAccountChangesNothing() {
        for others in 0...3 {
            XCTAssertEqual(OnboardingHeader.shows(accounts: others, adding: true), OnboardingHeader.shows(accounts: others + 1, adding: false))
        }
    }
}
