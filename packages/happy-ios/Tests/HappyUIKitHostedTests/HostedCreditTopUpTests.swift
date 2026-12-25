#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import SafariServices
import UIKit
import XCTest

private struct Tokens: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct NoSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A Happy Cloud server whose credits ran out, with no `payment` gate:
/// its onboarding is done. Nothing answers at its Stripe pages.
private actor CreditServer: AgentTransport {
    private(set) var asked: [String] = []
    private(set) var keys: [String] = []
    private var card = false
    private var available = 0
    private var state = "open"
    private var refusal: (status: Int, code: String)?
    private var broken = false
    private var capped = false
    private var topped = false

    func count(_ request: String) -> Int { asked.filter { $0 == request }.count }
    func link() { card = true }
    func give(_ minor: Int) { available = minor }
    func turn(_ state: String) {
        self.state = state
        if state == "paid" { available += 1000; card = true }
    }
    func refuse(_ status: Int, code: String) { refusal = (status, code) }
    func breakDown() { broken = true }
    func reachCap() { capped = true }

    private var account: String {
        let method = card ? #"{"type":"card","brand":"visa","last4":"4242","expMonth":4,"expYear":2030}"# : "null"
        let cap = capped ? #"{"limit":{"minor":20000,"currency":"usd"},"period":"month","remaining":{"minor":0,"currency":"usd"},"resetsAt":1798761600000}"# : "null"
        let pending = topped && state == "open" ? #"{"id":"t1","amount":{"minor":1000,"currency":"usd"},"createdAt":1}"# : ""
        return #"{"enabled":true,"mode":"test","currency":"usd","paymentMethod":\#(method),"balance":{"minor":\#(available),"currency":"usd"},"available":{"minor":\#(available),"currency":"usd"},"cap":\#(cap),"standing":{"hasPaymentMethod":\#(card),"paidUp":true,"hasCredit":\#(available > 0)},"pendingTopUps":[\#(pending)]}"#
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        let request = "\(method) \(path)"
        asked.append(request)
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, body: Data(text.utf8)) }
        if broken, path.hasPrefix("/v0/payments") { return ok("[]") }
        if let refusal, path.hasPrefix("/v0/payments") {
            return HTTP1Response(status: refusal.status, headers: ["content-type": "application/json"], body: Data(#"{"error":"No.","code":"\#(refusal.code)"}"#.utf8))
        }
        switch request {
        case "GET /v0/health": return ok(#"{"ready":true}"#)
        case "GET /v0/onboarding": return ok(#"{"finished":true,"completed":true,"blocking":[],"gates":[]}"#)
        case "GET /v0/payments": return ok(account)
        case "GET /v0/promotions/card-bonus":
            return ok(#"{"id":"card-bonus","title":"Card bonus","description":"","howTo":"","headline":"$10 to try everything","perks":[],"reward":{"credit":{"minor":1000,"currency":"usd"},"expiresInDays":30},"status":"available"}"#)
        case "POST /v0/payments/setup": return ok(#"{"url":"https://127.0.0.1:9/setup"}"#)
        case "POST /v0/payments/top-ups":
            topped = true
            keys.append(body.flatMap { try? JSONValue.decode($0) }?["idempotencyKey"]?.stringValue ?? "")
            let url = state == "open" ? #""https://127.0.0.1:9/pay""# : "null"
            return ok(#"{"topUp":{"id":"t1","amount":{"minor":1000,"currency":"usd"},"state":"\#(state)"},"url":\#(url)}"#)
        default: return ok("{}")
        }
    }
    func browserConnection() async throws -> any BrowserStream { throw BrowserError.unavailable }
    func close() {}
}

/// Add credit from a conversation the credits ran out in
/// (`CreditTopUpNavigationController`): only the server's word that this
/// very top-up was paid closes it.
@MainActor
final class HostedCreditTopUpTests: XCTestCase {
    private var window: UIWindow!
    private var screen: UIViewController!
    private var server: CreditServer!
    private var session: Session!
    /// Held here: the session keeps it weakly.
    private var context: AppContext!
    private var every = StripePageWatch.every
    private var confirms = OnboardingCreditViewController.confirmsFor

    override func setUp() async throws {
        try await super.setUp()
        every = StripePageWatch.every
        confirms = OnboardingCreditViewController.confirmsFor
        StripePageWatch.every = .milliseconds(100)
        screen = UIViewController()
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: screen)
        server = CreditServer()
        let server = server!, origin = HappyCloud.server(named: "acme"), method = HappyCloud.method(server: origin)
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/test",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: Tokens(), connector: NoSockets())
        await account.agentConnections.setForeground(false)
        await account.restore()
        let grant = OAuthGrant(refreshToken: "refresh", refreshUrl: method.refreshUrl, clientId: method.clientId, resource: method.resource, audience: origin + "/")
        let id = try await account.agentConnections.addServer(AgentOrigin(origin), signIn: .init(method: method, grant: grant, userId: "u1"),
                                                              access: .init(token: "t", expiresAt: .distantFuture), name: "Acme").id
        addTeardownBlock { @MainActor in Session.forget(id) }
        context = AppContext(account: account, variant: .preview, version: "test")
        session = try XCTUnwrap(Session.session(for: id, context: context))
    }

    override func tearDown() async throws {
        StripePageWatch.every = every
        OnboardingCreditViewController.confirmsFor = confirms
        window.rootViewController?.presentedViewController?.dismiss(animated: false)
        window.isHidden = true
        window = nil
        session = nil
        context = nil
        try await super.tearDown()
    }

    private func until(_ what: String, _ seconds: Double = 8, line: UInt = #line, _ condition: () async -> Bool) async throws {
        let deadline = ContinuousClock.now + .milliseconds(Int(TestTime.budget(seconds) * 1000))
        while ContinuousClock.now < deadline {
            if await condition() { return }
            try await Task.sleep(for: .milliseconds(20))
        }
        XCTFail("never: \(what)", line: line)
        throw CancellationError()
    }

    private var flow: CreditTopUpNavigationController? { screen.presentedViewController as? CreditTopUpNavigationController }
    private var credit: OnboardingCreditViewController? { flow?.topViewController as? OnboardingCreditViewController }
    private var page: SFSafariViewController? { flow?.presentedViewController as? SFSafariViewController }

    private func open() async throws {
        CreditTopUpNavigationController.open(session: session, from: screen)
        try await until("the top-up") { self.flow.map { !$0.isBeingPresented } ?? false }
    }

    private func openStripe(_ step: CloudStageViewController) async throws {
        step.primary.tapped()
        try await until("Stripe's page") { self.page.map { !$0.isBeingPresented } ?? false }
    }

    private func comeBack(_ how: String) { XCTAssertTrue(StripePageWatch.returned(URL(string: "happy://payments/\(how)?kind=top_up")!)) }

    func testACardOnFileGoesStraightToTheTopUpAndAPaidOneCloses() async throws {
        await server.link()
        try await open()
        let step = try XCTUnwrap(credit)
        XCTAssertEqual(step.payment.amounts, [500, 1000, 2000])
        XCTAssertNotEqual(step.navigationItem.rightBarButtonItem?.title, "Skip")
        try await openStripe(step)
        await server.turn("paid")
        comeBack("done")
        try await until("back on the conversation") { self.screen.presentedViewController == nil }
        XCTAssertEqual(session.payments?.hasCredit, true)
    }

    /// Paid by Stripe's page, unknown to the server: nothing says it was added.
    func testAPendingPaymentStaysUntilTheServerConfirmsIt() async throws {
        OnboardingCreditViewController.confirmsFor = .milliseconds(600)
        await server.link()
        try await open()
        let step = try XCTUnwrap(credit)
        try await openStripe(step)
        comeBack("done")
        try await until("confirming") { step.toast.message == Strings.Credit.confirming }
        XCTAssertTrue(step.primary.isLoading, "nothing to pay twice")
        try await until("unconfirmed") { step.toast.message == Strings.Credit.unconfirmed }
        XCTAssertNotNil(flow)
        // Credit from elsewhere isn't this payment.
        await server.give(500)
        await step.checkBack()
        XCTAssertNotNil(flow)
        XCTAssertFalse(flow?.isBeingDismissed ?? true)
        await server.turn("paid")
        await step.checkBack()
        try await until("closed once confirmed") { self.screen.presentedViewController == nil }
    }

    func testCancelingLeavesTheTopUpReadyToOpenAgain() async throws {
        await server.link()
        try await open()
        let step = try XCTUnwrap(credit)
        for time in 1...2 {
            try await openStripe(step)
            comeBack("canceled")
            try await until("the step again, time \(time)") { self.page == nil && !step.primary.isLoading }
            XCTAssertNotNil(flow)
            XCTAssertNotEqual(step.toast.message, Strings.Credit.confirming)
        }
        let keys = await server.keys
        XCTAssertEqual(Set(keys).count, 1, "the same top-up, not a second one")
    }

    func testAnEndedTopUpIsFollowedByANewOne() async throws {
        await server.link()
        try await open()
        let step = try XCTUnwrap(credit)
        await server.turn("ended")
        step.primary.tapped()
        try await until("said so") { step.toast.message == Strings.CloudOnboarding.creditFailed && !step.primary.isLoading }
        await server.turn("open")
        try await openStripe(step)
        let keys = await server.keys
        XCTAssertEqual(Set([keys.first, keys.last]).count, 2, "a key of its own")
    }

    /// Whoever ran out has had the welcome credit: the amounts at once,
    /// with the card bonus there to be had and known from onboarding, and
    /// neither asked for nor mentioned.
    func testWithoutACardTheAmountsComeAtOnceAndNoPromotion() async throws {
        try await open()
        let step = try XCTUnwrap(credit)
        XCTAssertEqual(session.payments?.hasPaymentMethod, false)
        XCTAssertEqual(step.payment.amounts, [500, 1000, 2000])
        func words(_ view: UIView) -> [String] {
            view.isHidden ? [] : [view.accessibilityLabel, (view as? UILabel)?.text, (view as? StyledLabel)?.string].compactMap { $0 } + view.subviews.flatMap(words)
        }
        let shown = words(step.view)
        XCTAssertTrue(shown.contains("$10"), "\(shown)")
        for text in shown { for word in ["bonus", "free", "promotion", "to try everything", "Image generation"] {
            XCTAssertFalse(text.localizedCaseInsensitiveContains(word), text)
        } }
        XCTAssertFalse(step.view.subviews.contains { $0 is OnboardingPerksView })
        try await openStripe(step)
        await server.turn("paid")
        comeBack("done")
        try await until("back on the conversation") { self.screen.presentedViewController == nil }
        let promotions = await server.count("GET /v0/promotions/card-bonus")
        let setups = await server.count("POST /v0/payments/setup")
        XCTAssertEqual(promotions, 0)
        XCTAssertEqual(setups, 0)
    }

    /// Someone else paid meanwhile: nothing to pay for.
    func testATeamWithCreditByNowIsNotAskedToPay() async throws {
        await server.give(1000)
        CreditTopUpNavigationController.open(session: session, from: screen)
        try await until("the account read") { self.session.payments?.hasCredit == true }
        try await Task.sleep(for: .milliseconds(300))
        XCTAssertNil(screen.presentedViewController)
    }

    /// Out of credit and at the cap, read only as Add credit is tapped.
    func testATeamAtItsCapIsNotAskedToPay() async throws {
        await server.reachCap()
        var needless = 0
        CreditTopUpNavigationController.open(session: session, from: screen) { needless += 1 }
        try await until("the card told") { needless == 1 }
        XCTAssertEqual(session.payments?.hasCredit, false)
        XCTAssertNil(screen.presentedViewController)
        let topUps = await server.count("POST /v0/payments/top-ups")
        XCTAssertEqual(topUps, 0)
    }

    func testAnErrorWithNoWordsOfItsOwnIsStillSaid() async throws {
        await server.breakDown()
        CreditTopUpNavigationController.open(session: session, from: screen)
        try await until("an alert") { self.screen.presentedViewController is UIAlertController }
        XCTAssertEqual((screen.presentedViewController as? UIAlertController)?.message, Strings.CloudOnboarding.creditFailed)
    }

    func testPaymentsUnavailableSaysSoAndLeavesTheConversation() async throws {
        await server.refuse(503, code: "payments_unavailable")
        CreditTopUpNavigationController.open(session: session, from: screen)
        try await until("an alert") { self.screen.presentedViewController is UIAlertController }
        XCTAssertEqual((screen.presentedViewController as? UIAlertController)?.message, Strings.CloudOnboarding.creditUnavailable(skippable: false))
    }

    /// Down between opening the step and paying.
    func testPaymentsUnavailableOnTheStepSaysSo() async throws {
        await server.link()
        try await open()
        let step = try XCTUnwrap(credit)
        await server.refuse(503, code: "payments_unavailable")
        step.primary.tapped()
        try await until("said so") { step.toast.message == Strings.CloudOnboarding.creditUnavailable(skippable: false) }
        XCTAssertNil(page)
        XCTAssertNotNil(flow)
    }

    func testARefusedPersonIsToldToAskAnOwner() async throws {
        await server.refuse(403, code: "forbidden")
        CreditTopUpNavigationController.open(session: session, from: screen)
        try await until("an alert") { self.screen.presentedViewController is UIAlertController }
        XCTAssertEqual((screen.presentedViewController as? UIAlertController)?.title, Strings.Credit.add)
        XCTAssertEqual((screen.presentedViewController as? UIAlertController)?.message, Strings.Credit.askOwner)
    }
}
#endif
