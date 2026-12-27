import HappyCore
import XCTest

/// The emoji and stickers panel opens on stickers until a tab is chosen;
/// either choice is kept on this phone, and gone with the rest at sign-out.
final class ComposerPanelTabTests: XCTestCase {
    func testStickersUntilATabIsChosenAndEitherIsKept() {
        let storage = InMemoryKeyValueStore()
        XCTAssertTrue(LocalSettings(storage: storage).composerPanelStickers)
        LocalSettings(storage: storage).composerPanelStickers = false
        XCTAssertFalse(LocalSettings(storage: storage).composerPanelStickers)
        LocalSettings(storage: storage).composerPanelStickers = true
        XCTAssertTrue(LocalSettings(storage: storage).composerPanelStickers)
        LocalSettings(storage: storage).composerPanelStickers = false
        LocalSettings(storage: storage).clear()
        XCTAssertTrue(LocalSettings(storage: storage).composerPanelStickers)
    }
}
