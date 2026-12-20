import HappyCore
import XCTest

/// Settings › Appearance › Always use bubbles: off until turned on, kept on
/// this phone for the account, and gone with the rest at sign-out.
final class AlwaysBubblesSettingTests: XCTestCase {
    func testOffUntilTurnedOnAndClearedAtSignOut() {
        let storage = InMemoryKeyValueStore()
        let settings = LocalSettings(storage: storage)
        XCTAssertFalse(settings.alwaysBubbles)
        settings.alwaysBubbles = true
        XCTAssertTrue(LocalSettings(storage: storage).alwaysBubbles)
        settings.clear()
        XCTAssertFalse(settings.alwaysBubbles)
    }
}
