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
        XCTAssertEqual(computer.gate("computer")?.kind, .computer(.init(own: false)), "known, so it is passed over rather than asking for an update")
    }

    /// The notification permission already decided on this phone: Turn on
    /// notifications is passed over, never shown, unless the gate holds the
    /// person; undecided, it stays where the server put it.
    func testADecidedNotificationPermissionPassesTheMobileAppGateOver() throws {
        func read(_ requirement: String, blocking: Bool) throws -> Onboarding {
            try Self.read(#"""
            {"finished":false,"blocking":\#(blocking ? #"["mobileApp"]"# : "[]"),"gates":[
              {"id":"mobileApp","scope":"member","requirement":"\#(requirement)","status":"open","blocking":\#(blocking),"canComplete":true,"data":{"registered":false}},
              {"id":"teammates","scope":"member","requirement":"optional","status":"open","canComplete":true}
            ]}
            """#)
        }
        let optional = try read("optional", blocking: false)
        XCTAssertEqual(optional.notificationsDecided(false).gates.map(\.id), ["mobileApp", "teammates"])
        XCTAssertEqual(optional.notificationsDecided(true).gates.map(\.id), ["teammates"])
        XCTAssertEqual(OnboardingPlan(optional.notificationsDecided(true)).current?.id, "teammates")
        let required = try read("required", blocking: true)
        XCTAssertEqual(required.notificationsDecided(true).gates.map(\.id), ["mobileApp", "teammates"], "a gate that holds the person shows")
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

    /// Adding a card and buying credit are steps on the phone (Steve,
    /// 2026-12-15 and 2026-12-16), for whoever may complete them (owners,
    /// `payments.manage`); only adding a computer is passed over.
    func testAddingACardAndBuyingCreditAreSteps() throws {
        let onboarding = try Self.read(#"""
        {"finished":false,"blocking":[],"gates":[
          {"id":"profile","scope":"member","requirement":"required","status":"done","blocking":false,"canComplete":true,"data":{}},
          {"id":"paymentMethod","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}},
          {"id":"payment","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,
           "data":{"amounts":[500,1000,2000],"currency":"usd","requiredForInference":false,"hasCredit":false,"hasPaymentMethod":false}},
          {"id":"computer","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{"own":false}}
        ]}
        """#)
        let plan = OnboardingPlan(onboarding)
        XCTAssertEqual(plan.gates.map(\.id), ["profile", "paymentMethod", "payment"])
        XCTAssertEqual(plan.sequence, ["profile", "paymentMethod", "payment"])
        XCTAssertEqual(plan.current?.id, "paymentMethod")
        XCTAssertEqual(plan.stance, .act)
        XCTAssertTrue(plan.skippable)
        XCTAssertFalse(plan.blocked)
        XCTAssertFalse(OnboardingPlan.passesOver(try XCTUnwrap(onboarding.gate("paymentMethod"))))
        XCTAssertFalse(OnboardingPlan.passesOver(try XCTUnwrap(onboarding.gate("payment"))))
        XCTAssertTrue(OnboardingPlan.passesOver(try XCTUnwrap(onboarding.gate("computer"))))
        XCTAssertEqual(onboarding.gate("payment")?.kind, .payment(.init(amounts: [500, 1000, 2000], currency: "usd")))

        // Past the card, the top-up is next.
        let next = OnboardingPlan(onboarding, passed: ["paymentMethod"])
        XCTAssertEqual(next.current?.id, "payment")
        XCTAssertTrue(next.skippable)

        // A member who can't add one is never stopped on either.
        var member = onboarding
        member.gates[1].canComplete = false
        member.gates[2].canComplete = false
        XCTAssertNil(OnboardingPlan(member).current)
        XCTAssertEqual(OnboardingPlan(member).sequence, ["profile"])

        // Once the server has a card on file, the step on screen says so and goes.
        var added = onboarding
        added.gates[1].status = .done
        let pinned = OnboardingPlan(added, pinned: "paymentMethod")
        XCTAssertEqual(pinned.current?.id, "paymentMethod")
        XCTAssertTrue(pinned.currentDone)
        XCTAssertEqual(OnboardingPlan(added).current?.id, "payment")

        // Once the team holds credit, the top-up on screen says so and goes.
        added.gates[2].status = .done
        XCTAssertTrue(OnboardingPlan(added, pinned: "payment").currentDone)
        XCTAssertNil(OnboardingPlan(added).current)
    }

    /// Payments off on the server (`GET /v0/payments`, `enabled: false`):
    /// both payment steps are passed over, though the server still says
    /// they can be completed; one that holds the person stays.
    func testPaymentsOffPassesOverBothPaymentSteps() throws {
        let onboarding = try Self.read(#"""
        {"finished":false,"gates":[
          {"id":"paymentMethod","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}},
          {"id":"payment","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}},
          {"id":"teammates","scope":"server","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}}
        ]}
        """#)
        XCTAssertTrue(onboarding.asksPayments)
        XCTAssertEqual(onboarding.paymentsOff(false), onboarding)
        XCTAssertEqual(OnboardingPlan(onboarding.paymentsOff(true)).gates.map(\.id), ["teammates"])
        var required = onboarding
        required.gates[1] = OnboardingGate(id: "payment", scope: .server, requirement: .required, kind: .payment(.init(requiredForInference: true)))
        XCTAssertEqual(required.paymentsOff(true).gates.map(\.id), ["payment", "teammates"])
        var done = onboarding
        done.gates[0].status = .done
        done.gates[1].status = .skipped
        XCTAssertFalse(done.asksPayments)
    }

    /// The top-up required while the team runs on Happy Inference with no
    /// credit: it holds the person, with no Skip; its amounts are the
    /// server's, read leniently, and $10 is chosen first where offered.
    func testARequiredTopUpHoldsThePersonWithTheServersAmounts() throws {
        let onboarding = try Self.read(#"""
        {"finished":false,"blocking":["payment"],"gates":[
          {"id":"payment","scope":"server","requirement":"required","status":"open","blocking":true,"canComplete":true,
           "data":{"amounts":[500,1000,2000],"currency":"usd","requiredForInference":true,"hasCredit":false,"hasPaymentMethod":true}}
        ]}
        """#)
        let plan = OnboardingPlan(onboarding)
        XCTAssertEqual(plan.current?.id, "payment")
        XCTAssertTrue(plan.blocked)
        XCTAssertFalse(plan.skippable)
        guard case .payment(let payment) = plan.current?.kind else { return XCTFail("payment") }
        XCTAssertEqual(payment, .init(amounts: [500, 1000, 2000], currency: "usd", requiredForInference: true, hasCredit: false, hasPaymentMethod: true))
        XCTAssertEqual(payment.initial, 1000)

        func read(_ data: String) throws -> OnboardingGate.Payment {
            let gate = try Self.read(#"{"finished":false,"gates":[{"id":"payment","scope":"server","requirement":"optional","status":"open","canComplete":true,"data":\#(data)}]}"#).gate("payment")
            guard case .payment(let payment)? = gate?.kind else { throw CocoaError(.coderReadCorrupt) }
            return payment
        }
        // No amounts, or none readable: the standard three, in dollars.
        XCTAssertEqual(try read("{}"), .init())
        XCTAssertEqual(try read(#"{"amounts":["five",-1,0],"currency":""}"#).amounts, [500, 1000, 2000])
        // Other amounts: the middle one first where $10 isn't offered.
        let euros = try read(#"{"amounts":[2500,5000,10000],"currency":"EUR"}"#)
        XCTAssertEqual(euros.currency, "eur")
        XCTAssertEqual(euros.initial, 5000)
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

    func testInferenceOffersProvidersBeforePermissionsAndAddsTeamRowsLater() {
        func providers(_ allowed: [CloudProvider.Destination]) -> [ProviderRow.Provider] {
            ProviderRow.rows(offer: .init(), destinations: allowed, listed: [], custom: 0).map(\.provider)
        }
        XCTAssertEqual(providers([]), [.chatGPT, .claude, .xai])
        XCTAssertEqual(providers([.mine]), providers([]))
        XCTAssertEqual(providers([.team]), [.chatGPT, .claude, .xai, .bedrock, .custom])
    }

    func testOwnerStartsWithoutAnIntroAndNeverChoosesAnAssignment() async throws {
        let server = ProvidersServer()
        let client = AgentClient(transport: server, token: "t")
        let binding = String(repeating: "a", count: 43)
        for model in Onboarding.ChatFirst.Model.allCases {
            for prompt in Onboarding.ChatFirst.Prompt.allCases {
                let assignment = #"{"version":1,"model":"\#(model.rawValue)","prompt":"\#(prompt.rawValue)"}"#
                let json = #"{"gates":[],"finished":true,"person":{"finished":false},"chatFirst":\#(assignment),"desktopHandoff":{"state":"none","required":false,"sessionBinding":"\#(binding)"},"steps":{"chiefOfStaff":{"started":false}}}"#
                let onboarding = try Self.read(json).computerStep(walking: true)
                XCTAssertTrue(onboarding.needsChat)
                XCTAssertTrue(onboarding.gates.isEmpty)
                XCTAssertFalse(onboarding.chiefIntroOwed)
                await server.answer("POST /v0/onboarding/complete", 200, #"{"landOn":"chief","landingAgentId":"mine","chiefStarted":true,"chatFirst":\#(assignment)}"#)
                let completion = try await client.completeOnboarding(sessionBinding: binding)
                let posted = await server.rawBodies.last
                XCTAssertEqual(posted, .object(["sessionBinding": .string(binding)]))
                XCTAssertEqual(completion, .init(landingAgentId: "mine", chatFirst: .init(model: model, prompt: prompt)))
            }
        }
    }

    func testChatFirstRespectsOtherSessionsAndRecoversAnUnstartedChief() throws {
        for state in ["complete", "waiting", "pending", "desktop", "paired"] {
            let json = #"{"gates":[],"finished":true,"person":{"finished":true},"chatFirst":{"version":1,"model":"fable","prompt":"ask"},"desktopHandoff":{"state":"\#(state)","required":false},"steps":{"chiefOfStaff":{"started":false}}}"#
            let onboarding = try Self.read(json).computerStep()
            var flow = OnboardingFlow(onboarding: onboarding)
            flow.step(.opened(joined: true))
            let complete = flow.step(.shown(.home))
            XCTAssertEqual(complete != nil, state == "complete")
            XCTAssertFalse(onboarding.chiefIntroOwed)
        }
        let later = try Self.read(#"{"gates":[],"finished":true,"chatFirst":{"version":2,"model":"fable","prompt":"ask"}}"#)
        XCTAssertEqual(later.chatFirst?.version, 2)
        let unknown = try Self.read(#"{"gates":[],"finished":true,"chatFirst":{"version":0,"model":"fable","prompt":"ask"}}"#)
        XCTAssertNil(unknown.chatFirst)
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
        await server.answer("POST /v0/onboarding/complete", 200, #"{"completed":true,"landOn":"home","landingAgentId":"ignored"}"#)
        let home = try await client.completeOnboarding()
        XCTAssertNil(home.landingAgentId, "only a chief landing opens a conversation")
        await server.answer("POST /v0/onboarding/complete", 200, #"{"completed":true,"landOn":"chief","landingAgentId":"cos-mine"}"#)
        let chief = try await client.completeOnboarding()
        XCTAssertEqual(chief, OnboardingCompletion(landingAgentId: "cos-mine", chiefStarted: true), "everyone lands in their own Chief of Staff")
        await server.answer("POST /v0/onboarding/complete", 200, #"{"completed":true,"landOn":"chief","landingAgentId":"cos-mine","chiefStarted":false}"#)
        let held = try await client.completeOnboarding(chiefIntro: true)
        let asked = await server.rawBodies.last
        XCTAssertEqual(asked, .object(["chiefIntro": .bool(true)]))
        XCTAssertEqual(held, OnboardingCompletion(landingAgentId: "cos-mine", chiefStarted: false), "the first prompt waits for the intro's Start")
        await server.answer("POST /v0/onboarding/chief/start", 200, #"{"agentId":"cos-mine","messageId":"m1","started":true}"#)
        let started = try await client.startChiefOfStaff()
        XCTAssertEqual(started, "cos-mine")
    }

    /// `steps.chiefOfStaff`: the intro is owed once onboarding is finished
    /// and its first prompt not sent; a server that doesn't say sent it.
    func testTheChiefOfStaffsIntroIsOwedUntilItsFirstPromptGoes() throws {
        let owed = try Self.read(#"{"finished":true,"gates":[],"steps":{"chiefOfStaff":{"name":"Ada","botId":"cos","agentId":"a1","canTalk":true,"started":false}}}"#)
        XCTAssertEqual(owed.chiefOfStaff, .init(botId: "cos", agentId: "a1", canTalk: true, started: false))
        XCTAssertTrue(owed.chiefIntroOwed)
        XCTAssertFalse(try Self.read(#"{"finished":false,"gates":[],"steps":{"chiefOfStaff":{"started":false}}}"#).chiefIntroOwed, "the steps come first")
        XCTAssertFalse(try Self.read(#"{"finished":true,"gates":[],"steps":{"chiefOfStaff":{"name":"Ada","canTalk":true}}}"#).chiefIntroOwed)
        XCTAssertNil(try Self.read(#"{"finished":true,"gates":[]}"#).chiefOfStaff)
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

    func testThePluginsStepSetsUpGitHubFirstThenWhatIsNeededAndOnlyShowsTheRest() async throws {
        let gate = OnboardingGate.Plugins(required: ["linear"], plugins: [.init(id: "linear", name: "Linear", required: true, active: true)])
        XCTAssertEqual(gate.rows(nil).map(\.id), ["github", "linear"], "before the catalog is read: GitHub, always, and the gate's own plugins")
        XCTAssertEqual(gate.rows(nil).map(\.name), ["GitHub", "Linear"])
        XCTAssertEqual(gate.rows(nil).map(\.active), [false, true])
        XCTAssertEqual(OnboardingGate.Plugins().rows(nil).map(\.id), ["github"], "whatever the server has said")
        XCTAssertEqual(OnboardingGate.Plugins().rows(PluginCatalog(plugins: [], installations: [], canManage: true)).map(\.id), ["github"])

        let server = ProvidersServer()
        await server.answer("GET /v0/plugins", 200, PluginsTests.catalog)
        await server.answer("GET /v0/plugins/installations", 200, PluginsTests.installations)
        let catalog = try await AgentClient(transport: server, token: "t").pluginCatalog()
        let rows = gate.rows(catalog)
        XCTAssertEqual(rows.map(\.id), ["github", "linear"], "GitHub at the top, then what is needed, each once")
        XCTAssertEqual(rows.map(\.required), [false, true])
        XCTAssertEqual(rows.map(\.active), [true, false], "the installations, read after the gate, say what is active")

        let open = OnboardingGate.Plugins(plugins: [.init(id: "linear", name: "Linear", required: false, active: false)])
        XCTAssertEqual(open.rows(catalog).map(\.id), ["github"], "nothing needed: GitHub alone is set up here")
        XCTAssertEqual(open.sections(catalog).map(\.group), [.ship, .apps, .more], "the other tools are the app's own cards, whatever the catalog holds")
        XCTAssertFalse(open.sections(catalog).flatMap { $0.tools.map(\.id) }.contains("linear"), "Linear is in Plugins")

        await server.answer("GET /v0/plugins/installations", 403, #"{"error":"forbidden","code":"forbidden"}"#)
        let unread = gate.rows(try await AgentClient(transport: server, token: "t").pluginCatalog())
        XCTAssertEqual(unread.map(\.active), [false, true], "without installations, the gate's word stands")
    }

    /// The other tools are a card a group, five logos each (Android's
    /// `ToolJob`), and the list is the app's own: the same tools in the
    /// same places before the catalog answers, with a full catalog and
    /// with one that offers few of them, so nothing arrives or moves
    /// under the person's eyes, and each opens by the app's own id.
    func testThePluginsStepShowsTheAppsOwnToolsByGroupFiveACard() {
        let expected = [
            ["vercel", "cloudflare", "kubernetes", "grafana", "gitlab"],
            ["app_store", "google_play", "revenuecat", "stripe", "search_console"],
            ["browser_use", "firecrawl", "telegram", "browserbase", "mcp"],
        ]
        let ids = ["mcp", "linear", "gitlab", "stripe", "github", "search_console", "telegram", "vercel", "app_store", "browserbase", "grafana",
                   "notion", "firecrawl", "kubernetes", "google_play", "browser_use", "cloudflare", "revenuecat", "slack", "voice"]
        let plugins = ids.map { Plugin(id: $0, name: $0, kind: $0 == "voice" ? .feature : .integration) }
        let gate = OnboardingGate.Plugins()
        XCTAssertEqual(OnboardingGate.Plugins.perGroup, 5)

        let first = gate.sections(nil)
        XCTAssertEqual(first.map(\.group), [.ship, .apps, .more])
        XCTAssertEqual(first.map { $0.tools.map(\.id) }, expected)
        XCTAssertEqual(first[1].tools.map(\.name), ["App Store Connect", "Google Play", "RevenueCat", "Stripe", "Google Search Console"])

        let full = gate.sections(PluginCatalog(plugins: plugins, installations: [], canManage: true))
        XCTAssertEqual(full.map { $0.tools.map(\.id) }, expected, "GitHub has its card; Linear, Notion and Slack are in Plugins")
        XCTAssertEqual(full.flatMap { $0.tools.map(\.name) }, first.flatMap { $0.tools.map(\.name) }, "a brand's name is the app's")

        let few = gate.sections(PluginCatalog(plugins: Array(plugins.prefix(4)), installations: [], canManage: true))
        XCTAssertEqual(few.map { $0.tools.map(\.id) }, expected, "a server that offers few shows the same cards")
        XCTAssertEqual(OnboardingGate.Plugins.githubSignIn, "install", "happy-cluster's name for the GitHub App's sign-in")

        let shipped = Set(OnboardingGate.Plugins.shipped.map(\.id))
        XCTAssertEqual(shipped, Set(["github"] + expected.flatMap { $0 }), "every plugin the step names ships, and no other")
        XCTAssertEqual(OnboardingGate.Plugins.shipped.count, shipped.count)

        // A tool with a row of its own is not also on a card.
        let needed = OnboardingGate.Plugins(plugins: [.init(id: "gitlab", name: "GitLab", required: true, active: false)])
        XCTAssertEqual(needed.sections(nil).first?.tools.map(\.id), ["vercel", "cloudflare", "kubernetes", "grafana"])
    }

    /// The last card counts the library in tens, and names no number
    /// under ten.
    func testTheLibraryIsCountedInTens() {
        func catalog(_ count: Int, features: Int = 0) -> PluginCatalog {
            PluginCatalog(plugins: (0..<count).map { Plugin(id: "p\($0)", name: "P") } + (0..<features).map { Plugin(id: "f\($0)", name: "F", kind: .feature) },
                          installations: nil, canManage: false)
        }
        XCTAssertNil(OnboardingGate.Plugins.libraryCount(nil))
        XCTAssertNil(OnboardingGate.Plugins.libraryCount(catalog(9, features: 5)), "a feature plugin isn't in the library")
        XCTAssertEqual(OnboardingGate.Plugins.libraryCount(catalog(10)), 10)
        XCTAssertEqual(OnboardingGate.Plugins.libraryCount(catalog(29)), 20)
        XCTAssertEqual(OnboardingGate.Plugins.libraryCount(catalog(40)), 40)
    }

    /// Continue is offered once anything the step shows is connected:
    /// GitHub, a needed plugin, or any other tool of the catalog.
    func testAToolIsConnectedOnceAnythingOnTheStepIs() {
        let plugins = ["github", "vercel", "voice"].map { Plugin(id: $0, name: $0, kind: $0 == "voice" ? .feature : .integration) }
        func catalog(_ active: [String], read: Bool = true) -> PluginCatalog {
            PluginCatalog(plugins: plugins, installations: read ? active.map { PluginInstallation(id: "i-\($0)", pluginId: $0) }
                + [PluginInstallation(id: "waiting", pluginId: "github", status: .notConfigured)] : nil, canManage: true)
        }
        let open = OnboardingGate.Plugins(plugins: [.init(id: "github", name: "GitHub", required: false, active: false)])
        XCTAssertFalse(open.toolConnected(nil))
        XCTAssertFalse(open.toolConnected(catalog([])), "an installation still waiting for its sign-in is not connected")
        XCTAssertTrue(open.toolConnected(catalog(["github"])))
        XCTAssertTrue(open.toolConnected(catalog(["vercel"])), "one of the other tools counts")
        XCTAssertFalse(open.toolConnected(catalog(["voice"])), "a feature plugin is not a tool")

        let said = OnboardingGate.Plugins(plugins: [.init(id: "vercel", name: "Vercel", required: false, active: true)])
        XCTAssertTrue(said.toolConnected(nil), "before the catalog answers, as the gate said")
        XCTAssertTrue(said.toolConnected(catalog([], read: false)), "and where the installations can't be read")
        XCTAssertFalse(said.toolConnected(catalog([])), "the installations, once read, say what is connected")
    }

    func testOnboardingIsReadAgainOnTheEventsThatMoveItsGates() {
        XCTAssertEqual(Set(Onboarding.refreshEvents), [
            "onboarding.updated", "profile.updated", "bot.updated", "config.updated", "plugins.changed",
            "invite.created", "member.updated", "member.removed",
        ])
    }

}
