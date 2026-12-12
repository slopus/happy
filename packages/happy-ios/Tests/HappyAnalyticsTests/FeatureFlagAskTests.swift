import Foundation
import XCTest
@testable import HappyAnalytics
@testable import HappyCore
import HappyWire

/// PostHog's flags, which only analytics asks for: all of them in one
/// request, for this install's random id, one answer each in memory for
/// every account, and each off unless it was yes while analytics may ask.
@MainActor
final class FeatureFlagAskTests: XCTestCase {
    private let route = "POST /flags"

    /// A release build's analytics, with the accounts' settings read. Once
    /// they are read it asks by itself.
    private func started(_ http: HTTPTransport, flags: [FeatureFlag], flagKey: String? = "phc_test",
                         consent: AnalyticsConsent = AnalyticsConsent(storage: InMemoryKeyValueStore()),
                         accounts: [String: Bool]? = [:]) -> Analytics {
        let analytics = Analytics()
        analytics.flags = flags
        analytics.start(.init(destination: .init(apiKey: "phc_test"), transport: http, storage: InMemoryKeyValueStore(), variant: .production,
                              appVersion: "2.0.0", osVersion: OperatingSystemVersion(majorVersion: 26, minorVersion: 1, patchVersion: 3),
                              deviceClass: .phone, flagKey: flagKey), consent: consent)
        if let accounts { consent.settle(accounts, since: consent.revisions) }
        return analytics
    }

    private func started(_ http: HTTPTransport, flag: FeatureFlag, flagKey: String? = "phc_test",
                         consent: AnalyticsConsent = AnalyticsConsent(storage: InMemoryKeyValueStore()),
                         accounts: [String: Bool]? = [:]) -> Analytics {
        started(http, flags: [flag], flagKey: flagKey, consent: consent, accounts: accounts)
    }

    /// One ask, with the analytics that made it kept until the answer is in:
    /// the ask holds it weakly, as the app's own does.
    private func ask(_ http: HTTPTransport, flag: FeatureFlag) async {
        let analytics = started(http, flag: flag)
        await analytics.refreshFlags()?.value
        withExtendedLifetime(analytics) {}
    }

    private func answering(_ body: String, status: Int = 200) -> FakeHTTP {
        let http = FakeHTTP()
        http.on(route) { _ in (status, Data(body.utf8)) }
        return http
    }

    private func migration() -> FeatureFlag { FeatureFlag(key: FeatureFlag.migrationNoteKey) }
    /// A second flag, the app's own being one: several are asked together.
    private func other() -> FeatureFlag { FeatureFlag(key: "other-flag") }

    private func on(_ enabled: Bool, other: Bool? = nil) -> String {
        let otherFlag = other.map { #","other-flag":{"key":"other-flag","enabled":\#($0),"variant":null}"# } ?? ""
        return #"{"flags":{"direct-connection-migration-note":{"key":"direct-connection-migration-note","enabled":\#(enabled),"variant":null}\#(otherFlag)},"errorsWhileComputingFlags":false}"#
    }

    /// The flag on for this install shows the card. PostHog is asked with
    /// the id analytics sends, never an account's, and nothing else.
    func testFlagOnShowsTheCardAndIsAskedForTheInstall() async throws {
        let flag = migration()
        let http = answering(on(true))
        let analytics = started(http, flag: flag, accounts: nil)
        XCTAssertFalse(flag.isOn(optedOut: false), "shown before PostHog answered")
        analytics.consent.settle([:], since: analytics.consent.revisions)
        await analytics.refreshFlags()?.value
        XCTAssertTrue(flag.isOn(optedOut: false))
        XCTAssertFalse(flag.isOn(optedOut: true), "an account that opted out never sees it")

        let request = try XCTUnwrap(http.requests(route).first)
        XCTAssertEqual(http.requests(route).count, 1, "asked once, as consent allowed it")
        XCTAssertEqual(request.url.host, "us.i.posthog.com")
        XCTAssertEqual(request.query("v"), "2")
        let body = try request.jsonBody([String: JSONValue].self)
        let install = try await XCTUnwrap(analytics.engine).installID
        XCTAssertEqual(body["api_key"], .string("phc_test"))
        XCTAssertEqual(body["distinct_id"], install.map(JSONValue.string))
        XCTAssertEqual(body["flag_keys_to_evaluate"], .array([.string("direct-connection-migration-note")]))
        XCTAssertEqual(Set(body.keys), ["api_key", "distinct_id", "flag_keys_to_evaluate"])
    }

    /// Flags go in one request, and each takes its own answer.
    func testSeveralFlagsAreAskedInOneRequest() async throws {
        let note = migration(), offer = other()
        let http = answering(on(false, other: true))
        let analytics = started(http, flags: [note, offer])
        await analytics.refreshFlags()?.value
        XCTAssertFalse(note.isOn(optedOut: false))
        XCTAssertTrue(offer.isOn(optedOut: false))
        XCTAssertEqual(http.requests(route).count, 1)
        let body = try XCTUnwrap(http.requests(route).first).jsonBody([String: JSONValue].self)
        XCTAssertEqual(body["flag_keys_to_evaluate"], .array([.string("direct-connection-migration-note"), .string("other-flag")]))
        XCTAssertEqual(FeatureFlag.all.map(\.key), ["direct-connection-migration-note", "mobile-cloud-desktop-first"])
    }

    /// Coming back to the app asks again; an ask on its way is the one
    /// returned, never a second.
    func testComingBackAsksAgainOneAtATime() async {
        let flag = other()
        let http = answering(on(false, other: true))
        let analytics = started(http, flag: flag)
        let first = analytics.refreshFlags()
        XCTAssertNotNil(first)
        await first?.value
        XCTAssertEqual(http.requests(route).count, 1)
        analytics.appBecameActive()
        await analytics.refreshFlags()?.value
        XCTAssertEqual(http.requests(route).count, 2)
        XCTAssertTrue(flag.isOn(optedOut: false))
    }

    /// A multivariate flag's v2 answer keeps its variant: both variants are
    /// enabled, so the variant is what tells them apart. Off (a draft
    /// experiment) has none.
    func testAVariantIsKept() async {
        let flag = FeatureFlag(key: FeatureFlag.cloudDesktopFirstKey)
        let body = { (enabled: Bool, variant: String) in
            #"{"flags":{"mobile-cloud-desktop-first":{"key":"mobile-cloud-desktop-first","enabled":\#(enabled),"variant":\#(variant)}},"errorsWhileComputingFlags":false}"#
        }
        await ask(answering(body(true, #""test""#)), flag: flag)
        XCTAssertEqual(flag.answer, .variant("test"))
        XCTAssertEqual(flag.variant(optedOut: false), "test")
        await ask(answering(body(true, #""control""#)), flag: flag)
        XCTAssertEqual(flag.variant(optedOut: false), "control")
        await ask(answering(body(false, "null")), flag: flag)
        XCTAssertEqual(flag.answer, .off)
        XCTAssertNil(flag.variant(optedOut: false))
    }

    /// Off, or missing from a whole answer, hides the card, a yes before
    /// included.
    func testFlagOffHidesTheCard() async {
        let flag = migration()
        flag.store(.on)
        await ask(answering(on(false)), flag: flag)
        XCTAssertFalse(flag.isOn(optedOut: false))
        flag.store(.on)
        await ask(answering(#"{"flags":{},"errorsWhileComputingFlags":false}"#), flag: flag)
        XCTAssertFalse(flag.isOn(optedOut: false))
    }

    /// Unknown stays hidden; a failure, a refusal or a flag PostHog
    /// couldn't compute keeps the last answer.
    func testFailuresKeepTheLastAnswer() async {
        let flag = migration()
        let failing = FakeHTTP()
        failing.on(route) { _ in throw URLError(.notConnectedToInternet) }
        await ask(failing, flag: flag)
        XCTAssertEqual(failing.requests(route).count, 1)
        XCTAssertNil(flag.answer)

        flag.store(.on)
        for transport in [failing, answering("{}", status: 500), answering("not json"), answering(#"{"flags":{},"errorsWhileComputingFlags":true}"#),
                          answering("", status: 302)] {
            let before = transport.requests(route).count
            await ask(transport, flag: flag)
            XCTAssertEqual(transport.requests(route).count, before + 1)
            XCTAssertEqual(flag.answer, .on)
        }
    }

    /// Nothing is asked before the accounts are read, for an account that
    /// opted out, or while anyone here has.
    func testOptedOutOrUnreadAsksNothing() async {
        let flag = migration()
        let http = answering(on(true))
        XCTAssertNil(started(http, flag: flag, accounts: nil).refreshFlags())
        XCTAssertFalse(flag.isOn(optedOut: false), "nothing counts before the accounts are read")
        XCTAssertNil(started(http, flag: flag, accounts: ["someone": true]).refreshFlags())
        XCTAssertNil(started(http, flag: flag, accounts: nil).refreshFlags(accountOptedOut: true))

        let consent = AnalyticsConsent(storage: InMemoryKeyValueStore())
        consent.setDeviceOptOut(true)
        let analytics = started(http, flag: flag, consent: consent)
        flag.store(.on)
        XCTAssertNil(analytics.refreshFlags())
        XCTAssertFalse(flag.isOn(optedOut: false))
        XCTAssertTrue(http.requests.isEmpty)
    }

    /// An opt-out drops the answer.
    func testAnOptOutDropsTheAnswer() async {
        let flag = other()
        let consent = AnalyticsConsent(storage: InMemoryKeyValueStore())
        let analytics = started(answering(on(false, other: true)), flag: flag, consent: consent)
        await analytics.refreshFlags()?.value
        XCTAssertTrue(flag.isOn(optedOut: false))
        consent.setDeviceOptOut(true)
        XCTAssertNil(flag.answer, "an opt-out drops the answer")
        XCTAssertFalse(flag.isOn(optedOut: false))
    }

    /// Opted out after the ask was made but before it went: nothing is
    /// sent, and opted back in, the next ask goes.
    func testAnOptOutBeforeTheAskGoesSendsNothing() async {
        let flag = migration()
        let http = answering(on(true))
        let consent = AnalyticsConsent(storage: InMemoryKeyValueStore())
        let analytics = started(http, flag: flag, consent: consent)
        let asking = analytics.refreshFlags()
        XCTAssertNotNil(asking)
        consent.setDeviceOptOut(true)
        await asking?.value
        XCTAssertTrue(http.requests.isEmpty)
        XCTAssertNil(flag.answer)

        consent.setDeviceOptOut(false)
        await analytics.settle()
        await analytics.refreshFlags()?.value
        XCTAssertEqual(http.requests(route).count, 1, "the dropped ask let go")
        XCTAssertEqual(flag.answer, .on)
    }

    /// An answer that comes back after an opt-out is dropped.
    func testAnAnswerAfterAnOptOutIsDropped() async {
        let flag = migration()
        let gated = GatedHTTP(status: 200, body: on(true))
        let consent = AnalyticsConsent(storage: InMemoryKeyValueStore())
        let analytics = started(gated, flag: flag, consent: consent)
        let asking = analytics.refreshFlags()
        await gated.started(1)
        consent.setDeviceOptOut(true)
        gated.release()
        await asking?.value
        XCTAssertNil(flag.answer)
        XCTAssertFalse(flag.isOn(optedOut: false))
    }

    /// A debug run, a test or a harness (no flag key), and a build without
    /// a destination, ask nothing; every flag stays off, as in a build
    /// without analytics at all.
    func testABuildThatMayNotAskKeepsTheFlagsOff() async {
        let flag = migration()
        let http = answering(on(true))
        XCTAssertNil(started(http, flag: flag, flagKey: nil).refreshFlags())
        let nothing = Analytics()
        nothing.flags = [flag]
        nothing.start(nil, consent: AnalyticsConsent(storage: InMemoryKeyValueStore()))
        XCTAssertNil(nothing.refreshFlags())
        XCTAssertTrue(http.requests.isEmpty)
        flag.store(.on)
        XCTAssertFalse(flag.isOn(optedOut: false))
        XCTAssertFalse(migration().isOn(optedOut: false), "nothing asks: a build without analytics")
    }

    /// PostHog's v1 answer, a variant name counting as on with that
    /// variant; and a key xtool left unexpanded is no key.
    func testTheOlderAnswerAndTheKey() {
        let keys = [FeatureFlag.migrationNoteKey, "other-flag"]
        func answer(_ body: String) -> [String: FeatureFlag.Answer]? { FeatureFlagAsk.answer(keys: keys, status: 200, body: Data(body.utf8)) }
        XCTAssertEqual(answer(#"{"featureFlags":{"direct-connection-migration-note":true}}"#),
                       ["direct-connection-migration-note": .on, "other-flag": .off])
        XCTAssertEqual(answer(#"{"featureFlags":{"other-flag":"test"}}"#),
                       ["direct-connection-migration-note": .off, "other-flag": .variant("test")])
        XCTAssertEqual(answer(#"{"featureFlags":{"direct-connection-migration-note":false,"other-flag":""}}"#),
                       ["direct-connection-migration-note": .off, "other-flag": .off])
        XCTAssertEqual(answer(#"{"featureFlags":{}}"#), ["direct-connection-migration-note": .off, "other-flag": .off])
        XCTAssertEqual(answer(#"{"flags":{"other-flag":{"enabled":true}},"errorsWhileComputingFlags":true}"#),
                       ["other-flag": .on], "the one PostHog couldn't compute keeps its last answer")
        XCTAssertNil(answer(#"{}"#))
        XCTAssertNil(Analytics.validKey("$(HAPPY_POSTHOG_API_KEY)"))
        XCTAssertNil(Analytics.validKey(" "))
        XCTAssertEqual(Analytics.validKey("phc_abc"), "phc_abc")
    }
}
