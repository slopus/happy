import HappyCore
import XCTest

/// Settings › Appearance › Always use bubbles: on until turned off, kept on
/// this phone for the account, and gone with the rest at sign-out.
final class AlwaysBubblesSettingTests: XCTestCase {
    func testOnUntilTurnedOffAndClearedAtSignOut() {
        let storage = InMemoryKeyValueStore()
        let settings = LocalSettings(storage: storage)
        XCTAssertTrue(settings.alwaysBubbles)
        settings.alwaysBubbles = false
        XCTAssertFalse(LocalSettings(storage: storage).alwaysBubbles)
        settings.clear()
        XCTAssertTrue(settings.alwaysBubbles)
    }
}
