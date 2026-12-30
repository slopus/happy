import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// A Happy Cloud server as the contract has it (`/v0/store-subscriptions`),
/// for one Happy account.
private actor LinkServer: AgentTransport {
    /// `capabilities.storeSubscriptions` as health carries it; nil leaves it out.
    var capability: String? = #"{"apple":true,"google":true}"#
    var refusal: (status: Int, code: String)?
    var offline = false
    var servers = [("s1", "Studio")]
    var target: String?
    var status = "active"
    var provider = "apple"
    private(set) var asked: [String] = []
    private(set) var bodies: [JSONValue] = []
    /// Holds the next request to this path until `release`.
    private var holding: String?
    private var held: CheckedContinuation<Void, Never>?
    var isHolding: Bool { held != nil }

    func set(capability: String?) { self.capability = capability }
    func set(refusal: (Int, String)?) { self.refusal = refusal.map { (status: $0.0, code: $0.1) } }
    func set(offline: Bool) { self.offline = offline }
    func set(servers: [(String, String)], target: String? = nil) { self.servers = servers; self.target = target }
    func set(status: String) { self.status = status }
    func set(provider: String) { self.provider = provider }
    func hold(_ path: String) { holding = path }
    func release() { holding = nil; held?.resume(); held = nil }
    var links: Int { asked.filter { $0 == "POST /v0/store-subscriptions/link" }.count }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        asked.append("\(method) \(path)")
        if path == holding { await withCheckedContinuation { held = $0 } }
        if offline { throw URLError(.notConnectedToInternet) }
        func ok(_ json: String) -> HTTP1Response { .init(status: 200, body: Data(json.utf8)) }
        if path == "/v0/health" {
            return ok(capability.map { #"{"ready":true,"capabilities":{"storeSubscriptions":\#($0)}}"# } ?? #"{"ready":true,"capabilities":{"search":true}}"#)
        }
        let json = body.flatMap { try? JSONValue.decode($0) }
        if let json { bodies.append(json) }
        // A purchase refused is not in the account's list.
        if method == "GET", let refusal, refusal.status < 500 { return ok(#"{"subscriptions":[],"servers":[]}"#) }
        if let refusal { return .init(status: refusal.status, body: Data(#"{"error":"No.","code":"\#(refusal.code)"}"#.utf8)) }
        if method == "PUT" {
            guard let id = json?["serverId"]?.stringValue, servers.contains(where: { $0.0 == id }) else { return .init(status: 404, body: Data(#"{"error":"No.","code":"not_found"}"#.utf8)) }
            target = id
        }
        let serverId = servers.count == 1 ? servers[0].0 : target
        let subscription = #"{"id":"sub1","provider":"\#(provider)","status":"\#(status)","serverId":\#(serverId.map { "\"\($0)\"" } ?? "null"),"needsServer":\#(serverId == nil),"paidThrough":1800000000000,"credits":{"minor":2000,"currency":"usd"}}"#
        let list = servers.map { #"{"id":"\#($0.0)","name":"\#($0.1)","current":false}"# }.joined(separator: ",")
        return ok(method == "GET" ? #"{"subscriptions":[\#(subscription)],"servers":[\#(list)]}"# : #"{"subscription":\#(subscription),"servers":[\#(list)]}"#)
    }
    func stream(path: String, credential: String, headers: [String: String]) throws -> HTTP1Stream { throw AgentClientError.invalidResponse }
    func reset() {}
    func close() {}
}

@MainActor
private final class FakeLinkServers: SubscriptionLinkServers {
    var list: [SubscriptionLinkServer]? = [SubscriptionLinkServer(id: "a", account: "steve")]
    let cloud: [String: LinkServer] = ["a": LinkServer(), "b": LinkServer(), "c": LinkServer()]
    var linkServers: [SubscriptionLinkServer]? { list }
    var linkAccount: String? { list?.first?.account }
    func withLinkClient<T: Sendable>(for id: String, _ body: @Sendable (AgentClient) async throws -> T) async throws -> T {
        try await body(AgentClient(transport: cloud[id]!, token: "t", signsIn: true, cluster: true))
    }
}

/// The subscription's link to a Happy account (`SubscriptionLink`), the App
/// Store and Happy Cloud faked.
@MainActor
final class SubscriptionLinkTests: XCTestCase {
    private let defaults = InMemoryKeyValueStore()
    private let store = FakeStore()
    private let servers = FakeLinkServers()
    private var a: LinkServer { servers.cloud["a"]! }
    private var b: LinkServer { servers.cloud["b"]! }
    private let post = "POST /v0/store-subscriptions/link", health = "GET /v0/health", list = "GET /v0/store-subscriptions"

    override func setUp() async throws {
        store.entitlementList = [transaction("t1")]
    }

    private nonisolated func transaction(_ id: String, product: String = "happy_monthly") -> StoreTransaction {
        StoreTransaction(id: id, originalID: "t1", productID: product, jws: "signed.\(id)", token: UUID())
    }

    /// The app, launched.
    private func launch() async -> SubscriptionLink {
        let link = SubscriptionLink(store: store, defaults: defaults)
        link.servers = servers
        link.launch()
        await link.idle()
        return link
    }

    private func again(_ link: SubscriptionLink) async {
        link.run()
        await link.idle()
    }

    private func asked(_ id: String = "a") async -> [String] { await servers.cloud[id]!.asked }

    private func until(_ what: String, line: UInt = #line, _ check: () async -> Bool) async {
        for _ in 0..<1000 {
            if await check() { return }
            try? await Task.sleep(for: .milliseconds(3))
        }
        XCTFail("never: \(what)", line: line)
    }

    private func target(_ link: SubscriptionLink) -> String? {
        guard case .linked(let linked)? = link.state else { return nil }
        return linked.target?.name
    }

    func testOneServerIsLinkedOnceAndSaysWhere() async {
        let link = await launch()
        var asked = await asked()
        XCTAssertEqual(asked, [health, post])
        let body = await a.bodies.first
        XCTAssertEqual(body, ["provider": "apple", "signedTransaction": "signed.t1"])
        XCTAssertEqual(target(link), "Studio")
        XCTAssertNil(link.choice, "one server is no choice")
        XCTAssertNil(link.prompt)
        // The foreground, and the next launch, ask nothing.
        await again(link)
        _ = await launch()
        asked = await self.asked()
        XCTAssertEqual(asked.count, 2)
    }

    func testNothingInTheStoreAsksNothing() async {
        store.entitlementList = []
        let link = await launch()
        let asked = await asked()
        XCTAssertEqual(asked, [])
        XCTAssertNil(link.state)
    }

    /// A purchase the store doesn't sell monthly is never shown to a server.
    func testAnotherPurchaseIsNotSent() async {
        store.entitlementList = [transaction("old", product: "happy_lifetime")]
        _ = await launch()
        let asked = await asked()
        XCTAssertEqual(asked, [])
    }

    func testAMissingOrFalseCapabilitySendsNothingUntilItIsTrue() async {
        await a.set(capability: nil)
        let link = await launch()
        await a.set(capability: #"{"apple":false,"google":true}"#)
        await again(link)
        var asked = await asked()
        XCTAssertEqual(asked, [health, health])
        XCTAssertNil(link.state)
        XCTAssertNil(link.prompt)
        // The server's keys came while the app ran.
        await a.set(capability: #"{"apple":true}"#)
        await again(link)
        asked = await self.asked()
        XCTAssertEqual(asked, [health, health, health, post])
        XCTAssertEqual(target(link), "Studio")
    }

    /// Signed out, or the servers not read yet: nothing. Signing in sends.
    func testSignedOutSendsNothingAndASignInSends() async {
        servers.list = nil
        let link = await launch()
        servers.list = []
        link.serversChanged()
        await link.idle()
        var asked = await asked()
        XCTAssertEqual(asked, [])
        servers.list = [SubscriptionLinkServer(id: "a", account: "steve")]
        link.serversChanged()
        // A change that is no sign-in (a status, a name) is no attempt.
        link.serversChanged()
        await link.idle()
        link.serversChanged()
        await link.idle()
        asked = await self.asked()
        XCTAssertEqual(asked, [health, post])
    }

    func testSeveralServersSendThroughOneAndAsk() async throws {
        servers.list = [SubscriptionLinkServer(id: "a", account: "steve"), SubscriptionLinkServer(id: "b", account: "steve")]
        await a.set(servers: [("s1", "Studio"), ("s2", "Lab")])
        await b.set(servers: [("s1", "Studio"), ("s2", "Lab")])
        let link = await launch()
        let other = await asked("b")
        XCTAssertEqual(other, [], "sent through both of one account's servers")
        XCTAssertNil(target(link))
        let choice = try XCTUnwrap(link.prompt)
        XCTAssertEqual(choice.linked.servers.map(\.name), ["Studio", "Lab"])
        // Asked once; Support Happy still offers it.
        link.prompted(choice)
        XCTAssertNil(link.prompt)
        XCTAssertEqual(link.choice, choice)
        let saved = await link.choose("s2", in: choice)
        XCTAssertTrue(saved)
        XCTAssertEqual(target(link), "Lab")
        // It can be changed later.
        let later = try XCTUnwrap(link.choice)
        let changed = await link.choose("s1", in: later)
        XCTAssertTrue(changed)
        XCTAssertEqual(target(link), "Studio")
        let puts = await a.asked.filter { $0 == "PUT /v0/store-subscriptions/sub1" }.count
        XCTAssertEqual(puts, 2)
        let links = await a.links
        XCTAssertEqual(links, 1)
    }

    /// The app was closed before the picker could open: it doesn't open by
    /// itself any more, and Support Happy still has the choice.
    func testAfterARestartOnlySupportHappyAsks() async throws {
        await a.set(servers: [("s1", "Studio"), ("s2", "Lab")])
        let link = await launch()
        XCTAssertNotNil(link.prompt)
        let next = await launch()
        XCTAssertNil(next.prompt)
        next.refresh()
        await next.idle()
        XCTAssertEqual(next.choice?.linked.servers.map(\.name), ["Studio", "Lab"])
        XCTAssertNil(next.prompt, "Support Happy opened the picker by itself")
        let asked = await asked()
        XCTAssertEqual(asked, [health, post, health, list])
    }

    /// Support Happy reads the list, the purchase unsent or not there at
    /// all, and never sends it.
    func testSupportHappyReadsAndNeverSends() async {
        await a.set(refusal: (503, "store_unavailable"))
        let link = await launch()
        await a.set(refusal: nil)
        link.refresh()
        await link.idle()
        XCTAssertEqual(target(link), "Studio")
        var links = await a.links
        XCTAssertEqual(links, 1)
        store.entitlementList = []
        let next = await launch()
        next.refresh()
        await next.idle()
        XCTAssertEqual(target(next), "Studio")
        links = await a.links
        XCTAssertEqual(links, 1)
    }

    /// A Play subscription, and one that promises nothing more, aren't said.
    func testOnlyAnAppStoreSubscriptionThatGoesOnIsSaid() async {
        await a.set(provider: "google")
        let link = await launch()
        link.refresh()
        await link.idle()
        XCTAssertNil(link.state)
        await a.set(provider: "apple")
        for (status, said) in [("active", true), ("grace", true), ("non_renewing", false), ("ended", false), ("new", false)] {
            await a.set(status: status)
            link.refresh()
            await link.idle()
            XCTAssertEqual(link.state != nil, said, status)
        }
        // Paid months wait for a server, whatever the status.
        await a.set(servers: [("s1", "Studio"), ("s2", "Lab")])
        await a.set(status: "ended")
        link.refresh()
        await link.idle()
        XCTAssertNotNil(link.choice)
    }

    func testAChosenServerThatIsGoneIsReadAgain() async throws {
        await a.set(servers: [("s1", "Studio"), ("s2", "Lab")])
        let link = await launch()
        let choice = try XCTUnwrap(link.choice)
        await a.set(servers: [("s1", "Studio"), ("s3", "Annex")])
        let saved = await link.choose("s2", in: choice)
        XCTAssertFalse(saved)
        XCTAssertEqual(link.choice?.linked.servers.map(\.name), ["Studio", "Annex"])
    }

    func testLinkedElsewhereIsSaidQuietlyAndNotSentAgain() async {
        await a.set(refusal: (409, "linked_elsewhere"))
        let link = await launch()
        XCTAssertEqual(link.state, .elsewhere)
        XCTAssertNil(link.prompt)
        await again(link)
        let next = await launch()
        let links = await a.links
        XCTAssertEqual(links, 1)
        // Said again only once Support Happy opens and the server still takes them.
        XCTAssertNil(next.state)
        next.refresh()
        await next.idle()
        XCTAssertEqual(next.state, .elsewhere)
        await a.set(capability: nil)
        next.refresh()
        await next.idle()
        XCTAssertNil(next.state)
    }

    func testAnIneligibleOneShowsNothingAndIsNotSentAgain() async {
        for code in ["not_eligible", "invalid_receipt"] {
            store.entitlementList = [transaction(code)]
            await a.set(refusal: (422, code))
            let link = await launch()
            XCTAssertNil(link.state)
            let before = await a.links
            await again(link)
            let after = await a.links
            XCTAssertEqual(after, before, code)
        }
        let links = await a.links
        XCTAssertEqual(links, 2)
    }

    func testAnUnavailableStoreAndNoNetworkWaitForTheNextTrigger() async {
        await a.set(refusal: (503, "store_unavailable"))
        let link = await launch()
        XCTAssertNil(link.state)
        var links = await a.links
        XCTAssertEqual(links, 1)
        await a.set(offline: true)
        await again(link)
        XCTAssertNil(link.state)
        // Nothing tries by itself.
        try? await Task.sleep(for: .milliseconds(100))
        links = await a.links
        XCTAssertEqual(links, 1, "sent with health out of reach, or on a timer")
        await a.set(offline: false)
        await a.set(refusal: nil)
        await again(link)
        XCTAssertEqual(target(link), "Studio")
        links = await a.links
        XCTAssertEqual(links, 2)
    }

    func testARenewalIsSent() async {
        let link = await launch()
        store.entitlementList = [transaction("t2")]
        await again(link)
        let sent = await a.bodies.compactMap { $0["signedTransaction"]?.stringValue }
        XCTAssertEqual(sent, ["signed.t1", "signed.t2"])
    }

    /// Only the account in front is sent it; the other has its turn when it
    /// is opened, and is told it is taken.
    func testTwoAccountsAreEachSentOnceWhenInFront() async {
        servers.list = [SubscriptionLinkServer(id: "b", account: "kirill"), SubscriptionLinkServer(id: "a", account: "steve")]
        await a.set(refusal: (409, "linked_elsewhere"))
        let link = await launch()
        XCTAssertEqual(target(link), "Studio")
        var asked = await asked()
        XCTAssertEqual(asked, [])
        var heard = 0
        let observation = link.observe { heard += 1 }
        servers.list?.reverse()
        link.serversChanged()
        XCTAssertNil(link.state, "the page shows another account's")
        XCTAssertEqual(heard, 1)
        await link.idle()
        XCTAssertEqual(link.state, .elsewhere)
        servers.list?.reverse()
        link.serversChanged()
        await link.idle()
        XCTAssertEqual(target(link), "Studio")
        asked = await self.asked()
        let first = await b.links
        XCTAssertEqual(asked, [health, post])
        XCTAssertEqual(first, 1)
        observation.invalidate()
    }

    /// The account in front can't be reached: the other isn't given its subscription.
    func testAnotherAccountIsNeverUsedInPlaceOfTheOneInFront() async {
        servers.list = [SubscriptionLinkServer(id: "b", account: "kirill"), SubscriptionLinkServer(id: "a", account: "steve")]
        for off in [{ await self.b.set(offline: true) }, { await self.b.set(offline: false); await self.b.set(capability: nil) }] {
            await off()
            _ = await launch()
        }
        let asked = await asked()
        XCTAssertEqual(asked, [])
    }

    /// Another account comes to the front while one's request is out: the
    /// answer stays that one's.
    func testASwitchDuringTheRequestKeepsTheAnswerWithItsAccount() async throws {
        await a.set(servers: [("s1", "Studio"), ("s2", "Lab")])
        await a.hold("/v0/store-subscriptions/link")
        let link = SubscriptionLink(store: store, defaults: defaults)
        link.servers = servers
        link.launch()
        await until("sent") { await a.isHolding }
        await b.set(refusal: (409, "linked_elsewhere"))
        servers.list = [SubscriptionLinkServer(id: "b", account: "kirill"), SubscriptionLinkServer(id: "a", account: "steve")]
        link.serversChanged()
        XCTAssertNil(link.state)
        await a.release()
        await link.idle()
        XCTAssertEqual(link.state, .elsewhere)
        XCTAssertNil(link.prompt, "asked the account in front about another's servers")
        servers.list?.reverse()
        link.serversChanged()
        XCTAssertNotNil(link.prompt)
    }

    /// Signed out while health is read: the transaction isn't sent. While
    /// it is being sent: the answer is dropped, and a new sign-in sends again.
    func testASignOutDuringTheRequestDropsIt() async {
        await a.hold("/v0/health")
        let link = SubscriptionLink(store: store, defaults: defaults)
        link.servers = servers
        link.launch()
        await until("asked") { await a.isHolding }
        servers.list = []
        link.serversChanged()
        await a.release()
        await link.idle()
        var links = await a.links
        XCTAssertEqual(links, 0)

        await a.hold("/v0/store-subscriptions/link")
        servers.list = [SubscriptionLinkServer(id: "a", account: "steve", signIn: UUID())]
        link.serversChanged()
        await until("sent") { await a.isHolding }
        servers.list = [SubscriptionLinkServer(id: "a", account: "steve", signIn: UUID())]
        await a.release()
        await link.idle()
        XCTAssertNil(link.state)
        link.serversChanged()
        await link.idle()
        XCTAssertEqual(target(link), "Studio")
        links = await a.links
        XCTAssertEqual(links, 2)
    }

    /// The preview app has `pro` with no store: nothing to link.
    func testThePreviewBuildSendsNothing() async {
        let link = SubscriptionLink(store: nil, defaults: defaults)
        link.servers = servers
        link.launch()
        link.run()
        link.refresh()
        await link.idle()
        let asked = await asked()
        XCTAssertEqual(asked, [])
        XCTAssertNil(link.state)
    }

    /// Neither the signed transaction nor whose it is stays on the phone.
    func testWhatIsKeptHoldsNoTransactionOrAccount() async throws {
        await a.set(servers: [("s1", "Studio"), ("s2", "Lab")])
        _ = await launch()
        let kept = try XCTUnwrap(defaults.string(forKey: "subscription.links"))
        for secret in ["signed.", "t1", "steve"] { XCTAssertFalse(kept.contains(secret), secret) }
    }

    /// Linking reads the store and leaves the purchase to `Subscription`.
    func testNothingIsFinishedOrBought() async {
        store.unfinishedList = [transaction("t1")]
        _ = await launch()
        XCTAssertEqual(store.finished, [])
        XCTAssertEqual(store.unfinishedList.count, 1)
        XCTAssertFalse(store.synced)
    }

    /// Of everything signed in to, only Happy Cloud servers are a way: not
    /// a self-hosted one, a paired computer, or a server that ended its
    /// session. An account's servers are one account's.
    func testOnlyHappyCloudServersAreAWay() async throws {
        let transports = Recorder()
        let connections = AgentConnections(credentials: InMemoryAgentConnectionCredentialStore(), directory: nil, makeTransport: { transports.make($0) })
        await connections.setForeground(false)
        XCTAssertNil(connections.linkServers, "a way before they are read")
        func add(_ origin: String, account: String?, user: String = "u1") async throws -> String {
            var record = ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(refreshToken: "r", refreshUrl: HappyCloud.api + "/token", clientId: "happy"), userId: user)
            record.membership = account.map { CloudMembership(accountID: $0, serverID: origin) }
            return try await connections.addServer(try AgentOrigin(origin), signIn: record, access: OAuthAccess(token: "a", expiresAt: nil), name: origin).id
        }
        let first = try await add(HappyCloud.server(named: "acme"), account: "one")
        let second = try await add(HappyCloud.server(named: "globex"), account: "one")
        let hosted = try await add("https://happy.acme.example", account: nil)
        let paired = try await connections.add(JSONDecoder().decode(AgentConnectionCredentials.self, from: Data(#"{"address":"mac","port":1,"deviceID":"d","deviceToken":"t"}"#.utf8)), name: "Mac").id
        let ways = try XCTUnwrap(connections.linkServers)
        XCTAssertEqual(Set(ways.map(\.id)), [first, second])
        XCTAssertEqual(Set(ways.map(\.account)).count, 1)
        try await connections.select(second)
        XCTAssertEqual(connections.linkServers?.first?.id, second, "the open one isn't first")
        XCTAssertEqual(connections.linkAccount, ways.first?.account)

        // With something else open, the only account there is, and none of several.
        for other in [hosted, paired] {
            try await connections.select(other)
            XCTAssertEqual(connections.linkAccount, ways.first?.account)
        }
        let third = try await add(HappyCloud.server(named: "initech"), account: "two")
        try await connections.select(paired)
        XCTAssertNil(connections.linkAccount)
        try await connections.select(third)
        XCTAssertEqual(connections.linkAccount, "account:two")
        // The open one can't be asked: not another in its place.
        connections.refused(third, .banned)
        XCTAssertNil(connections.linkAccount)

        let before = transports.asked
        for id in [hosted, paired] {
            do {
                try await connections.withLinkClient(for: id) { _ = try await $0.linkStoreSubscription(signedTransaction: "signed") }
                XCTFail("sent to \(id)")
            } catch { XCTAssertEqual(error as? AgentClientError, .revoked) }
        }
        XCTAssertEqual(transports.asked, before)
        connections.refused(first, .banned)
        await connections.sessionEnded(second)
        XCTAssertEqual(connections.linkServers, [])
    }
}

/// Counts what is asked of any server; answers nothing.
private final class Recorder: @unchecked Sendable {
    private let lock = NSLock()
    private var links = 0
    var asked: Int { lock.withLock { links } }

    func make(_ credentials: AgentConnectionCredentials) -> any AgentTransport { Transport(recorder: self) }

    private struct Transport: AgentTransport {
        let recorder: Recorder
        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            if path.contains("store-subscriptions") { recorder.lock.withLock { recorder.links += 1 } }
            throw URLError(.notConnectedToInternet)
        }
        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.notConnectedToInternet) }
        func reset() async {}
        func close() async {}
    }
}
