import Foundation
@testable import HappyCore
import XCTest

/// A PostHog flag as the core keeps it (the migration card's here): an answer in memory,
/// which counts only while something may ask PostHog (the analytics
/// module), so in a build without analytics every flag is off.
@MainActor
final class FeatureFlagTests: XCTestCase {
    func testAYesCountsOnlyWhileSomethingAsks() {
        let flag = FeatureFlag(key: FeatureFlag.migrationNoteKey)
        flag.store(.on)
        XCTAssertFalse(flag.isOn(optedOut: false), "nothing asks, as in a build without analytics")
        flag.isAnswering = true
        XCTAssertTrue(flag.isOn(optedOut: false))
        XCTAssertFalse(flag.isOn(optedOut: true))
        flag.store(nil)
        XCTAssertFalse(flag.isOn(optedOut: false))
    }

    func testAHarnessAnswerNeedsNoAsk() {
        let flag = FeatureFlag(key: FeatureFlag.migrationNoteKey)
        flag.fixedAnswer = .on
        XCTAssertTrue(flag.isOn(optedOut: false))
        XCTAssertFalse(flag.isOn(optedOut: true))
    }

    func testObserversHearAnAnswerAndTheAskGoingAway() {
        let flag = FeatureFlag(key: FeatureFlag.migrationNoteKey)
        var heard = 0
        let observation = flag.observe { heard += 1 }
        flag.isAnswering = true
        flag.store(.on)
        flag.isAnswering = false
        XCTAssertEqual(heard, 3)
        _ = observation
    }

    /// A multivariate flag's variant counts as its yes does: none while it
    /// is off, unknown or opted out, which a person sees as control.
    func testAVariantCountsAsAYesDoes() {
        let flag = FeatureFlag(key: FeatureFlag.cloudDesktopFirstKey)
        flag.store(.variant("test"))
        XCTAssertNil(flag.variant(optedOut: false), "nothing asks, as in a build without analytics")
        flag.isAnswering = true
        XCTAssertEqual(flag.variant(optedOut: false), "test")
        XCTAssertTrue(flag.isOn(optedOut: false))
        XCTAssertNil(flag.variant(optedOut: true))
        flag.store(.off)
        XCTAssertNil(flag.variant(optedOut: false))
        flag.store(nil)
        XCTAssertNil(flag.variant(optedOut: false))
        flag.fixedAnswer = .variant("control")
        XCTAssertEqual(flag.variant(optedOut: false), "control")
        XCTAssertNil(FeatureFlag(key: FeatureFlag.migrationNoteKey).variant(optedOut: false))
    }

    /// The answer kept per account by earlier builds is deleted.
    func testTheOldStoredAnswerIsDeleted() {
        let storage = InMemoryKeyValueStore()
        storage.set("true", forKey: "posthog.direct-connection-migration-note")
        _ = LocalSettings(storage: storage)
        XCTAssertNil(storage.string(forKey: "posthog.direct-connection-migration-note"))
    }
}
