import XCTest
@testable import HappyCore

@MainActor
final class WelcomeVariantTests: XCTestCase {
    private var defaults: UserDefaults!
    private var suite = ""

    override func setUp() async throws {
        suite = "welcome-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() async throws { defaults.removePersistentDomain(forName: suite) }

    private func flag(_ answer: FlagAnswer? = nil) -> FeatureFlag {
        let flag = FeatureFlag(key: FeatureFlag.mobileOnboardingKey)
        flag.isAnswering = true
        flag.store(answer)
        return flag
    }

    private func assignment(_ flag: FeatureFlag, new: Bool = true) -> WelcomeAssignment {
        WelcomeAssignment(flag: flag, defaults: defaults, isNewInstall: new)
    }

    /// The answer a new install's first launch had is kept, whatever the
    /// flag says later.
    func testAnAssignedVariantStays() async {
        for variant in WelcomeVariant.allCases {
            defaults.removePersistentDomain(forName: suite)
            let flag = flag(FlagAnswer(isOn: true, variant: variant.rawValue)), first = assignment(flag)
            XCTAssertTrue(first.isOpen)
            XCTAssertNil(first.kept)
            first.settle()
            XCTAssertEqual(first.kept, variant)
            XCTAssertFalse(first.isOpen)
            let other = WelcomeVariant.allCases.first { $0 != variant }
            flag.store(FlagAnswer(isOn: true, variant: other?.rawValue))
            first.settle()
            let next = assignment(flag, new: false)
            next.settle()
            XCTAssertEqual(next.kept, variant)
            flag.isAnswering = false
            XCTAssertEqual(next.kept, variant)
        }
    }

    /// No answer in time, the flag off, an opt-out, or a variant this build
    /// doesn't know: outside the experiment for good, a late answer included.
    func testOutsideTheExperimentStaysOutside() async {
        let optedOut = flag(FlagAnswer(isOn: true, variant: "login-first"))
        optedOut.isAnswering = false
        for flag in [flag(), flag(false), flag(FlagAnswer(isOn: true, variant: "toggle")), optedOut] {
            defaults.removePersistentDomain(forName: suite)
            let first = assignment(flag)
            first.settle()
            XCTAssertNil(first.kept)
            XCTAssertFalse(first.isOpen)
            flag.isAnswering = true
            flag.store(FlagAnswer(isOn: true, variant: "login-first"))
            first.settle()
            assignment(flag, new: false).settle()
            XCTAssertNil(first.kept)
        }
    }

    /// Only a new install is asked for, and one that starts signed in never sees a first screen.
    func testOnlyANewInstallIsAssigned() async {
        let flag = flag(FlagAnswer(isOn: true, variant: "login-first"))
        let old = assignment(flag, new: false)
        XCTAssertFalse(old.isOpen)
        old.settle()
        XCTAssertNil(old.kept)
        let signedIn = assignment(flag)
        signedIn.settle(asked: false)
        signedIn.settle()
        XCTAssertNil(signedIn.kept)
    }

    /// The test builds' switch, there and back.
    func testChoosing() async {
        let assignment = assignment(flag(), new: false)
        for variant in WelcomeVariant.allCases {
            assignment.choose(variant)
            XCTAssertEqual(assignment.kept, variant)
        }
    }
}

final class OnboardingPlaceTests: XCTestCase {
    func testWhereSomeoneBelongs() {
        XCTAssertEqual(OnboardingPlace(servers: []), .first)
        for lists in [[0], [0, 0]] { XCTAssertEqual(OnboardingPlace(servers: lists), .computer, "\(lists)") }
        for lists in [[1], [0, 2], [nil], [nil, 0], [nil, 1]] as [[Int?]] { XCTAssertEqual(OnboardingPlace(servers: lists), .servers, "\(lists)") }
    }
}
