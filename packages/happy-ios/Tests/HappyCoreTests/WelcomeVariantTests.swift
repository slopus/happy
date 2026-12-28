import Foundation
import HappyCore
import XCTest

final class WelcomeVariantTests: XCTestCase {
    @MainActor
    func testEveryDrawPersistsAcrossDefaultsInstancesWithoutDrawingAgain() async throws {
        XCTAssertEqual(WelcomeVariant.allCases.count, 5)
        for variant in WelcomeVariant.allCases {
            let suite = "welcome-test-\(UUID().uuidString)"
            let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
            defer { defaults.removePersistentDomain(forName: suite) }
            XCTAssertEqual(WelcomeVariant.installed(in: defaults) { variant }, variant)
            let next = try XCTUnwrap(UserDefaults(suiteName: suite))
            XCTAssertEqual(WelcomeVariant.installed(in: next) { XCTFail("A saved choice must be reused"); return .classic }, variant)
        }
    }
}
