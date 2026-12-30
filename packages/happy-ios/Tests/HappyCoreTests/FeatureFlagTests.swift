import Foundation
@testable import HappyCore
import XCTest

/// A PostHog flag as the core keeps it (the migration card's here): an answer in memory,
/// which counts only while something may ask PostHog (the analytics
/// module), so in a build without analytics every flag is off.
@MainActor
final class FeatureFlagTests: XCTestCase {
    func testAYesCountsOnlyWhileSomethingAsks() async {
        let flag = FeatureFlag(key: FeatureFlag.migrationNoteKey)
        flag.store(true)
        XCTAssertFalse(flag.isOn(optedOut: false), "nothing asks, as in a build without analytics")
        flag.isAnswering = true
        XCTAssertTrue(flag.isOn(optedOut: false))
        XCTAssertFalse(flag.isOn(optedOut: true))
        flag.store(nil)
        XCTAssertFalse(flag.isOn(optedOut: false))
    }

    /// Happy Desktop's two onboarding flags are off until PostHog says yes.
    func testDesktopOnboardingFlagsAreOffUnanswered() async {
        XCTAssertEqual(FeatureFlag.desktopLocalOneQR.key, "desktop-local-one-qr")
        XCTAssertEqual(FeatureFlag.desktopCloudQRSignIn.key, "desktop-cloud-qr-signin")
        for key in [FeatureFlag.desktopLocalOneQRKey, FeatureFlag.desktopCloudQRSignInKey] {
            let flag = FeatureFlag(key: key)
            XCTAssertFalse(flag.isOn(optedOut: false))
            flag.isAnswering = true
            XCTAssertFalse(flag.isOn(optedOut: false), "asked, no answer yet")
            flag.store(true)
            XCTAssertTrue(flag.isOn(optedOut: false))
        }
    }

    func testAHarnessAnswerNeedsNoAsk() async {
        let flag = FeatureFlag(key: FeatureFlag.migrationNoteKey)
        flag.fixedAnswer = true
        XCTAssertTrue(flag.isOn(optedOut: false))
        XCTAssertFalse(flag.isOn(optedOut: true))
    }

    func testObserversHearAnAnswerAndTheAskGoingAway() async {
        let flag = FeatureFlag(key: FeatureFlag.migrationNoteKey)
        var heard = 0
        let observation = flag.observe { heard += 1 }
        flag.isAnswering = true
        flag.store(true)
        flag.isAnswering = false
        XCTAssertEqual(heard, 3)
        _ = observation
    }

    /// The answer kept per account by earlier builds is deleted.
    func testTheOldStoredAnswerIsDeleted() async {
        let storage = InMemoryKeyValueStore()
        storage.set("true", forKey: "posthog.direct-connection-migration-note")
        _ = LocalSettings(storage: storage)
        XCTAssertNil(storage.string(forKey: "posthog.direct-connection-migration-note"))
    }
}
