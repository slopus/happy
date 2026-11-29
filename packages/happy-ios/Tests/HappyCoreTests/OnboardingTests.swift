import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A Happy Cloud server's onboarding gates, read as the server sends them,
/// and desktop's flow over the ones a phone shows.
final class OnboardingTests: XCTestCase {
    static let sample = #"""
    {"completed":false,"blocking":["adminBot"],"gates":[
      {"id":"profile","scope":"member","requirement":"required","status":"done","blocking":false,"canComplete":true,"data":{}},
      {"id":"avatar","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}},
      {"id":"adminBot","scope":"server","requirement":"required","status":"open","blocking":true,"canComplete":true,
       "data":{"botId":"b1","agentId":"a1","name":"Chief of Staff","version":"v7","avatar":{"digest":"d1","mime":"image/webp","thumbhash":"t"},
               "title":"Name your admin bot","description":"This is your server's admin bot."}},
      {"id":"inference","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{"connected":[],"freeModel":true}},
      {"id":"plugins","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,
       "data":{"required":["github"],"plugins":[{"id":"github","name":"GitHub","required":true,"active":false}]}},
      {"id":"teammates","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{"invited":false,"members":1}},
      {"id":"mobileApp","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,
       "data":{"registered":false,"appStoreUrl":"https://apps.apple.com/app/id1","playStoreUrl":"https://play.google.com/store/apps/details?id=x"}},
      {"id":"paymentMethod","scope":"server","requirement":"required","status":"unavailable","blocking":true,"canComplete":false,"data":{}}
    ],"steps":{}}
    """#

    static func read(_ json: String) throws -> Onboarding { try JSONDecoder().decode(Onboarding.self, from: Data(json.utf8)) }

    static func gate(_ id: String, _ requirement: OnboardingGate.Requirement = .optional, _ status: OnboardingGate.Status = .open,
                     canComplete: Bool = true, kind: OnboardingGate.Kind? = nil) -> OnboardingGate {
        OnboardingGate(id: id, requirement: requirement, status: status, canComplete: canComplete, kind: kind ?? (id == "profile" ? .profile : .unknown))
    }

    func testEveryGateReadsWithItsData() throws {
        let onboarding = try Self.read(Self.sample)
        XCTAssertFalse(onboarding.finished)
        XCTAssertEqual(onboarding.blocking, ["adminBot"])
        XCTAssertEqual(onboarding.gates.map(\.id), ["profile", "inference", "plugins", "teammates", "mobileApp", "paymentMethod"],
                       "the photo and the Chief of Staff's name are retired gates: never a step")
        let profile = try XCTUnwrap(onboarding.gate("profile"))
        XCTAssertEqual(profile, OnboardingGate(id: "profile", scope: .member, requirement: .required, status: .done, blocking: false, kind: .profile))
        XCTAssertEqual(onboarding.gate("inference")?.kind, .inference(.init(connected: [], freeModel: true)))
        XCTAssertEqual(onboarding.gate("plugins")?.kind, .plugins(.init(required: ["github"], plugins: [.init(id: "github", name: "GitHub", required: true, active: false)])))
        XCTAssertEqual(onboarding.gate("teammates")?.kind, .teammates(.init(invited: false, members: 1)))
        guard case .mobileApp(let app) = onboarding.gate("mobileApp")?.kind else { return XCTFail("mobileApp") }
        XCTAssertFalse(app.registered)
        XCTAssertEqual(app.appStoreUrl, "https://apps.apple.com/app/id1")
        let payment = try XCTUnwrap(onboarding.gate("paymentMethod"))
        XCTAssertEqual(payment.kind, .paymentMethod)
        XCTAssertEqual(payment.status, .unavailable)
        XCTAssertTrue(payment.blocking)
        XCTAssertFalse(payment.canComplete)
        let computer = try Self.read(#"{"finished":false,"gates":[{"id":"computer","scope":"member","requirement":"required","status":"open","blocking":true,"canComplete":true,"data":{"own":false}}]}"#)
        XCTAssertEqual(computer.gate("computer")?.kind, .computer, "known, so it is passed over rather than asking for an update")
    }

    /// `GET /v0/onboarding` as production happy-cluster (f592164a) sent it
    /// for a new team's owner: every gate it sends reads as its own kind,
    /// none as one this app can't show (an optional one would be passed
    /// over without a word). The photo and the admin bot are retired.
    func testProductionsGatesAllRead() throws {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "onboarding-production", withExtension: "json", subdirectory: "Fixtures"))
        let onboarding = try JSONDecoder().decode(Onboarding.self, from: Data(contentsOf: url))
        XCTAssertEqual(onboarding.gates.map(\.id), ["profile", "inference", "plugins", "teammates", "mobileApp"])
        XCTAssertEqual(onboarding.gates.filter { $0.kind == .unknown }.map(\.id), [])
        XCTAssertEqual(onboarding.gate("inference")?.kind, .inference(.init(connected: [], freeModel: true)))
        XCTAssertEqual(onboarding.gate("plugins")?.kind, .plugins(.init(required: [], plugins: [.init(id: "github", name: "GitHub", required: false, active: false)])))
        XCTAssertEqual(onboarding.gate("teammates")?.kind, .teammates(.init(invited: false, members: 1)))
        guard case .mobileApp(let app) = onboarding.gate("mobileApp")?.kind else { return XCTFail("mobileApp") }
        XCTAssertTrue(app.registered)
        XCTAssertEqual(onboarding.owners.map(\.name), ["QA ios"])
    }

    /// A gate this app can't read is kept, as one it can't show, so a
    /// blocking one still holds the person.
    func testAGateThisAppCannotReadIsKeptAsUnknown() throws {
        let onboarding = try Self.read(#"""
        {"completed":false,"blocking":["billing2"],"gates":[
          {"id":"billing2","scope":"server","requirement":"required","status":"open","blocking":true,"canComplete":true,"data":{}},
          {"id":"teammates","scope":"member","requirement":"optional","status":"pending","blocking":false,"canComplete":true,"data":{}},
          {"id":"avatar","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}},
          {"id":"mobileApp","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}},
          {"scope":"member"},
          {"id":"profile","scope":"member","requirement":"required","status":"open","blocking":true,"canComplete":true}
        ]}
        """#)
        XCTAssertEqual(onboarding.gates.map(\.id), ["billing2", "teammates", "mobileApp", "profile"], "a gate without an ID, or retired, is dropped")
        XCTAssertEqual(onboarding.gates.map(\.kind), [.unknown, .unknown, .unknown, .profile])
        XCTAssertTrue(onboarding.gates[0].blocking)
        XCTAssertTrue(try Self.read(#"{"completed":true}"#).gates.isEmpty)
    }

    /// Pending: it blocks, or it is an optional step the person can still
    /// take (happy-cluster `Status::pending`).
    func testWhatIsStillPending() {
        let pending: [(OnboardingGate.Requirement, OnboardingGate.Status, Bool)] = [
            (.required, .open, false), (.required, .open, true), (.required, .unavailable, false), (.required, .unavailable, true),
            (.optional, .open, true),
        ]
        for requirement in [OnboardingGate.Requirement.optional, .required] {
            for status in [OnboardingGate.Status.done, .open, .skipped, .unavailable] {
                for can in [false, true] {
                    let gate = OnboardingGate(id: "g", requirement: requirement, status: status, canComplete: can, kind: .teammates(.init()))
                    XCTAssertEqual(gate.isPending, pending.contains { $0 == (requirement, status, can) }, "\(requirement) \(status) \(can)")
                }
            }
        }
    }

    /// Desktop's walk: the profile leads it, prefilled though done; then
    /// each gate still open in the server's order; a phone passes adding a
    /// computer and payment over, never showing or waiting on them.
    func testTheFlowWalksTheGatesInOrderPassingWhatIsDoneOnAComputer() throws {
        let onboarding = Onboarding(finished: false, gates: [
            Self.gate("profile", .required, .done),
            Self.gate("inference", kind: .inference(.init())),
            Self.gate("computer", .required, kind: .computer),
            Self.gate("plugins", kind: .plugins(.init())),
            Self.gate("teammates", kind: .teammates(.init())),
            Self.gate("mobileApp", kind: .mobileApp(.init(registered: false))),
            Self.gate("paymentMethod", .required, kind: .paymentMethod),
            Self.gate("payment", kind: .payment),
        ])
        var passed: Set<String> = []
        var plan = OnboardingPlan(onboarding, passed: passed)
        XCTAssertEqual(plan.sequence, ["profile", "inference", "plugins", "teammates", "mobileApp"])
        XCTAssertFalse(plan.blocked, "a required computer or payment never holds a phone")
        for (step, previous) in [("profile", nil), ("inference", "profile"), ("plugins", "inference"), ("teammates", "plugins"), ("mobileApp", "teammates")] {
            plan = OnboardingPlan(onboarding, passed: passed)
            XCTAssertEqual(plan.current?.id, step)
            XCTAssertEqual(plan.previous, previous)
            XCTAssertEqual(plan.stance, .act)
            passed.insert(step)
        }
        XCTAssertNil(OnboardingPlan(onboarding, passed: passed).current, "nothing left: the finish")
        XCTAssertEqual(OnboardingPlan(onboarding).progress, 1.0 / 5.0, accuracy: 0.0001)
    }

    /// The gate on screen stays after it turns done, until the person
    /// leaves it; Back pins the one before, which shows whether or not it
    /// is done.
    func testTheGateOnScreenStaysUntilLeftAndBackReturnsToTheOneBefore() {
        let done = Onboarding(finished: false, gates: [
            Self.gate("profile", .required, .done),
            Self.gate("inference", .optional, .done, kind: .inference(.init())),
            Self.gate("teammates", kind: .teammates(.init())),
        ])
        let pinned = OnboardingPlan(done, passed: ["profile"], pinned: "inference")
        XCTAssertEqual(pinned.current?.id, "inference")
        XCTAssertTrue(pinned.currentDone, "Continue leaves it")
        XCTAssertFalse(pinned.skippable)
        XCTAssertEqual(pinned.previous, "profile")
        XCTAssertEqual(OnboardingPlan(done, passed: ["profile"]).current?.id, "teammates", "unpinned, a done gate is passed")
        XCTAssertEqual(OnboardingPlan(done, passed: ["profile", "teammates"], pinned: "profile").current?.id, "profile")
        XCTAssertTrue(OnboardingPlan(done, passed: ["profile"]).skippable)
    }

    /// A server that says nothing is left shows nothing new, the profile
    /// included; a gate that blocks shows though it was passed.
    func testTheServersWordDecidesWhatIsLeft() {
        let profile = Self.gate("profile", .required, .done)
        XCTAssertNil(OnboardingPlan(Onboarding(finished: true, gates: [profile])).current)
        XCTAssertEqual(OnboardingPlan(Onboarding(finished: true, gates: [profile]), pinned: "profile").current?.id, "profile",
                       "the gate on screen stays")
        let blocking = Self.gate("profile", .required, .open)
        XCTAssertEqual(OnboardingPlan(Onboarding(finished: false, gates: [blocking]), passed: ["profile"]).current?.id, "profile")
        XCTAssertTrue(OnboardingPlan(Onboarding(finished: false, gates: [blocking])).blocked)
    }

    func testOptionalGatesThePersonCannotActOnAreNeverSteps() {
        let onboarding = Onboarding(finished: false, gates: [
            Self.gate("profile", .required, .done),
            Self.gate("teammates", canComplete: false, kind: .teammates(.init())),
            Self.gate("inference", .optional, .unavailable, kind: .inference(.init())),
            Self.gate("survey", kind: .unknown),
            Self.gate("mobileApp", kind: .mobileApp(.init(registered: false))),
        ])
        let plan = OnboardingPlan(onboarding)
        XCTAssertEqual(plan.sequence, ["profile", "mobileApp"], "the team's step a member can't take isn't a step")
        XCTAssertEqual(OnboardingPlan(onboarding, passed: ["profile"]).current?.id, "mobileApp")
    }

    /// What holds the person, said as desktop says it: a gate this app
    /// can't show asks for an update; one someone else must see to waits on
    /// an admin; one the server can't tell yet is almost ready.
    func testWhatAGateThatHoldsThePersonSays() {
        let unknown = OnboardingGate(id: "billing2", requirement: .required, canComplete: true, kind: .unknown)
        let theirs = OnboardingGate(id: "plugins", scope: .server, requirement: .required, canComplete: false, kind: .plugins(.init()))
        let unavailable = OnboardingGate(id: "mobileApp", requirement: .required, status: .unavailable, canComplete: true, kind: .mobileApp(.init(registered: false)))
        let profile = Self.gate("profile", .required, .done)
        XCTAssertEqual(OnboardingPlan(Onboarding(finished: false, gates: [profile, unknown]), passed: ["profile"]).stance, .update)
        XCTAssertEqual(OnboardingPlan(Onboarding(finished: false, gates: [profile, theirs]), passed: ["profile"]).stance, .waitForAdmin)
        XCTAssertEqual(OnboardingPlan(Onboarding(finished: false, gates: [profile, unavailable]), passed: ["profile"]).stance, .unavailable)
        var owned = Onboarding(finished: false, gates: [theirs])
        owned.owners = [.init(userId: "u1", name: " Olga "), .init(userId: "u2", name: nil)]
        XCTAssertEqual(OnboardingPlan(owned).owners, ["Olga"])
    }

    func testSkippingAndFinishingUseTheirRoutes() async throws {
        let server = ProvidersServer()
        await server.answer("POST /v0/onboarding/gates/teammates/skip", 200, #"{"completed":true,"blocking":[],"gates":[]}"#)
        await server.answer("POST /v0/onboarding/complete", 409, #"{"code":"onboarding_incomplete","error":"x","blocking":["adminBot"]}"#)
        let client = AgentClient(transport: server, token: "t")
        let skipped = try await client.skipOnboardingGate("teammates")
        XCTAssertTrue(skipped.finished)
        do {
            try await client.completeOnboarding()
            XCTFail("a blocking gate refuses the finish")
        } catch let refusal as OnboardingIncomplete {
            XCTAssertEqual(refusal.blocking, ["adminBot"])
        }
        await server.answer("POST /v0/onboarding/complete", 200, #"{"completed":true}"#)
        try await client.completeOnboarding()
    }

    /// Legacy: a server from before gates (happy-cluster's route as deployed)
    /// still asks a nameless member their name, as one required profile
    /// gate, and nothing else. Delete with `Onboarding.Legacy`.
    func testAServerWithoutGatesStillAsksANamelessMemberTheirName() throws {
        let nameless = try Self.read(#"""
        {"completed":false,"steps":{"providers":{"done":false,"signedIn":false,"teamCredentials":0},"profile":{"done":true},"project":{"done":false},
                                    "chiefOfStaff":{"done":false,"name":"Chief of Staff","botId":"cos"}},
         "server":{"completed":false,"steps":{"chiefOfStaff":{"done":false}}},
         "member":{"completed":false,"steps":{"profile":{"done":false},"providers":{"done":false}}}}
        """#)
        XCTAssertTrue(nameless.legacy)
        XCTAssertFalse(nameless.finished)
        XCTAssertEqual(nameless.gates.map(\.id), ["profile"], "the member's step over the installation's; the Chief of Staff isn't asked")
        XCTAssertEqual(nameless.gate("profile")?.isPending, true)
        XCTAssertEqual(OnboardingPlan(nameless).current?.id, "profile")

        let named = try Self.read(#"{"completed":false,"steps":{"profile":{"done":true}},"member":{"completed":true,"steps":{"profile":{"done":true}}}}"#)
        XCTAssertTrue(named.legacy)
        XCTAssertTrue(named.finished, "the Chief of Staff's naming never held anyone on a server without gates")
        XCTAssertNil(OnboardingPlan(named).current)
        XCTAssertEqual(try Self.read(#"{"completed":false,"steps":{"profile":{"done":false}}}"#).gates.map(\.id), ["profile"])
        XCTAssertTrue(try Self.read(#"{"completed":false,"steps":{}}"#).finished, "nothing said, nothing asked")
        XCTAssertFalse(try Self.read(Self.sample).legacy)
    }

    func testThePluginsStepListsWhatIsNeededFirstThenEverythingOffered() async throws {
        let gate = OnboardingGate.Plugins(required: ["linear"], plugins: [.init(id: "linear", name: "Linear", required: true, active: true)])
        XCTAssertEqual(gate.rows(nil).map(\.id), ["linear"], "before the catalog is read, the gate's own plugins")
        XCTAssertEqual(gate.rows(nil).map(\.active), [true])

        let server = ProvidersServer()
        await server.answer("GET /v0/plugins", 200, PluginsTests.catalog)
        await server.answer("GET /v0/plugins/installations", 200, PluginsTests.installations)
        let rows = gate.rows(try await AgentClient(transport: server, token: "t").pluginCatalog())
        XCTAssertEqual(rows.map(\.id), ["linear", "github"], "required first, then the rest as offered, each once")
        XCTAssertEqual(rows.map(\.required), [true, false])
        XCTAssertEqual(rows.map(\.active), [false, true], "the installations, read after the gate, say what is active")

        await server.answer("GET /v0/plugins/installations", 403, #"{"error":"forbidden","code":"forbidden"}"#)
        let unread = gate.rows(try await AgentClient(transport: server, token: "t").pluginCatalog())
        XCTAssertEqual(unread.map(\.active), [true, false], "without installations, the gate's word stands")
    }

    func testOnboardingIsReadAgainOnTheEventsThatMoveItsGates() {
        XCTAssertEqual(Set(Onboarding.refreshEvents), [
            "onboarding.updated", "profile.updated", "bot.updated", "config.updated", "plugins.changed",
            "invite.created", "member.updated", "member.removed",
        ])
    }

}
