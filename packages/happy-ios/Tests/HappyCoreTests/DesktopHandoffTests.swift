import Foundation
@testable import HappyCore
import XCTest

final class DesktopHandoffTests: XCTestCase {
    private func answer(_ state: String, required: Bool = true, finished: Bool = false) throws -> Onboarding {
        try OnboardingTests.read(#"""
        {"finished":\#(finished),"desktopHandoff":{"state":"\#(state)","required":\#(required),"expiresAt":4102444800000},"gates":[
          {"id":"inference","scope":"member","requirement":"required","status":"\#(required ? "open" : "done")","blocking":\#(required),"canComplete":true,"data":{"connected":["invalid"]}},
          {"id":"plugins","scope":"member","requirement":"optional","status":"open","canComplete":true},
          {"id":"teammates","scope":"member","requirement":"optional","status":"open","canComplete":true}
        ]}
        """#)
    }

    private func opened(_ value: Onboarding) -> OnboardingFlow {
        var flow = OnboardingFlow(onboarding: value.computerStep())
        XCTAssertNil(flow.step(.opened(joined: true)))
        XCTAssertNil(flow.step(.shown(.home)))
        return flow
    }

    func testBlockingInferenceCanBeDeferredEvenWhenAProviderIsListed() throws {
        let idle = try answer("none")
        var flow = opened(idle)
        XCTAssertEqual(flow.pinned, "inference")
        XCTAssertEqual(flow.plan?.sequence, ["inference", "plugins", "teammates", Onboarding.computerGate])
        for gate in ["inference", "plugins", "teammates"] {
            XCTAssertEqual(flow.pinned, gate)
            XCTAssertNil(flow.step(.leave(gate)))
            XCTAssertNil(flow.step(.read(idle.computerStep())))
        }
        XCTAssertEqual(flow.pinned, Onboarding.computerGate)
        XCTAssertFalse(try XCTUnwrap(flow.plan).skippable)
        XCTAssertNil(flow.step(.leave(Onboarding.computerGate)), "no local finish")
        XCTAssertEqual(flow.pinned, Onboarding.computerGate)
        let pending = try answer("pending")
        XCTAssertEqual(pending.desktopHandoff?.expiry, Date(timeIntervalSince1970: 4_102_444_800))
        XCTAssertNil(flow.step(.read(pending.computerStep())))
        XCTAssertEqual(flow.pinned, Onboarding.setupGate)
        XCTAssertNil(flow.step(.read(idle.computerStep())), "expired or revoked")
        XCTAssertEqual(flow.pinned, Onboarding.computerGate, "still required after expiry")
    }

    func testWaitRestoresAndOnlyDesktopCompletionEndsIt() throws {
        for state in ["pending", "waiting"] {
            var flow = opened(try answer(state))
            XCTAssertEqual(flow.pinned, Onboarding.setupGate)
            let ready = try answer("waiting", required: false, finished: true).computerStep()
            XCTAssertNil(ready.desktopHandoff?.expiry, "redemption no longer has the grant deadline")
            XCTAssertNil(flow.step(.read(ready)))
            XCTAssertEqual(flow.pinned, Onboarding.setupGate, "a provider alone cannot release the wait")
            XCTAssertNil(flow.step(.exit))
            XCTAssertNil(flow.step(.read(ready)))
            XCTAssertEqual(flow.screen, .away)
            XCTAssertNil(flow.step(.opened()))
            XCTAssertEqual(flow.pinned, Onboarding.setupGate)
            let done = try answer("complete", required: false)
            XCTAssertNil(flow.step(.read(done.computerStep())))
            XCTAssertNil(flow.step(.read(done.computerStep())))
            XCTAssertEqual(flow.screen, .away)
            XCTAssertNil(flow.pinned)
            XCTAssertEqual(opened(done).screen, .away, "no repeat completion on join")
        }
    }

    func testNoOptionalPairWhenTheLastGateTurnsFinished() throws {
        var flow = opened(try answer("none"))
        XCTAssertNil(flow.step(.leave("inference")))
        let linked = try answer("none", required: false, finished: true)
        XCTAssertEqual(opened(linked).screen, .away, "already finished when opened")
        XCTAssertNil(flow.step(.read(linked.computerStep())))
        XCTAssertEqual(flow.pinned, "plugins")
        let ticket = try XCTUnwrap(flow.step(.leave("plugins"))).ticket
        XCTAssertFalse(flow.plan?.sequence.contains(Onboarding.computerGate) == true)
        XCTAssertNil(flow.step(.completed(ticket, nil)))
        XCTAssertNil(flow.step(.read(linked.computerStep())))
        XCTAssertEqual(flow.screen, .away)
        for state in ["paired", "complete", "desktop"] {
            XCTAssertEqual(opened(try answer(state, required: false)).screen, .away)
        }
    }

    func testSkipAndReadBothCarryTheSessionState() async throws {
        let server = ProvidersServer()
        let client = AgentClient(transport: server, token: "t")
        await server.answer("GET /v0/onboarding", 200, #"{"gates":[],"desktopHandoff":{"state":"none","required":false}}"#)
        await server.answer("POST /v0/onboarding/gates/plugins/skip", 200, #"{"gates":[],"desktopHandoff":{"state":"waiting","required":false}}"#)
        let idle = try await client.onboarding()
        let waiting = try await client.skipOnboardingGate("plugins")
        XCTAssertEqual(idle.desktopHandoff?.state, .some(.none))
        XCTAssertEqual(waiting.desktopHandoff?.state, .waiting)
        XCTAssertThrowsError(try OnboardingTests.read(#"{"gates":[],"desktopHandoff":{"state":"future","required":true}}"#))
        XCTAssertNil(try OnboardingTests.read(#"{"gates":[],"finished":true}"#).desktopHandoff)
    }

    func testRedeemedPairAfterInterruptionCompletesQuietlyOnceOnlyWhenUnblocked() throws {
        for finished in [true, false] {
            let value = try OnboardingTests.read(#"{"finished":\#(finished),"desktopHandoff":{"state":"none","required":false,"pairRedeemed":true},"gates":[{"id":"teammates","scope":"member","requirement":"optional","status":"open","canComplete":true}]}"#)
            var flow = OnboardingFlow(onboarding: value.computerStep())
            XCTAssertNil(flow.step(.opened(joined: true)))
            let ticket = try XCTUnwrap(flow.step(.shown(.home))).ticket
            XCTAssertEqual(flow.screen, .away, "no second QR or landing")
            XCTAssertNil(flow.step(.read(value.computerStep())))
            XCTAssertNil(flow.step(.completed(ticket, "ignored")))
            XCTAssertNil(flow.step(.read(value.computerStep())))
            XCTAssertEqual(flow.screen, .away)
        }
        for blocked in [#""blocking":["profile"]"#, #""gates":[{"id":"profile","scope":"member","requirement":"required","status":"open","blocking":true,"canComplete":true}]"#] {
            let gates = blocked.contains("gates") ? "" : #""gates":[],"#
            let value = try OnboardingTests.read(#"{\#(gates)\#(blocked),"finished":false,"desktopHandoff":{"state":"none","required":false,"pairRedeemed":true}}"#)
            let phone = opened(value)
            XCTAssertEqual(phone.screen, .walking)
            XCTAssertEqual(phone.plan?.blocked, true)
            XCTAssertEqual(phone.pinned, blocked.contains("gates") ? "profile" : Onboarding.setupGate)
            XCTAssertFalse(try XCTUnwrap(phone.onboarding?.desktopHandoff).canExitWait)
        }
        let required = try OnboardingTests.read(#"{"gates":[],"desktopHandoff":{"state":"none","required":true,"pairRedeemed":true}}"#)
        XCTAssertEqual(opened(required).pinned, Onboarding.computerGate)
    }

    func testAnotherSessionCanFinishWhileThePhoneIsWalkingOrSubmitting() throws {
        let idle = try answer("none", required: false)
        let done = try answer("complete", required: false).computerStep()
        for submitting in [true, false] {
            var flow = opened(idle)
            XCTAssertNil(flow.step(.leave("plugins")))
            let ticket = submitting ? try XCTUnwrap(flow.step(.leave("teammates"))).ticket : nil
            XCTAssertNil(flow.step(.read(done)))
            XCTAssertEqual(flow.screen, .away)
            if let ticket { XCTAssertNil(flow.step(.completed(ticket, "stale"))) }
            XCTAssertEqual(flow.screen, .away)
            XCTAssertNil(flow.step(.opened(joined: true)))
        }
    }

    func testMalformedHandoffCannotFallThroughToAnOldPhoneWalk() throws {
        for json in [#"{"gates":[],"desktopHandoff":null}"#, #"{"desktopHandoff":{"state":"waiting","required":false}}"#,
                     #"{"gates":[],"desktopHandoff":{"state":"none","required":false,"pairRedeemed":"true"}}"#,
                     #"{"gates":[],"desktopHandoff":{"state":"none","required":false,"sessionBinding":"not-valid"}}"#,
                     #"{"gates":[null],"desktopHandoff":{"state":"none","required":false,"pairRedeemed":true}}"#,
                     #"{"gates":[],"blocking":"yes","desktopHandoff":{"state":"none","required":false,"pairRedeemed":true}}"#,
                     #"{"gates":[],"desktopHandoff":{"state":"pending"}}"#] {
            XCTAssertThrowsError(try OnboardingTests.read(json))
        }
    }

    func testProviderBecomingInvalidDuringSubmitReopensRequiredWait() throws {
        var flow = opened(try answer("none", required: false))
        XCTAssertNil(flow.step(.leave("plugins")))
        let ticket = try XCTUnwrap(flow.step(.leave("teammates"))).ticket
        let blocked = try OnboardingTests.read(#"{"gates":[],"desktopHandoff":{"state":"none","required":true}}"#)
        XCTAssertNil(flow.step(.read(blocked.computerStep())))
        XCTAssertEqual(flow.screen, .walking)
        XCTAssertEqual(flow.pinned, Onboarding.computerGate)
        XCTAssertNil(flow.step(.completed(ticket, "late")))
        XCTAssertEqual(flow.screen, .walking)
    }

    func testOnlyAnExplicitRequirementCanHoldThePhoneForDesktopSetup() throws {
        for status in ["done", "skipped", "open"] {
            let older = try OnboardingTests.read(#"""
            {"finished":false,"gates":[
              {"id":"inference","scope":"member","requirement":"required","status":"\#(status)","canComplete":true},
              {"id":"computer","scope":"member","requirement":"optional","status":"open","canComplete":true,"data":{"own":false}}
            ]}
            """#)
            XCTAssertEqual(older.computerStep(), older, "respect only the gates in an older server's response")
        }
        for desktop in [true, false] {
            for required in [true, false] {
                let value = try OnboardingTests.read(#"""
                {"finished":false,"desktopHandoff":{"state":"none","required":\#(required),"desktop":\#(desktop)},"gates":[
                  {"id":"teammates","scope":"member","requirement":"optional","status":"open","canComplete":true}
                ]}
                """#)
                var flow = opened(value)
                XCTAssertEqual(flow.pinned, "teammates")
                let completion = flow.step(.leave("teammates"))
                if required {
                    XCTAssertNil(completion)
                    XCTAssertEqual(flow.pinned, Onboarding.computerGate)
                    XCTAssertEqual(flow.plan?.blocked, true)
                } else {
                    XCTAssertNotNil(completion, "no synthetic optional step after the last server gate")
                }
            }
        }
    }

    func testBothWritesSendOnlyTheCurrentBindingAndSupportOlderServers() async throws {
        let server = ProvidersServer()
        let client = AgentClient(transport: server, token: "member")
        let binding = String(repeating: "a", count: 43)
        await server.answer("POST /v0/onboarding/gates/teammates/skip", 200, #"{"gates":[]}"#)
        await server.answer("POST /v0/onboarding/complete", 200, "{}")
        for value in [nil, binding] {
            _ = try await client.skipOnboardingGate("teammates", sessionBinding: value)
            try await client.completeOnboarding(sessionBinding: value)
        }
        let bodies = await server.bodies
        XCTAssertEqual(bodies, [[:], [:], ["sessionBinding": binding], ["sessionBinding": binding]])
    }
}
