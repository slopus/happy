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
}
