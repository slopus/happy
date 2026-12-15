import XCTest
@testable import HappyCore

/// ✕ closes the walk onto the server's home, whether or not a step blocks,
/// and a step that still blocks comes back when the server is opened again.
final class OnboardingFlowTests: XCTestCase {
    private let profile = OnboardingGate(id: "profile", kind: .profile)
    private let inference = OnboardingGate(id: "inference", requirement: .required, kind: .inference(.init()))
    private var blocked: Onboarding { Onboarding(finished: false, gates: [profile, inference]) }

    private func walking(_ onboarding: Onboarding, joined: Bool = false) -> OnboardingFlow {
        var flow = OnboardingFlow(onboarding: onboarding)
        flow.step(.opened(joined: joined))
        flow.step(.shown(.home))
        flow.step(.shown(.walk))
        flow.step(.settled)
        return flow
    }

    func testExitOverABlockingStepStaysOnTheServersHome() {
        var flow = walking(blocked, joined: true)
        flow.step(.leave("profile"))
        XCTAssertEqual(flow.pinned, "inference")
        XCTAssertEqual(flow.plan?.blocked, true)
        XCTAssertNil(flow.step(.exit))
        XCTAssertEqual(flow.screen, .away)
        XCTAssertNil(flow.pinned)
        XCTAssertFalse(flow.covered)
        XCTAssertTrue(flow.closed)
        // Home comes up and the server answers again: still home, nothing completed.
        XCTAssertNil(flow.step(.shown(.home)))
        XCTAssertNil(flow.step(.read(blocked)))
        XCTAssertNil(flow.step(.settled))
        XCTAssertEqual(flow.screen, .away)
        XCTAssertNil(flow.pinned)
    }

    func testReenteringAServerWhoseRequiredStepIsStillOpenShowsThatStep() {
        var flow = walking(blocked)
        flow.step(.leave("profile"))
        flow.step(.exit)
        // Another server, then this one again (or the app back in front).
        flow.step(.shown(.other))
        XCTAssertNil(flow.step(.opened()))
        XCTAssertTrue(flow.covered, "home is covered until the step is over it")
        XCTAssertFalse(flow.closed)
        XCTAssertNil(flow.step(.shown(.home)), "never completed: the step still blocks")
        XCTAssertEqual(flow.screen, .walking)
        XCTAssertEqual(flow.pinned, "inference")
        // The profile, already left behind, isn't asked again.
        XCTAssertEqual(flow.plan?.current?.id, "inference")
    }

    func testReenteringAfterTheBlockerWasResolvedElsewhereStaysHome() {
        var flow = walking(blocked)
        flow.step(.leave("profile"))
        flow.step(.exit)
        let done = OnboardingGate(id: "inference", requirement: .required, status: .done, kind: .inference(.init()))
        flow.step(.read(Onboarding(finished: true, gates: [profile, done])))
        flow.step(.opened())
        flow.step(.shown(.home))
        XCTAssertEqual(flow.screen, .away)
        XCTAssertFalse(flow.covered)
    }

    func testExitWithNothingBlockingPutsOptionalStepsAwayButALaterBlockerReturns() {
        var flow = walking(Onboarding(finished: false, gates: [profile]))
        flow.step(.exit)
        XCTAssertFalse(flow.closed)
        flow.step(.shown(.home))
        flow.step(.opened())
        flow.step(.shown(.home))
        XCTAssertEqual(flow.screen, .away, "optional steps stay put away for this session")
        flow.step(.read(Onboarding(finished: false, gates: [inference])))
        XCTAssertEqual(flow.screen, .walking)
        XCTAssertEqual(flow.pinned, "inference")
    }

    /// Launched into a walk left under way: home is covered before the
    /// gates are read, the step comes up under the cover, and the walk is
    /// kept until it has landed.
    func testALaunchIntoAWalkUnderWayCoversHomeUntilTheStepIsOverIt() {
        var flow = OnboardingFlow()
        XCTAssertNil(flow.walks, "nothing read: the mark stays as it is")
        flow.step(.opened(resumed: true))
        flow.step(.shown(.home))
        XCTAssertTrue(flow.covered)
        XCTAssertEqual(flow.screen, .away)
        flow.step(.read(Onboarding(finished: false, gates: [profile])))
        XCTAssertEqual(flow.screen, .walking)
        XCTAssertTrue(flow.covered)
        XCTAssertEqual(flow.walks, true)
        flow.step(.shown(.walk))
        flow.step(.settled)
        XCTAssertFalse(flow.covered)
        let complete = flow.step(.leave("profile"))
        XCTAssertNotNil(complete)
        XCTAssertEqual(flow.walks, true, "finishing still walks")
        flow.step(.completed(complete!.ticket, "chief"))
        XCTAssertEqual(flow.walks, false)
        flow.step(.landed)
        XCTAssertEqual(flow.walks, false)
    }

    /// The server says nothing is left: the cover goes and so does the mark.
    func testALaunchIntoAWalkFinishedElsewhereGoesHome() {
        var flow = OnboardingFlow()
        flow.step(.opened(resumed: true))
        flow.step(.shown(.home))
        flow.step(.read(Onboarding(finished: true, gates: [])))
        XCTAssertEqual(flow.screen, .away)
        XCTAssertFalse(flow.covered)
        XCTAssertEqual(flow.walks, false)
    }

    /// Read before home opened: what was read decides, not the mark.
    func testTheGatesReadOutweighTheMark() {
        var flow = OnboardingFlow(onboarding: Onboarding(finished: true, gates: []))
        flow.step(.opened(resumed: true))
        XCTAssertFalse(flow.covered)
    }

    /// The walk closed onto home is still under way for the next launch.
    func testAnExitKeepsTheWalkForTheNextLaunch() {
        var flow = walking(blocked)
        flow.step(.exit)
        XCTAssertNil(flow.walks)
    }
}
