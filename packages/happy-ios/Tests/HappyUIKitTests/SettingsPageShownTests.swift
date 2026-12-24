#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import UIKit
import XCTest

/// What a settings page says it shows is what its next frame draws, even
/// read before that frame: headers and footers are placed in layout, and a
/// test reading them right after a `reload` (the invites sheet, once its
/// invites came) used to find the page as it was before.
@MainActor
final class SettingsPageShownTests: XCTestCase {
    func testHeadersAndFootersReadAfterAReloadAreTheNewRows() {
        var loaded = false
        let page = SettingsPageViewController(title: "Invites") {
            var form = SettingsRow(id: "form", title: "Address", accessory: .none)
            form.header = "Invite by email"
            guard loaded else { return [[SettingsRow(id: "loading", title: "Loading", accessory: .none)]] }
            var pending = SettingsRow(id: "pending", title: "ana@acme.com", accessory: .none)
            pending.header = "Pending"
            pending.footer = "One waiting."
            return [[form], [pending]]
        }
        page.loadViewIfNeeded()
        page.view.frame = CGRect(x: 0, y: 0, width: 402, height: 874)
        page.view.layoutIfNeeded()
        XCTAssertEqual(page.shownHeaders, [])

        loaded = true
        page.reload()
        XCTAssertEqual(page.shownRowIDs, [["form"], ["pending"]])
        XCTAssertEqual(page.shownHeaders, ["INVITE BY EMAIL", "PENDING"])
        XCTAssertEqual(page.shownFooters, ["One waiting."])
    }
}
#endif
