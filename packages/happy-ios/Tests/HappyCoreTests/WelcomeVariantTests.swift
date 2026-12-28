import Foundation
@testable import HappyCore
import XCTest

/// The welcome PostHog's `mobile-welcome` gives an install: kept across
/// launches, and nothing kept without an answer that names one.
@MainActor
final class WelcomeVariantTests: XCTestCase {
    private func withDefaults(_ body: (UserDefaults) throws -> Void) throws {
        let suite = "welcome-test-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        try body(defaults)
    }

    private func answered(_ answer: FlagAnswer?, in defaults: UserDefaults) -> WelcomeAssignment {
        let flag = FeatureFlag(key: FeatureFlag.mobileWelcomeKey)
        let welcome = WelcomeAssignment(flag: flag, defaults: defaults)
        flag.isAnswering = true
        flag.store(answer)
        return welcome
    }

    func testEveryVariantIsKeptForTheNextLaunch() async throws {
        XCTAssertEqual(WelcomeVariant.allCases.count, 5)
        for variant in WelcomeVariant.allCases {
            try withDefaults { defaults in
                XCTAssertNil(WelcomeAssignment(defaults: defaults).kept)
                XCTAssertEqual(answered(FlagAnswer(isOn: true, variant: variant.rawValue), in: defaults).kept, variant)
                XCTAssertEqual(WelcomeAssignment(flag: FeatureFlag(key: "unasked"), defaults: defaults).kept, variant)
            }
        }
    }

    func testOffOrUnknownKeepsNothingAndNoAnswerKeepsTheLast() async throws {
        try withDefaults { defaults in
            let menu = FlagAnswer(isOn: true, variant: "auth_menu")
            for answer: FlagAnswer in [false, true, FlagAnswer(isOn: true, variant: "a_later_builds")] {
                XCTAssertEqual(answered(menu, in: defaults).kept, .authMenu)
                XCTAssertNil(answered(answer, in: defaults).kept)
            }
            XCTAssertEqual(answered(menu, in: defaults).kept, .authMenu)
            XCTAssertEqual(answered(nil, in: defaults).kept, .authMenu)
        }
    }

    func testAnOptOutKeepsNothing() async throws {
        try withDefaults { defaults in
            let flag = FeatureFlag(key: FeatureFlag.mobileWelcomeKey)
            let welcome = WelcomeAssignment(flag: flag, defaults: defaults)
            flag.isAnswering = true
            flag.store(FlagAnswer(isOn: true, variant: "qr_first"))
            XCTAssertEqual(welcome.kept, .qrFirst)
            flag.isAnswering = false
            XCTAssertNil(welcome.kept)
        }
    }
}
