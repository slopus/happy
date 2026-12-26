#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import XCTest

@MainActor
final class PolicyVaultSearchTests: XCTestCase {
    func testHomeSearchKeepsAnExistingSurfaceLock() {
        var row = Row(id: "surface:v", nodeId: "surface:v", kind: .space, label: "Instructions", mark: .glyph(Rows.lockGlyph), targetKind: "surface")
        row.surfaceType = "vault"
        XCTAssertEqual(HomeViewController.glyph(row), Rows.lockGlyph)
        row.mark = .none
        XCTAssertEqual(HomeViewController.glyph(row), "vault", "unknown metadata keeps the ordinary fallback")
    }

    func testCloudSearchOmitsComputerSettings() {
        let computerOnly = ["hide-projects", "system-monitor"]
        XCTAssertEqual(SettingsIndex.computer(isCloud: false).map(\.id).filter(computerOnly.contains), computerOnly)
        XCTAssertFalse(SettingsIndex.computer(isCloud: true).contains { computerOnly.contains($0.id) })
        let cloud = SettingsIndex.computer(isCloud: true, computeAvailable: true).map(\.id)
        XCTAssertEqual(cloud.filter { ["computes", "secrets", "policies", "usage"].contains($0) }, ["computes", "secrets", "policies", "usage"])
        XCTAssertEqual(cloud.filter { ["members", "teams", "privacy-settings"].contains($0) }, ["members", "teams", "privacy-settings"], "the Server group sits above Privacy")
        XCTAssertEqual(cloud.filter { !["computes", "secrets", "policies", "members", "teams", "notifications"].contains($0) }, SettingsIndex.computer.filter { !computerOnly.contains($0.id) }.map(\.id))
    }
}
#endif
