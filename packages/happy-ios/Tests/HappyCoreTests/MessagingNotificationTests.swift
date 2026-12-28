import Foundation
import HappyWire
import XCTest
@testable import HappyCore

final class MessagingNotificationTests: XCTestCase {
    func testRelayAndNativeTapsRequireMatchingCloudSignIn() throws {
        let instance = "k3x9q2m7p0a4b8c1d5e6f7g2"
        let data = ["kind": "happy.cloud.messaging.v1", "instanceId": instance, "userId": "me", "channelId": "c-1", "messageId": "m", "seq": "11"]
        let relay: [AnyHashable: Any] = ["aps": ["alert": "Hello"], "body": data]
        let target = try XCTUnwrap(NotificationRouting.messagingTarget(userInfo: relay))
        XCTAssertEqual(target.channelId, "c-1")
        XCTAssertEqual(NotificationRouting.tap(userInfo: relay, isRemote: true), .channel(target))
        var native: [AnyHashable: Any] = data
        native["aps"] = ["alert": "Hello"]
        XCTAssertEqual(NotificationRouting.tap(userInfo: native, isRemote: true), .channel(target))
        var account = AgentConnection(id: "signed-in", name: "Team")
        account.instanceId = instance
        func selected(_ member: String) -> String? { target.connection(in: [account], userId: { _ in member }, open: account.id) }
        XCTAssertNil(selected("me"))
        account.server = HappyCloud.server(named: "team")
        XCTAssertNil(selected("someone-else"))
        XCTAssertEqual(selected("me"), account.id)
        account.revoked = true
        XCTAssertNil(selected("me"))
        account.revoked = false
        account.instanceId = "another"
        XCTAssertNil(selected("me"))

        var bad = data
        bad["channelId"] = "../channel"
        bad["sessionId"] = "unrelated"
        XCTAssertEqual(NotificationRouting.tap(userInfo: ["body": bad], isRemote: true), .nothing)
        native["userId"] = nil
        native["body"] = data
        XCTAssertEqual(NotificationRouting.tap(userInfo: native, isRemote: true), .nothing)
    }

    private func joined() -> MessagingWire.JoinedChannel {
        .init(channel: .init(id: "c", kind: .channel, name: "team", visibility: .public, createdBy: "me", lastSeq: 10, version: "v1", defaultNotify: .mentions),
              membership: .init(notify: .mentions, notifyInherited: true), read: .init(readSeq: 10, lastSeq: 10))
    }

    private func json(_ value: some Encodable) throws -> JSONValue { try JSONValue.decode(JSONEncoder().encode(value)) }

    private func created(_ seq: Int, service: Bool = false) throws -> JSONValue {
        let message = MessagingWire.Message(id: "m", channelId: "c", seq: seq, authorUserId: service ? "me" : "peer",
                                            kind: service ? .service : .user, text: "Hello", mentions: ["me"], createdAt: 500)
        return .object(["type": .string("messaging.message.created"), "payload": .object(["message": try json(message)])])
    }

    private func applying(_ event: JSONValue, to prior: MessagingWire.JoinedChannel) -> MessagingWire.JoinedChannel {
        switch MessagingRules.apply(event, to: [prior], me: "me") {
        case .changed(let changed): return changed[0]
        case .none: return prior
        default: XCTFail("Unexpected refresh"); return prior
        }
    }

    func testLateReadAndServiceLinePreserveBadgeEvenWhenMuted() throws {
        for level in MessagingWire.Notify.allCases {
            var before = joined()
            before.membership = .init(notify: level)
            var live = applying(try created(11), to: before)
            before.read.updatedAt = 600
            let late = JSONValue.object(["type": .string("messaging.read.updated"), "payload": .object(["channelId": .string("c"), "read": try json(before.read)])])
            live = applying(late, to: live)
            XCTAssertEqual(live.read.lastSeq, 11)
            XCTAssertEqual(MessagingRules.badge(live.read), .count(1, mentions: true))
            live = applying(try created(12, service: true), to: live)
            let merged = MessagingRules.snapshot(before, over: live)
            XCTAssertEqual(merged.channel.lastSeq, 12)
            XCTAssertEqual(merged.channel.lastMessageAt, 500)
            XCTAssertEqual(merged.read.readSeq, 10)
            XCTAssertEqual(merged.read.lastSeq, 12)
            XCTAssertEqual(MessagingRules.badge(merged.read), .count(1, mentions: true))
            let read = MessagingRules.reading(merged.read, to: 12)
            XCTAssertEqual(MessagingRules.mergeRead(before.read, into: read), read)
        }
    }

    func testLiveDefaultAffectsOnlyInheritedMemberships() throws {
        let original = joined()
        var channel = original.channel
        channel.defaultNotify = MessagingWire.Notify.none
        let changed = JSONValue.object(["type": .string("messaging.channel.updated"), "payload": .object(["channel": try json(channel)])])
        XCTAssertEqual(applying(changed, to: original).membership.notify, .none)
        let override = MessagingWire.Membership(notify: .mentions, notifyInherited: false)
        let event = JSONValue.object(["type": .string("messaging.member.updated"), "payload": .object([
            "channelId": .string("c"), "userId": .string("me"), "member": try json(MessagingWire.Member(userId: "me")), "membership": try json(override),
        ])])
        let updated = applying(event, to: original)
        XCTAssertEqual(original.notifyChoice, .inherited)
        XCTAssertTrue(original.notifyChoices.contains(.level(.mentions)))
        XCTAssertEqual(updated.notifyChoice, .level(.mentions))
        XCTAssertEqual(applying(changed, to: updated).membership, override)
    }

    func testOlderServerAndDMOfferOnlyPersonalLevels() throws {
        var channel = try JSONDecoder().decode(MessagingWire.JoinedChannel.self, from: Data(#"{"channel":{"id":"c","kind":"channel"},"membership":{"notify":"none"},"read":{}}"#.utf8))
        XCTAssertEqual(channel.notifyChoice, .level(.none))
        XCTAssertFalse(channel.notifyChoices.contains(.inherited))
        channel.channel.kind = .dm
        channel.channel.defaultNotify = .all
        XCTAssertFalse(channel.notifyChoices.contains(.inherited))
    }

    func testLateReadReplyAndStaleDetailDoNotErasePeerMessage() async throws {
        let server = NotificationServer()
        let library = MessagingLibrary(routes: AgentClient(transport: server, token: "test"), keep: nil)
        var channel = joined()
        channel.read = .init(readSeq: 9, lastSeq: 10, unread: 1)
        await library.identify("me", people: [:])
        XCTAssertFalse(library.latest.loaded)
        await library.adopt(channel)
        // What listeners have, without waiting on the actor.
        XCTAssertEqual(library.latest.channels.map(\.id), ["c"])
        await library.start()
        for _ in 0..<100 {
            if await library.current.failed { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        await library.markRead("c", seq: 10)
        await library.receive(try created(11), cursor: nil)
        await server.resumeRead()
        for _ in 0..<100 {
            if await server.readingDetail { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        let event = try JSONValue.decode(Data(#"{"type":"messaging.member.updated","payload":{"channelId":"c","userId":"me","member":{"userId":"me"},"membership":{"notify":"all","notifyInherited":false}}}"#.utf8))
        await library.receive(event, cursor: nil)
        await server.resumeDetail()
        for _ in 0..<100 {
            if await library.current.joined("c")?.read.updatedAt == 700 { break }
            try await Task.sleep(for: .milliseconds(10))
        }
        let state = await library.current
        let live = try XCTUnwrap(state.joined("c"))
        XCTAssertEqual(live.read, .init(readSeq: 10, lastSeq: 11, unread: 1, mentions: 1, updatedAt: 700))
        XCTAssertEqual(live.channel.lastSeq, 11)
        XCTAssertEqual(live.notifyChoice, .level(.all))
        await library.finish()
    }

    func testChannelAndPersonalPatches() async throws {
        let server = NotificationServer()
        let library = MessagingLibrary(routes: AgentClient(transport: server, token: "test"), keep: nil)
        await library.adopt(joined())
        _ = try await library.update("c", .init(defaultNotify: .all))
        let changed = await library.current
        XCTAssertEqual(changed.joined("c")?.membership.notify, .all)
        try await library.setNotify("c", .level(.all))
        let overridden = await library.current
        XCTAssertEqual(overridden.joined("c")?.notifyChoice, .level(.all))
        try await library.setNotify("c", .inherited)
        let followed = await library.current
        XCTAssertEqual(followed.joined("c")?.notifyChoice, .inherited)
        let requests = await server.patches
        XCTAssertEqual(requests, ["/v0/messaging/channels/c v1 all", "/v0/messaging/channels/c/membership all", "/v0/messaging/channels/c/membership default"])
    }
}

private actor NotificationServer: AgentTransport {
    private(set) var patches = [String]()
    private(set) var readingDetail = false
    private var detailReleased = false
    func resumeDetail() { detailReleased = true }
    private var released = false
    func resumeRead() { released = true }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        let reply: String
        if method == "PATCH", let body {
            let data = try JSONValue.decode(body)
            if let level = data["defaultNotify"]?.stringValue {
                patches.append("\(path) \(headers["If-Match"] ?? "missing") \(level)")
                reply = #"{"channel":{"id":"c","kind":"channel","defaultNotify":"all","version":"v2","lastSeq":10}}"#
            } else {
                let level = data["notify"]?.stringValue ?? "missing"
                patches.append("\(path) \(level)")
                reply = #"{"membership":{"notify":"all","notifyInherited":\#(level == "default")}}"#
            }
        } else if path.hasSuffix("/read") {
            while !released { try await Task.sleep(for: .milliseconds(5)) }
            reply = #"{"read":{"readSeq":10,"lastSeq":10,"updatedAt":600}}"#
        } else if path.hasSuffix("/channels/c") {
            readingDetail = true
            while !detailReleased { try await Task.sleep(for: .milliseconds(5)) }
            reply = #"{"channel":{"id":"c","kind":"channel","lastSeq":10},"membership":{"notify":"none"},"read":{"readSeq":10,"lastSeq":10,"updatedAt":700}}"#
        } else { throw AgentClientError.invalidResponse }
        return .init(status: 200, body: Data(reply.utf8))
    }

    func close() {}
}
