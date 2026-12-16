import Foundation
import XCTest
@testable import HappyAnalytics
@testable import HappyCore
import HappyWire

/// Who each event is about (the catalog's `identity`): `H()` against the
/// catalog's vectors, what each kind of account sends, which account an
/// event is attributed to, and the events that depend on it.
@MainActor
final class AnalyticsIdentityTests: XCTestCase {
    private var clock = Date(timeIntervalSince1970: 1_762_344_000)
    private let server = "k3x9q2m7p0a4b8c1d5e6f7g2"
    private let user = "m4p8q2r6s0t3v7w1x5y9z2a4"
    private let agent = "h7j3k9m2n5p8q1r4s6t0v3w5"

    private func catalog() throws -> JSONValue {
        var root = URL(fileURLWithPath: #filePath).resolvingSymlinksInPath()
        for _ in 0..<5 { root.deleteLastPathComponent() }
        return try JSONDecoder().decode(JSONValue.self, from: Data(contentsOf: root.appendingPathComponent("docs/analytics-catalog.json")))
    }

    func testHashMatchesTheCatalogsTestVectors() throws {
        let vectors = try XCTUnwrap(catalog()["identity"]?["hash"]?["test_vectors"]?.arrayValue)
        XCTAssertGreaterThanOrEqual(vectors.count, 8)
        for vector in vectors {
            let input = try XCTUnwrap(vector["input"]?.stringValue)
            XCTAssertEqual(AnalyticsIdentity.hash(input), vector["output"]?.stringValue, input)
        }
    }

    func testEachKindOfAccountSendsWhatTheCatalogSays() {
        let cloud = AnalyticsIdentity.cloud(serverId: server, userId: user, owner: true)
        XCTAssertEqual(cloud.kind, .happyCloud)
        XCTAssertEqual(cloud.identity, "d57d4ddd717264c9f15936f7363c2967")
        XCTAssertEqual(cloud.connectionHash, "b80a0513e78e12adeb67c08224c895fd")
        XCTAssertEqual(cloud.role, .owner)
        XCTAssertEqual(AnalyticsIdentity.cloud(serverId: server, userId: user, owner: false).role, .member)

        // No profile saved yet: the install id, and the server still hashed.
        let nameless = AnalyticsIdentity.cloud(serverId: server, userId: nil, owner: nil)
        XCTAssertNil(nameless.identity)
        XCTAssertEqual(nameless.connectionHash, "b80a0513e78e12adeb67c08224c895fd")
        XCTAssertNil(nameless.role, "not read yet")
        // An id that isn't one is unknown, never hashed.
        XCTAssertEqual(AnalyticsIdentity.cloud(serverId: "Acme Server", userId: user, owner: nil), AnalyticsIdentity(kind: .happyCloud))
        XCTAssertNil(AnalyticsIdentity.cloud(serverId: server, userId: "kirill@example.com", owner: nil).identity)

        let computer = AnalyticsIdentity.computer(agentId: agent)
        XCTAssertEqual(computer.kind, .myComputer)
        XCTAssertEqual(computer.identity, "5557bc1b55d86ecf107cc178cc656c3d")
        XCTAssertEqual(computer.connectionHash, "ae1a514e954a010911c973b46fc98173")
        XCTAssertNil(computer.role)
        XCTAssertEqual(AnalyticsIdentity.computer(agentId: nil), AnalyticsIdentity(kind: .myComputer), "an older Happy Agent")

        let relay = AnalyticsIdentity.relay(anonId: "0123456789abcdef")
        XCTAssertEqual(relay, AnalyticsIdentity(kind: .happyRelay, identity: "0123456789abcdef"), "as it is, never hashed again")
        XCTAssertNil(AnalyticsIdentity.relay(anonId: "not an anon id").identity)

        XCTAssertEqual(AnalyticsIdentity.teamServer, AnalyticsIdentity(kind: .teamServer), "nothing of the server")
        XCTAssertEqual(AnalyticsIdentity.none.properties, ["account_kind": .string("none"), "connection_hash": .null, "member_role": .null])
    }

    /// Every client's contract: the catalog's attribution fixture, each
    /// case's ids in, the four common values out.
    func testTheCatalogsAttributionFixture() throws {
        let cases = try XCTUnwrap(catalog()["identity"]?["attribution_fixture"]?["cases"]?.arrayValue)
        XCTAssertGreaterThanOrEqual(cases.count, 12)
        for fixture in cases {
            let name = fixture["name"]?.stringValue ?? "?"
            let input = try XCTUnwrap(fixture["input"], name)
            let kind = try XCTUnwrap(input["account_kind"]?.stringValue.flatMap(AnalyticsEvent.AccountKind.init(rawValue:)), name)
            let install = try XCTUnwrap(input["install_id"]?.stringValue, name)
            let identity: AnalyticsIdentity = switch kind {
            case .happyCloud: .cloud(serverId: input["server_id"]?.stringValue, userId: input["user_id"]?.stringValue, owner: input["is_owner"]?.boolValue)
            case .happyRelay: .relay(anonId: input["anon_id"]?.stringValue)
            case .myComputer: .computer(agentId: input["agent_id"]?.stringValue)
            case .teamServer: .teamServer
            case .none: .none
            }
            var properties = identity.properties
            // The engine's: the install id where the account has none of its own.
            if properties["happy_identity"] == nil { properties["happy_identity"] = .string(install) }
            XCTAssertEqual(.object(properties), fixture["output"], name)
        }
    }

    func testTheSchemaAdmitsOnlyIdentityShapedValues() {
        let identity = AnalyticsSchema.common["happy_identity"]!
        XCTAssertTrue(AnalyticsSchema.valid(.string("d57d4ddd717264c9f15936f7363c2967"), identity))
        XCTAssertTrue(AnalyticsSchema.valid(.string("0123456789abcdef"), identity))
        XCTAssertTrue(AnalyticsSchema.valid(.string("0f8e4c2a-1b3d-4e5f-8a9b-0c1d2e3f4a5b"), identity))
        XCTAssertFalse(AnalyticsSchema.valid(.string(server), identity), "a raw id")
        XCTAssertFalse(AnalyticsSchema.valid(.string("0F8E4C2A-1B3D-4E5F-8A9B-0C1D2E3F4A5B"), identity))
        XCTAssertFalse(AnalyticsSchema.valid(.null, identity))
        let hash = AnalyticsSchema.common["connection_hash"]!
        XCTAssertTrue(AnalyticsSchema.valid(.null, hash))
        XCTAssertFalse(AnalyticsSchema.valid(.string("0123456789abcdef"), hash))
    }

    // MARK: Attribution

    private var consent = AnalyticsConsent(storage: InMemoryKeyValueStore())

    /// Analytics on; `settled` false leaves the accounts' settings unread.
    private func started(_ http: FakeHTTP, settled: Bool = true) -> Analytics {
        let analytics = Analytics()
        analytics.now = { [unowned self] in clock }
        consent = AnalyticsConsent(storage: InMemoryKeyValueStore())
        analytics.start(.init(destination: .init(apiKey: "phc_test"), transport: http, storage: InMemoryKeyValueStore(), variant: .production,
                              appVersion: "2.0.0", osVersion: OperatingSystemVersion(majorVersion: 26, minorVersion: 1, patchVersion: 0),
                              deviceClass: .phone), consent: consent)
        if settled { consent.settle([:], since: consent.revisions) }
        return analytics
    }

    private func http() -> FakeHTTP {
        let http = FakeHTTP()
        http.on("POST /batch") { _ in (200, Data()) }
        return http
    }

    private func sent(_ analytics: Analytics, _ http: FakeHTTP) async throws -> [JSONValue] {
        analytics.appEnteredBackground()
        await analytics.settle()
        return try http.requests("POST /batch").flatMap { try JSONDecoder().decode(JSONValue.self, from: XCTUnwrap($0.body))["batch"]?.arrayValue ?? [] }
    }

    /// The phone with a relay account on screen and two connections: a
    /// cloud server and a team server.
    private func accounts(_ analytics: Analytics) {
        analytics.identity = { [server, user] account in
            switch account {
            case .shown: .relay(anonId: "0123456789abcdef")
            case .connection("cloud"): .cloud(serverId: server, userId: user, owner: false)
            case .connection("team"): .teamServer
            case .connection, .none: .none
            case .flow(let kind): .flow(kind)
            }
        }
    }

    func testAnEventBelongsToItsOwnAccountElseTheOneOnScreen() async throws {
        let http = http()
        let analytics = started(http)
        accounts(analytics)
        analytics.log(.paywallPresented(product: .pro))
        analytics.log(.cloudServerJoined(via: .inviteLink), in: .connection("cloud"))
        analytics.log(.teamServerSignedIn, in: .connection("team"))
        analytics.log(.onboardingWayChosen(way: .myComputer, surface: .firstLaunch), in: .none)
        let events = try await sent(analytics, http)
        XCTAssertEqual(events.count, 4)
        let install = try XCTUnwrap(events.first?["properties"]?["distinct_id"]?.stringValue)
        func identity(_ index: Int) -> [String: JSONValue?] {
            let properties = events[index]["properties"]
            return ["happy_identity": properties?["happy_identity"], "account_kind": properties?["account_kind"],
                    "connection_hash": properties?["connection_hash"], "member_role": properties?["member_role"]]
        }
        XCTAssertEqual(identity(0), ["happy_identity": .string("0123456789abcdef"), "account_kind": .string("happy_relay"),
                                     "connection_hash": .null, "member_role": .null], "the account on screen")
        XCTAssertEqual(identity(1), ["happy_identity": .string("d57d4ddd717264c9f15936f7363c2967"), "account_kind": .string("happy_cloud"),
                                     "connection_hash": .string("b80a0513e78e12adeb67c08224c895fd"), "member_role": .string("member")],
                       "the server the action happened in, not the one on screen")
        XCTAssertEqual(identity(2), ["happy_identity": .string(install), "account_kind": .string("team_server"),
                                     "connection_hash": .null, "member_role": .null], "a team server: the install id")
        XCTAssertEqual(identity(3), ["happy_identity": .string(install), "account_kind": .string("none"),
                                     "connection_hash": .null, "member_role": .null])
        for event in events {
            XCTAssertEqual(event["properties"]?["distinct_id"], .string(install), "the same install whichever account")
            XCTAssertEqual(event["properties"]?["$process_person_profile"], .bool(false))
        }
    }

    func testAnAccountSwitchSaysTheKindsAndGoesAsTheAccountSwitchedTo() async throws {
        let http = http()
        let analytics = started(http)
        var shown = AnalyticsIdentity.relay(anonId: "0123456789abcdef"), shownID = "relay"
        analytics.identity = { _ in shown }
        analytics.shownAccount = { shownID }
        // Picking the account already open, or a pick that failed, is no switch.
        analytics.accountSwitch()()
        let switched = analytics.accountSwitch()
        shown = .computer(agentId: agent)
        shownID = "computer"
        switched()
        let events = try await sent(analytics, http)
        XCTAssertEqual(events.count, 1)
        let properties = try XCTUnwrap(events.first?["properties"])
        XCTAssertEqual(properties["from_kind"], .string("happy_relay"))
        XCTAssertEqual(properties["to_kind"], .string("my_computer"))
        XCTAssertEqual(properties["happy_identity"], .string("5557bc1b55d86ecf107cc178cc656c3d"))
    }

    func testASignInSaysWhereItBeganAndTheKindItsFlowIs() async throws {
        let http = http()
        let analytics = started(http)
        accounts(analytics)
        var others = false
        analytics.hasOtherAccounts = { _ in others }
        // The surface is read as the sign-in is offered, not as it ends.
        analytics.cloudSignInOffered(again: false)
        others = true
        analytics.cloudSignedIn(listed: 0, provider: nil)
        analytics.cloudSignedIn(listed: 2, provider: nil)
        // Its session ended here, and an invite's sign-in lists no servers.
        analytics.cloudSignInOffered(again: true)
        analytics.cloudSignedIn(listed: nil, provider: nil)
        analytics.serverSignIn(server: "https://happy.acme.example", again: false).completed(newMember: true)
        // A Happy Cloud server's sign-in renewed is the Happy Cloud account's, with no team event.
        analytics.serverSignIn(server: HappyCloud.server(named: "acme"), again: true).completed(newMember: false)
        analytics.serverSignIn(server: "https://happy.acme.example", again: true).failed(URLError(.notConnectedToInternet))
        let events = try await sent(analytics, http)
        XCTAssertEqual(events.map { $0["event"]?.stringValue }, ["sign_in_completed", "sign_in_completed", "sign_in_completed", "sign_in_completed",
                                                                 "team_server_signed_in", "sign_in_completed", "sign_in_failed"])
        let completed: [JSONValue?] = events.filter { $0["event"] == .string("sign_in_completed") }.map { $0["properties"] }
        XCTAssertEqual(completed.map { $0?["surface"] }, [.string("first_launch"), .string("add_account"), .string("sign_in_again"),
                                                         .string("add_account"), .string("sign_in_again")])
        XCTAssertEqual(completed.map { $0?["is_new_account"] }, [.bool(true), .bool(false), nil, .bool(true), nil])
        XCTAssertEqual(completed.map { $0?["method"] }, [.string("happy_cloud"), .string("happy_cloud"), .string("happy_cloud"),
                                                        .string("team_server"), .string("happy_cloud")])
        let install = try XCTUnwrap(events.first?["properties"]?["distinct_id"])
        for index in [0, 5] {
            XCTAssertEqual(events[index]["properties"]?["account_kind"], .string("happy_cloud"), "on no server")
            XCTAssertEqual(events[index]["properties"]?["happy_identity"], install)
            XCTAssertEqual(events[index]["properties"]?["connection_hash"], .null)
        }
        for index in [3, 4, 6] {
            XCTAssertEqual(events[index]["properties"]?["account_kind"], .string("team_server"), "the flow's, never the relay account on screen")
        }
        XCTAssertEqual(events[6]["properties"]?["method"], .string("team_server"))
    }

    /// What a send, a create or an invite says is the account it began
    /// in, whatever is on screen when it ends.
    func testAnActionGoesAsTheAccountItBeganIn() async throws {
        let http = http()
        let analytics = started(http)
        var shown = AnalyticsIdentity.computer(agentId: agent)
        analytics.identity = { [server, user] account in
            switch account {
            case .connection("cloud"): .cloud(serverId: server, userId: user, owner: true)
            case .shown: shown
            default: .none
            }
        }
        let sent = analytics.agentSend(to: "new", in: Snapshot(), mode: nil, catalog: nil, newWork: "new", attachments: 0, steering: false)
        analytics.receive(.newWorkStarted(agentId: "new"))
        shown = .relay(anonId: "0123456789abcdef")
        sent()
        analytics.receive(.newWorkMade(.task, agentId: "new", byVoice: false, .made))
        analytics.inviteCreated(email: false, owner: false, onboarding: false, connection: "cloud")
        let events = try await self.sent(analytics, http)
        XCTAssertEqual(events.map { $0["event"]?.stringValue }, ["message_sent", "task_created", "conversation_created", "invite_created"])
        for event in events.prefix(3) {
            XCTAssertEqual(event["properties"]?["account_kind"], .string("my_computer"), "\(event)")
            XCTAssertEqual(event["properties"]?["happy_identity"], .string("5557bc1b55d86ecf107cc178cc656c3d"))
        }
        XCTAssertEqual(events[3]["properties"]?["member_role"], .string("owner"), "the server it was made on")
    }

    func testTheAccountSwitcherMenuIsViewedEachTimeItOpens() async throws {
        let http = http()
        let analytics = started(http)
        analytics.accountSwitcherOpened()
        analytics.accountSwitcherOpened()
        let events = try await sent(analytics, http)
        XCTAssertEqual(events.map { $0["properties"]?["screen"]?.stringValue }, ["account_switcher", "account_switcher"])
    }

    // MARK: Screens

    func testAScreenGoesOncePerArrivalAndNotAgainWithinFiveSeconds() async throws {
        let http = http()
        let analytics = started(http)
        var snapshot = Snapshot()
        snapshot.happyAgentId = "chief"
        snapshot.botAgentIds = ["chief", "bot"]
        analytics.screenViewed(.home)
        analytics.screenViewed(.home)
        clock += 6
        analytics.screenViewed(.home)
        analytics.conversationViewed("chief", in: snapshot)
        clock += 6
        analytics.conversationViewed("bot", in: snapshot)
        clock += 6
        analytics.conversationViewed("work", in: snapshot)
        analytics.conversationViewed("bot", in: snapshot)
        clock += 6
        analytics.sessionViewed()
        analytics.artifactViewed(type: "image_series")
        clock += 6
        analytics.artifactViewed(type: "todo")
        let events = try await sent(analytics, http)
        XCTAssertEqual(events.map { $0["properties"]?["screen"]?.stringValue }, ["home", "home", "conversation", "conversation", "conversation",
                                                                                 "conversation", "artifact", "artifact"],
                       "another conversation within 5 seconds is the same screen")
        XCTAssertEqual(events.compactMap { $0["properties"]?["conversation_kind"]?.stringValue }, ["chief_of_staff", "bot", "task", "session"])
        XCTAssertEqual(events[6]["properties"]?["artifact_type"], .string("image"))
        XCTAssertNil(events[7]["properties"]?["artifact_type"], "a type the catalog doesn't list says none")
        XCTAssertNil(events[0]["properties"]?["conversation_kind"])
    }

    // MARK: Onboarding

    func testAGateIsViewedThenCompletedOnceWithHowLongItTook() async throws {
        let http = http()
        let analytics = started(http)
        accounts(analytics)
        let profile = HappyCore.OnboardingGate(id: "profile", scope: .member, requirement: .required, status: .open, kind: .profile)
        let inference = HappyCore.OnboardingGate(id: "inference", scope: .server, requirement: .optional, status: .open, kind: .inference(.init()))
        let teammates = HappyCore.OnboardingGate(id: "teammates", scope: .server, requirement: .optional, status: .open, canComplete: false,
                                                 kind: .teammates(.init()))
        let mobile = HappyCore.OnboardingGate(id: "mobileApp", scope: .member, requirement: .optional, status: .open, kind: .unknown)
        analytics.gateShown(profile, stance: .act, connection: "cloud")
        clock += 40
        var done = profile
        done.status = .done
        analytics.onboardingRead(Onboarding(finished: false, gates: [done, inference]), connection: "cloud")
        analytics.onboardingRead(Onboarding(finished: false, gates: [done, inference]), connection: "cloud")
        analytics.gateShown(inference, stance: .act, connection: "cloud")
        analytics.inferenceConnected(vendor: "anthropic", connection: "cloud")
        clock += 5
        var connected = inference
        connected.status = .done
        analytics.onboardingRead(Onboarding(finished: false, gates: [done, connected]), connection: "cloud")
        analytics.gateShown(teammates, stance: .waitForAdmin, connection: "cloud")
        // The same gate as it changes: no new view; blocked again only from passable.
        analytics.gateShown(teammates, stance: .waitForAdmin, connection: "cloud")
        analytics.gateShown(teammates, stance: .act, connection: "cloud")
        analytics.gateShown(teammates, stance: .waitForAdmin, connection: "cloud")
        // Done before it was shown: viewed, never completed.
        var payment = HappyCore.OnboardingGate(id: "paymentMethod", scope: .member, requirement: .optional, status: .done, kind: .unknown)
        analytics.gateShown(payment, stance: .act, connection: "cloud")
        payment.status = .done
        analytics.onboardingRead(Onboarding(finished: false, gates: [done, connected, payment]), connection: "cloud")
        analytics.gateShown(mobile, stance: .update, connection: "cloud")
        analytics.gateSkipped(mobile, connection: "cloud")
        clock += 600
        analytics.onboardingCompleted(connection: "cloud", landing: "chief")
        analytics.onboardingCompleted(connection: "cloud", landing: nil)
        let events = try await sent(analytics, http)
        XCTAssertEqual(events.map { $0["event"]?.stringValue }, [
            "onboarding_gate_viewed", "onboarding_gate_completed", "onboarding_gate_viewed", "onboarding_gate_completed",
            "onboarding_gate_viewed", "onboarding_gate_blocked", "onboarding_gate_blocked", "onboarding_gate_viewed",
            "onboarding_gate_viewed", "onboarding_gate_blocked", "onboarding_gate_completed",
            "onboarding_completed", "onboarding_completed",
        ])
        func own(_ index: Int) -> [String: JSONValue] {
            let keys: Set = ["gate", "part", "requirement", "outcome", "duration", "provider_kind", "reason", "lands_on"]
            return (events[index]["properties"]?.objectValue ?? [:]).filter { keys.contains($0.key) }
        }
        XCTAssertEqual(own(0), ["gate": .string("profile"), "part": .string("person"), "requirement": .string("required")])
        XCTAssertEqual(own(1), ["gate": .string("profile"), "part": .string("person"), "outcome": .string("done"), "duration": .string("30s_to_2m")])
        XCTAssertEqual(own(3), ["gate": .string("inference"), "part": .string("organization"), "outcome": .string("done"),
                                "duration": .string("under_10s"), "provider_kind": .string("anthropic")])
        XCTAssertEqual(own(5), ["gate": .string("teammates"), "reason": .string("waiting_on_owner")])
        XCTAssertEqual(own(6), ["gate": .string("teammates"), "reason": .string("waiting_on_owner")])
        XCTAssertEqual(own(7)["gate"], .string("payment_method"))
        XCTAssertEqual(own(8)["gate"], .string("mobile_app"))
        XCTAssertEqual(own(9), ["gate": .string("mobile_app"), "reason": .string("update_required")])
        XCTAssertEqual(own(10), ["gate": .string("mobile_app"), "part": .string("person"), "outcome": .string("skipped"), "duration": .string("under_10s")],
                       "no provider for a skip")
        XCTAssertEqual(own(11), ["part": .string("organization"), "lands_on": .string("chief_of_staff"), "duration": .string("5m_to_15m")])
        XCTAssertEqual(own(12), ["part": .string("person"), "lands_on": .string("home")], "no gate shown on this walk: no duration")
        XCTAssertEqual(events[0]["properties"]?["account_kind"], .string("happy_cloud"), "the server being onboarded")
    }

    /// Add a card is walked like every other step: viewed, then completed
    /// once the card is on file, or skipped.
    func testAddACardIsViewedThenCompletedOrSkipped() async throws {
        let http = http()
        let analytics = started(http)
        accounts(analytics)
        var card = HappyCore.OnboardingGate(id: "paymentMethod", scope: .server, requirement: .optional, status: .open, kind: .paymentMethod)
        analytics.gateShown(card, stance: .act, connection: "cloud")
        clock += 20
        card.status = .done
        analytics.onboardingRead(Onboarding(finished: false, gates: [card]), connection: "cloud")
        analytics.onboardingCompleted(connection: "cloud", landing: nil)
        // A new walk, skipped this time.
        let skipped = HappyCore.OnboardingGate(id: "paymentMethod", scope: .server, requirement: .optional, status: .open, kind: .paymentMethod)
        analytics.gateShown(skipped, stance: .act, connection: "cloud")
        analytics.gateSkipped(skipped, connection: "cloud")
        let events = try await sent(analytics, http)
        XCTAssertEqual(events.map { $0["event"]?.stringValue }, [
            "onboarding_gate_viewed", "onboarding_gate_completed", "onboarding_completed", "onboarding_gate_viewed", "onboarding_gate_completed",
        ])
        XCTAssertEqual([0, 1, 3, 4].map { events[$0]["properties"]?["gate"]?.stringValue }, Array(repeating: "payment_method", count: 4))
        XCTAssertEqual(events[0]["properties"]?["part"]?.stringValue, "organization")
        XCTAssertEqual(events[1]["properties"]?["outcome"]?.stringValue, "done")
        XCTAssertEqual(events[4]["properties"]?["outcome"]?.stringValue, "skipped")
    }

    /// Nothing of a walk is kept while the accounts' settings are unread:
    /// what was shown then never completes, times or names a provider.
    func testAWalkBeforeConsentIsSettledLeavesNothing() async throws {
        let http = http()
        let analytics = started(http, settled: false)
        accounts(analytics)
        let inference = HappyCore.OnboardingGate(id: "inference", scope: .server, requirement: .optional, status: .open, kind: .inference(.init()))
        analytics.gateShown(inference, stance: .act, connection: "cloud")
        analytics.inferenceConnected(vendor: "openai", connection: "cloud")
        consent.settle([:], since: consent.revisions)
        var connected = inference
        connected.status = .done
        analytics.onboardingRead(Onboarding(finished: false, gates: [connected]), connection: "cloud")
        analytics.onboardingCompleted(connection: "cloud", landing: nil)
        let events = try await sent(analytics, http)
        let completed = try XCTUnwrap(events.last { $0["event"] == .string("onboarding_completed") })
        XCTAssertFalse(events.contains { $0["event"] == .string("onboarding_gate_completed") })
        XCTAssertEqual(completed["properties"]?["part"], .string("person"))
        XCTAssertNil(completed["properties"]?["duration"])
    }

    /// Create your profile in the walk: once the server has taken the name
    /// the gate is done, even when the walk passes it on its own record and
    /// no read after says so; a read that does later sends nothing more.
    func testAProfileGateSavedIsCompletedOnceWhateverTheReadsSay() async throws {
        let http = http()
        let analytics = started(http)
        accounts(analytics)
        let profile = HappyCore.OnboardingGate(id: "profile", scope: .member, requirement: .optional, status: .open, kind: .profile)
        analytics.gateShown(profile, stance: .act, connection: "cloud")
        clock += 12
        // The read right after the save still says open.
        analytics.onboardingRead(Onboarding(finished: false, gates: [profile]), connection: "cloud")
        analytics.gateDone(profile, connection: "cloud")
        var done = profile
        done.status = .done
        analytics.onboardingRead(Onboarding(finished: false, gates: [done]), connection: "cloud")
        analytics.gateDone(profile, connection: "cloud")
        let events = try await sent(analytics, http)
        XCTAssertEqual(events.map { $0["event"]?.stringValue }, ["onboarding_gate_viewed", "onboarding_gate_completed"])
        XCTAssertEqual(events[1]["properties"]?["gate"], .string("profile"))
        XCTAssertEqual(events[1]["properties"]?["outcome"], .string("done"))
        XCTAssertEqual(events[1]["properties"]?["duration"], .string("10s_to_30s"))
    }

    // MARK: Paths, controls and configuration

    /// Each arrival names the place before it, across screens, steps and
    /// gates; a core screen within its 5 seconds sends nothing but is still
    /// where the person was.
    func testEveryArrivalSaysThePlaceBeforeIt() async throws {
        let http = http()
        let analytics = started(http)
        accounts(analytics)
        analytics.screenViewed(.home)
        analytics.screenViewed(.settings)
        analytics.screenViewed(.settingsAppearance)
        analytics.screenViewed(.settings)
        analytics.screenViewed(.home)
        analytics.otherShown()
        analytics.onboardingStepViewed(.welcome)
        let gate = HappyCore.OnboardingGate(id: "inference", scope: .server, requirement: .optional, status: .open, kind: .inference(.init()))
        analytics.gateShown(gate, stance: .act, connection: "cloud")
        analytics.screenViewed(.providerAdd)
        let events = try await sent(analytics, http)
        XCTAssertEqual(events.map { $0["properties"]?["screen"]?.stringValue ?? $0["properties"]?["step"]?.stringValue ?? $0["properties"]?["gate"]?.stringValue },
                       ["home", "settings", "settings_appearance", "settings", "welcome", "inference", "provider_add"],
                       "home again within 5 seconds sends nothing; Settings and its pages count each arrival")
        XCTAssertEqual(events.map { $0["properties"]?["previous_screen"]?.stringValue },
                       ["none", "home", "settings", "settings_appearance", "other", "step_welcome", "gate_inference"])
    }

    func testAControlSaysItsPlaceAndOnlyWhatItsKindCarries() async throws {
        let http = http()
        let analytics = started(http)
        accounts(analytics)
        analytics.controlUsed(.open, on: .home, target: .screen(.settings))
        analytics.controlUsed(.open, on: .settings, target: .screen(.settingsAppearance))
        analytics.controlUsed(.settingAnalytics, on: .settingsPrivacy, isOn: false)
        analytics.controlUsed(.back, on: .settingsPrivacy, target: .screen(.settings), isOn: true)
        analytics.controlUsed(.providerConnect, on: .providerAdd, provider: .claude, gate: .inference)
        analytics.controlUsed(.gateInferenceSkip, on: .gate(.inference))
        analytics.onboardingStepViewed(.welcome)
        analytics.controlUsed(.welcomeHappyCloud, on: .welcome)
        let events = try await sent(analytics, http)
        let own = events.filter { $0["event"] == .string("control_used") }.map { event in
            (event["properties"]?.objectValue ?? [:]).filter { ["screen", "control", "target", "is_on", "provider_kind", "gate", "surface"].contains($0.key) }
        }
        XCTAssertEqual(own, [
            ["screen": .string("settings"), "control": .string("open"), "target": .string("settings_appearance")],
            ["screen": .string("settings_privacy"), "control": .string("setting.analytics"), "is_on": .bool(false)],
            ["screen": .string("settings_privacy"), "control": .string("back")],
            ["screen": .string("provider_add"), "control": .string("provider.connect"), "provider_kind": .string("claude"), "gate": .string("inference")],
            ["screen": .string("gate_inference"), "control": .string("gate.inference.skip"), "gate": .string("inference")],
            ["screen": .string("step_welcome"), "control": .string("welcome.happy_cloud"), "surface": .string("first_launch")],
        ], "nothing on a core screen")
    }

    func testAChangeEndsOnceWithItsOutcomeAndHowLongItTook() async throws {
        let http = http()
        let analytics = started(http)
        accounts(analytics)
        let invite = analytics.configStarted(.inviteLinkCreate, on: .teamInvites, in: .connection("cloud"))
        clock += 3
        invite.ended(AgentClientError.status(409, code: nil, message: nil))
        invite.succeeded()
        let gated = analytics.configStarted(.providerConnect, on: .gate(.inference), provider: .openai)
        clock += 45
        gated.ended(CancellationError())
        let saved = analytics.configStarted(.notificationEnable, on: .settingsNotifications)
        saved.ended(nil)
        let offline = analytics.configStarted(.secretAdd, on: .secretAdd)
        offline.ended(URLError(.notConnectedToInternet))
        // Nothing on a core screen.
        analytics.configStarted(.settingSave, on: .home).succeeded()
        let events = try await sent(analytics, http)
        XCTAssertEqual(events.map { $0["event"]?.stringValue }, [
            "config_started", "config_ended", "config_started", "config_ended", "config_started", "config_ended", "config_started", "config_ended",
        ])
        func own(_ index: Int) -> [String: JSONValue] {
            let keys: Set = ["action", "surface", "screen", "provider_kind", "gate", "result", "error_code", "duration"]
            return (events[index]["properties"]?.objectValue ?? [:]).filter { keys.contains($0.key) }
        }
        XCTAssertEqual(own(0), ["action": .string("invite_link_create"), "surface": .string("settings"), "screen": .string("team_invites")])
        XCTAssertEqual(own(1), ["action": .string("invite_link_create"), "surface": .string("settings"), "screen": .string("team_invites"),
                                "result": .string("failed"), "error_code": .string("conflict"), "duration": .string("under_10s")])
        XCTAssertEqual(events[1]["properties"]?["account_kind"], .string("happy_cloud"), "the account it began in")
        XCTAssertEqual(own(3), ["action": .string("provider_connect"), "surface": .string("onboarding"), "screen": .string("gate_inference"),
                                "provider_kind": .string("openai"), "gate": .string("inference"), "result": .string("cancelled"),
                                "duration": .string("30s_to_2m")])
        XCTAssertEqual(own(5)["result"], .string("ok"))
        XCTAssertNil(own(5)["error_code"])
        XCTAssertEqual(own(7)["error_code"], .string("offline"))
    }

    func testAChangeEndedAfterAnOptOutSendsNothing() async throws {
        let http = http()
        let analytics = started(http)
        let attempt = analytics.configStarted(.profileSave, on: .settingsProfile)
        consent.setDeviceOptOut(true)
        consent.setDeviceOptOut(false)
        attempt.succeeded()
        let events = try await sent(analytics, http)
        XCTAssertFalse(events.contains { $0["event"] == .string("config_ended") })
    }

    func testLeavingAStepOrAGateSaysHowAndHowLongItWasShown() async throws {
        let http = http()
        let analytics = started(http)
        accounts(analytics)
        analytics.onboardingStepViewed(.installDesktop)
        clock += 15
        analytics.onboardingLeft(.installDesktop, how: .back)
        analytics.onboardingLeft(.installDesktop, how: .back)
        let gate = HappyCore.OnboardingGate(id: "teammates", scope: .server, requirement: .optional, status: .open, kind: .teammates(.init()))
        analytics.gateShown(gate, stance: .act, connection: "cloud")
        clock += 200
        analytics.gateLeft(connection: "cloud", how: .accountSwitched)
        analytics.gateLeft(connection: "cloud", how: .close)
        analytics.gateShown(gate, stance: .act, connection: "cloud")
        let events = try await sent(analytics, http)
        XCTAssertEqual(events.map { $0["event"]?.stringValue }, [
            "onboarding_step_viewed", "onboarding_left", "onboarding_gate_viewed", "onboarding_left", "onboarding_gate_viewed",
        ], "once per leaving; coming back is a new arrival")
        func own(_ index: Int) -> [String: JSONValue] {
            let keys: Set = ["step", "gate", "how", "duration", "is_walk_ended", "surface", "part"]
            return (events[index]["properties"]?.objectValue ?? [:]).filter { keys.contains($0.key) }
        }
        XCTAssertEqual(own(1), ["step": .string("install_desktop"), "how": .string("back"), "duration": .string("10s_to_30s"),
                                "surface": .string("first_launch")])
        XCTAssertEqual(own(3), ["gate": .string("teammates"), "how": .string("account_switched"), "duration": .string("2m_to_5m"),
                                "is_walk_ended": .bool(true), "part": .string("organization")])
        XCTAssertEqual(events[3]["properties"]?["account_kind"], .string("happy_cloud"))
    }
}
