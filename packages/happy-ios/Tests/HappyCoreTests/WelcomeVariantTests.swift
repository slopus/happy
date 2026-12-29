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
        XCTAssertEqual(WelcomeVariant.allCases.count, 4)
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
            let intro = FlagAnswer(isOn: true, variant: "account-first-then-computer")
            for answer: FlagAnswer in [false, true, FlagAnswer(isOn: true, variant: "auth_required")] {
                XCTAssertEqual(answered(intro, in: defaults).kept, .accountFirstThenComputer)
                XCTAssertNil(answered(answer, in: defaults).kept)
            }
            XCTAssertEqual(answered(intro, in: defaults).kept, .accountFirstThenComputer)
            XCTAssertEqual(answered(nil, in: defaults).kept, .accountFirstThenComputer)
        }
    }

    func testAnOptOutKeepsNothing() async throws {
        try withDefaults { defaults in
            let flag = FeatureFlag(key: FeatureFlag.mobileWelcomeKey)
            let welcome = WelcomeAssignment(flag: flag, defaults: defaults)
            flag.isAnswering = true
            flag.store(FlagAnswer(isOn: true, variant: "computer-first"))
            XCTAssertEqual(welcome.kept, .computerFirst)
            flag.isAnswering = false
            XCTAssertNil(welcome.kept)
        }
    }
}
