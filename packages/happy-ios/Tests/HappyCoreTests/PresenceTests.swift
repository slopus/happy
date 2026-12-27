import Foundation
import HappyWire
import XCTest
@testable import HappyCore

/// Last seen, as a title and a profile say it, in a fixed zone.
final class LastSeenTests: XCTestCase {
    private var calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Los_Angeles")!
        return calendar
    }()

    private func at(_ day: Int, _ hour: Int, _ minute: Int = 0, _ second: Int = 0, month: Int = 12) -> Date {
        calendar.date(from: DateComponents(year: 2026, month: month, day: day, hour: hour, minute: minute, second: second))!
    }

    private func of(_ seen: Date, _ now: Date) -> LastSeen { .of(seen.timeIntervalSince1970 * 1000, now: now, calendar: calendar) }
    private func next(_ seen: Date, _ now: Date) -> Date? { LastSeen.nextChange(seen.timeIntervalSince1970 * 1000, now: now, calendar: calendar) }

    func testEachWordingAndWhereItEnds() {
        let now = at(23, 15, 42)
        XCTAssertEqual(of(now, now), .justNow)
        XCTAssertEqual(of(now.addingTimeInterval(4), now), .justNow, "a clock behind the server's")
        XCTAssertEqual(of(now.addingTimeInterval(-59), now), .justNow)
        XCTAssertEqual(of(now.addingTimeInterval(-60), now), .minutes(1))
        XCTAssertEqual(of(now.addingTimeInterval(-359), now), .minutes(5))
        XCTAssertEqual(of(now.addingTimeInterval(-3599), now), .minutes(59))
        XCTAssertEqual(of(at(23, 14, 42), now), .today(at(23, 14, 42)))
        XCTAssertEqual(of(at(23, 0), now), .today(at(23, 0)))
        XCTAssertEqual(of(at(22, 23, 59), now), .yesterday(at(22, 23, 59)))
        XCTAssertEqual(of(at(22, 0), now), .yesterday(at(22, 0)))
        XCTAssertEqual(of(at(21, 23, 59), now), .day(at(21, 23, 59)))
    }

    /// Under an hour ago is said in minutes, though it was before midnight.
    func testJustAfterMidnightItIsStillMinutes() {
        XCTAssertEqual(of(at(22, 23, 50), at(23, 0, 10)), .minutes(20))
        XCTAssertEqual(of(at(22, 23, 0), at(23, 0, 10)), .yesterday(at(22, 23, 0)))
    }

    /// The day the clocks go back is 25 hours long: yesterday is the day, not 24 hours.
    func testYesterdayIsADayOfTheCalendar() {
        XCTAssertEqual(of(at(31, 0, 30, month: 10), at(1, 23, 30, month: 11)), .yesterday(at(31, 0, 30, month: 10)))
    }

    func testTheNextChangeIsWhenTheWordsChange() {
        let seen = at(22, 15, 42)
        XCTAssertEqual(next(seen, seen.addingTimeInterval(10)), seen.addingTimeInterval(60))
        XCTAssertEqual(next(seen, seen.addingTimeInterval(330)), seen.addingTimeInterval(360))
        XCTAssertEqual(next(seen, seen.addingTimeInterval(3590)), seen.addingTimeInterval(3600))
        XCTAssertEqual(next(seen, at(22, 20)), at(23, 0))
        XCTAssertEqual(next(seen, at(23, 9)), at(24, 0))
        XCTAssertNil(next(seen, at(24, 9)))
        // At each change the words are other words.
        var now = seen
        var said = of(seen, now)
        for _ in 0..<63 {
            guard let change = next(seen, now) else { break }
            XCTAssertGreaterThan(change, now)
            now = change
            XCTAssertNotEqual(of(seen, now), said)
            said = of(seen, now)
        }
        XCTAssertEqual(said, .day(seen))
    }
}

final class PresenceWireTests: XCTestCase {
    private func person(_ json: String) throws -> PersonPresence { try JSONDecoder().decode(PersonPresence.self, from: Data(json.utf8)) }

    func testAUserDecodesWithAndWithoutTheFields() throws {
        let whole = try person(#"{"id":"olga","name":"Olga","presence":{"online":false,"lastSeenAt":1796413500000},"status":{"emoji":"🌴","text":"Back on Monday","updatedAt":5}}"#)
        XCTAssertEqual(whole.presence, Presence(online: false, lastSeenAt: 1_796_413_500_000))
        XCTAssertEqual(whole.status, UserStatus(emoji: "🌴", text: "Back on Monday", updatedAt: 5))
        XCTAssertEqual(try person(#"{"id":"olga","name":"Olga"}"#), PersonPresence(id: "olga"))
        XCTAssertEqual(try person(#"{"id":"bot","presence":null,"status":null}"#), PersonPresence(id: "bot"))
        XCTAssertEqual(try person(#"{"id":"new","presence":{"online":false,"lastSeenAt":null}}"#).presence, Presence(online: false))
    }

    /// The caller's own profile keeps its name whatever its status is.
    func testAStatusItCannotReadNeverCostsTheProfile() throws {
        for status in ["null", "7", #"{"emoji":4}"#, #""away""#] {
            let profile = try JSONDecoder().decode(AgentWire.Profile.self, from: Data(#"{"name":"Steve","status":\#(status),"updatedAt":1,"version":"1"}"#.utf8))
            XCTAssertEqual(profile.name, "Steve")
            XCTAssertNotEqual(profile.status?.isEmpty, false)
        }
        let older = try JSONDecoder().decode(AgentWire.Profile.self, from: Data(#"{"name":"Steve","updatedAt":1,"version":"1"}"#.utf8))
        XCTAssertNil(older.status)
    }

    func testAUsersProfileCarriesBoth() throws {
        let read = try JSONDecoder().decode(AgentWire.UserProfile.self, from: Data(#"{"user":{"id":"ada","name":"Ada","presence":{"online":true,"lastSeenAt":9},"status":{"emoji":null,"text":"In a meeting","updatedAt":1}}}"#.utf8))
        XCTAssertEqual(read.user.presence, Presence(online: true, lastSeenAt: 9))
        XCTAssertEqual(read.user.status?.text, "In a meeting")
        XCTAssertNil(read.user.status?.emoji)
    }

    func testAStatusIsOneTrimmedLineOfAHundred() {
        XCTAssertEqual(UserStatus.line("  In a\nmeeting \n"), "In a meeting")
        XCTAssertEqual(UserStatus.line(" \n "), "")
        XCTAssertEqual(UserStatus.line(String(repeating: "a", count: 101)).count, 100)
        // A family of seven scalars isn't cut in two at the end.
        let family = String(repeating: "a", count: 97) + "👨‍👩‍👧‍👦"
        XCTAssertEqual(UserStatus.line(family), String(repeating: "a", count: 97))
        XCTAssertEqual(UserStatus.cut("typing "), "typing ")
    }
}

/// The routes the person's own status is set and cleared by, and what
/// their page shows meanwhile.
final class OwnStatusTests: XCTestCase {
    private actor Server: AgentTransport {
        private(set) var sent: [(method: String, path: String, body: JSONValue?)] = []

        func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
            sent.append((method, path, body.flatMap { try? JSONValue.decode($0) }))
            if method == "GET" { return HTTP1Response(status: 200, body: Data(#"{"users":[{"id":"olga","presence":{"online":true,"lastSeenAt":3},"status":null},{"name":"no id"}]}"#.utf8)) }
            return HTTP1Response(status: 200, body: Data((method == "PUT" ? #"{"status":{"emoji":"🎧","text":"Deep work","updatedAt":7}}"# : #"{"status":null}"#).utf8))
        }

        func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.cannotConnectToHost) }
        func reset() async {}
        func close() async {}
    }

    func testTheRoutes() async throws {
        let server = Server()
        let client = AgentClient(transport: server, token: "t")
        let saved = try await client.setStatus(emoji: nil, text: "Deep work")
        XCTAssertEqual(saved, UserStatus(emoji: "🎧", text: "Deep work", updatedAt: 7))
        try await client.clearStatus()
        let people = try await client.peoplePresence(["olga", "a b"])
        XCTAssertEqual(people, [PersonPresence(id: "olga", presence: Presence(online: true, lastSeenAt: 3))])
        let sent = await server.sent
        XCTAssertEqual(sent.map { "\($0.method) \($0.path)" }, ["PUT /v0/profile/status", "DELETE /v0/profile/status", "GET /v0/users?ids=olga,a%20b"])
        XCTAssertEqual(sent[0].body?["emoji"], .null, "the field is required")
        XCTAssertEqual(sent[0].body?["text"], "Deep work")
        XCTAssertNotNil(sent[0].body?["mutationId"]?.stringValue)
    }

    func testAChangeShowsAtOnceAndGivesWayToTheComputers() {
        func profile(_ status: UserStatus?, _ version: String) -> AgentWire.Profile { .init(name: "Steve", status: status, version: version) }
        let (old, new) = (UserStatus(emoji: "🌴", text: "Away"), UserStatus(emoji: "🎧", text: "Deep work"))
        var state = ProfileState()
        state.heard(profile(old, "1"))
        let hold = ProfileState.PendingStatus(id: "a", status: new)
        state.holdStatus(hold)
        XCTAssertEqual(state.status, new)
        state.heard(profile(old, "1"))
        XCTAssertEqual(state.status, new, "a read that left before the save")
        state.statusSaved(hold, new, profile: nil)
        XCTAssertEqual(state.status, new)
        // Cleared, then set again before the clear is answered.
        let clear = ProfileState.PendingStatus(id: "b", status: nil), again = ProfileState.PendingStatus(id: "c", status: old)
        state.holdStatus(clear)
        XCTAssertNil(state.status)
        state.holdStatus(again)
        state.statusSaved(clear, nil, profile: profile(nil, "2"))
        XCTAssertEqual(state.status, old, "the later one is still on its way")
        state.statusFailed(again)
        XCTAssertNil(state.status, "the computer's")
    }
}

final class PresenceStoreTests: XCTestCase {
    private actor Users {
        private(set) var asked: [[String]] = []
        var people: [String: PersonPresence] = [:]
        var failing = false
        private var gate: CheckedContinuation<Void, Never>?
        private var holds = false

        func set(_ person: PersonPresence) { people[person.id] = person }
        func fail(_ failing: Bool) { self.failing = failing }
        func hold() { holds = true }
        func release() { holds = false; gate?.resume(); gate = nil }
        var held: Bool { gate != nil }

        func read(_ ids: [String]) async throws -> [PersonPresence] {
            asked.append(ids)
            if failing { throw URLError(.notConnectedToInternet) }
            let answer = ids.compactMap { people[$0] }
            if holds { await withCheckedContinuation { gate = $0 } }
            return answer
        }
    }

    private func store(_ users: Users) -> PresenceStore { PresenceStore(retry: .milliseconds(10)) { try await users.read($0) } }

    private func event(_ id: String, online: Bool, at: Double?) -> JSONValue {
        ["type": "presence.updated", "payload": .object(["userId": .string(id), "online": .bool(online), "lastSeenAt": at.map { .number($0) } ?? .null])]
    }

    private func eventually(_ what: String, _ check: () async -> Bool) async {
        for _ in 0..<400 {
            if await check() { return }
            try? await Task.sleep(for: .milliseconds(5))
        }
        XCTFail("never: \(what)")
    }

    func testSomeoneWatchedIsReadThenMovedByEvents() async {
        let users = Users()
        let status = UserStatus(emoji: "🌴")
        await users.set(PersonPresence(id: "olga", presence: Presence(online: true, lastSeenAt: 1), status: status))
        let store = store(users)
        var people = await store.watch("olga").makeAsyncIterator()
        let read = await people.next()
        XCTAssertEqual(read?.presence?.online, true)
        await store.receive(event("sam", online: false, at: 5))
        await store.receive(event("olga", online: false, at: 9))
        let left = await people.next()
        XCTAssertEqual(left, PersonPresence(id: "olga", presence: Presence(online: false, lastSeenAt: 9), status: status))
        let asked = await users.asked
        XCTAssertEqual(asked, [["olga"]], "a flip is applied, not read")
    }

    func testAProfileChangeAndANewStreamReadAgain() async {
        let users = Users()
        await users.set(PersonPresence(id: "olga", presence: Presence(online: false, lastSeenAt: 1)))
        let store = store(users)
        var people = await store.watch("olga").makeAsyncIterator()
        _ = await people.next()
        await users.set(PersonPresence(id: "olga", presence: Presence(online: false, lastSeenAt: 1), status: UserStatus(text: "Lunch")))
        await store.receive(["type": "profile.updated", "payload": ["userId": "olga"]])
        let changed = await people.next()
        XCTAssertEqual(changed?.status?.text, "Lunch")
        await users.set(PersonPresence(id: "olga", presence: Presence(online: true, lastSeenAt: 2)))
        await store.opened()
        let after = await people.next()
        XCTAssertEqual(after, PersonPresence(id: "olga", presence: Presence(online: true, lastSeenAt: 2)))
    }

    /// The read's answer is older than the event that came while it was out.
    func testAnEventDuringAReadStandsOverItsAnswer() async {
        let users = Users()
        await users.set(PersonPresence(id: "olga", presence: Presence(online: true, lastSeenAt: 1), status: UserStatus(text: "Lunch")))
        await users.hold()
        let store = store(users)
        var people = await store.watch("olga").makeAsyncIterator()
        await eventually("asked") { await users.held }
        await store.receive(event("olga", online: false, at: 8))
        let left = await people.next()
        XCTAssertEqual(left?.presence, Presence(online: false, lastSeenAt: 8))
        await users.release()
        let read = await people.next()
        XCTAssertEqual(read, PersonPresence(id: "olga", presence: Presence(online: false, lastSeenAt: 8), status: UserStatus(text: "Lunch")))
    }

    func testAReadThatFailsIsTriedAgain() async {
        let users = Users()
        await users.fail(true)
        await users.set(PersonPresence(id: "olga", presence: Presence(online: true)))
        let store = store(users)
        var people = await store.watch("olga").makeAsyncIterator()
        await eventually("tried") { await users.asked.count >= 1 }
        await users.fail(false)
        await store.opened()
        let read = await people.next()
        XCTAssertEqual(read?.presence?.online, true)
    }

    func testNobodyWatchedAsksNothing() async {
        let users = Users()
        let store = store(users)
        await store.opened()
        await store.receive(event("olga", online: true, at: 1))
        await store.receive(["type": "profile.updated", "payload": ["userId": "olga"]])
        try? await Task.sleep(for: .milliseconds(30))
        let asked = await users.asked
        XCTAssertEqual(asked, [])
    }
}

/// The server's own output (happy-cluster), read as this app reads it.
final class PresenceSampleTests: XCTestCase {
    private func sample(_ name: String) throws -> JSONValue {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "Fixtures/presence-samples", withExtension: "json"))
        return try XCTUnwrap(JSONValue.decode(Data(contentsOf: url))[name], name)
    }

    private func read<T: Decodable>(_ type: T.Type, _ value: JSONValue?) throws -> T {
        try JSONDecoder().decode(T.self, from: JSONEncoder().encode(XCTUnwrap(value)))
    }

    private let vacation = UserStatus(emoji: "🌴", text: "On vacation", updatedAt: 1_798_066_007_408)
    private let online = Presence(online: true, lastSeenAt: 1_798_066_007_374)

    func testPeopleAndProfiles() throws {
        let users = try read([PersonPresence].self, sample("GET /v0/users?ids=")["users"])
        XCTAssertEqual(users, [PersonPresence(id: "rudx0jaszcy909ggtfhlasdz", presence: online, status: vacation),
                               PersonPresence(id: "do6xxrtabombxmmxhvey5j4a", presence: Presence(online: false), status: nil)])
        let user = try read(AgentWire.ProfileUser.self, sample("GET /v0/users/{id}/profile (its `user`)"))
        XCTAssertEqual(user.presence, online)
        XCTAssertEqual(user.status, vacation)
        XCTAssertEqual(try read(AgentWire.Profile.self, sample("GET /v0/profile")["profile"]).status, vacation)
        XCTAssertEqual(try read(UserStatus.self, sample("PUT /v0/profile/status {emoji, text, mutationId}")["status"]), vacation)
    }

    func testTheEventsMoveWhoIsWatched() async throws {
        let store = PresenceStore { _ in [] }
        var bob = await store.watch("rudx0jaszcy909ggtfhlasdz").makeAsyncIterator()
        await store.receive(try sample("event: presence.updated (came online)"))
        let came = await bob.next()
        XCTAssertEqual(came?.presence, online)
        var alice = await store.watch("do6xxrtabombxmmxhvey5j4a").makeAsyncIterator()
        await store.receive(try sample("event: presence.updated (went offline)"))
        let went = await alice.next()
        XCTAssertEqual(went?.presence, Presence(online: false, lastSeenAt: 1_798_065_977_488))
    }

    func testTheMarkOnMessagesAndForwards() throws {
        let page = try read([MessagingWire.Message].self, sample("GET /v0/messaging/channels/{id}/messages")["messages"])
        XCTAssertEqual(page.map { $0.viaAgent != nil }, [false, true, false])
        XCTAssertEqual(page.map { $0.forwardedFrom?.viaAgent != nil }, [false, false, true])
        XCTAssertEqual(page.map(\.isAgent), [true, false, false])
        let news = try read(MessagingWire.Message.self, sample("event: messaging.message.created (sampleasuser)")["payload"]?["message"])
        XCTAssertEqual(news.viaAgent?.agentId, "intpvx85865rtxrqe8em05id")
        let forward = try read(MessagingWire.Message.self, sample("a forward of sampleasuser")["message"])
        XCTAssertNil(forward.viaAgent)
        XCTAssertEqual(forward.forwardedFrom?.viaAgent?.agentId, "intpvx85865rtxrqe8em05id")
    }
}
