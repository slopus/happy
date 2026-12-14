import Foundation
import HappyWire

/// One person's activity, as `GET /v0/usage/members?days=&tz=` lists it
/// (desktop's `happyAgentMemberActivityRead`): the messages they sent and
/// the tokens of the inferences that acted for them, per local day.
public struct MemberActivity: Equatable, Sendable {
    public struct Day: Equatable, Sendable {
        /// `YYYY-MM-DD`, local to the time zone asked for.
        public var date: String
        public var messages: Int
        public var tokens: Int

        public init(date: String, messages: Int, tokens: Int) {
            self.date = date
            self.messages = messages
            self.tokens = tokens
        }

        public func value(_ metric: ActivityMetric) -> Int { metric == .messages ? messages : tokens }
    }

    public var userId: String
    /// Only the days with anything, oldest first.
    public var daily: [Day]
    /// When they last sent a message; nil if they never have.
    public var lastActiveAt: Date?

    public init(userId: String, daily: [Day], lastActiveAt: Date? = nil) {
        self.userId = userId
        self.daily = daily
        self.lastActiveAt = lastActiveAt
    }

    /// `{ members: [{ userId, daily: [{ date, messages, tokens }], lastActiveAt }] }`;
    /// nil for an answer with no list. A day that isn't a day is left out.
    public static func read(_ answer: JSONValue) -> [MemberActivity]? {
        guard let members = answer["members"]?.arrayValue else { return nil }
        func count(_ value: JSONValue?) -> Int {
            guard let number = value?.numberValue, number.isFinite, number > 0 else { return 0 }
            return Int(min(number, Double(Int.max / 4)))
        }
        return members.compactMap { member in
            guard let userId = member["userId"]?.stringValue, !userId.isEmpty else { return nil }
            let daily = (member["daily"]?.arrayValue ?? []).compactMap { day -> Day? in
                guard let date = day["date"]?.stringValue, UsageDates.isDay(date) else { return nil }
                return Day(date: date, messages: count(day["messages"]), tokens: count(day["tokens"]))
            }
            return MemberActivity(userId: userId, daily: daily.sorted { $0.date < $1.date },
                                  lastActiveAt: member["lastActiveAt"]?.numberValue.map { Date(timeIntervalSince1970: $0 / 1000) })
        }
    }
}

/// What Settings › Usage's days count.
public enum ActivityMetric: String, CaseIterable, Sendable { case messages, tokens }

/// One read of the team's activity, with who everyone is.
public struct MemberActivityRead: Equatable, Sendable {
    public var members: [MemberActivity]
    /// Names by user ID, where known.
    public var names: [String: String]
    /// The reader may see everyone's (`usage.view_server`); else `members`
    /// is only them.
    public var team: Bool

    public init(members: [MemberActivity], names: [String: String] = [:], team: Bool) {
        self.members = members
        self.names = names
        self.team = team
    }
}

/// Where Settings › Usage reads each person's activity.
public protocol MemberActivitySource: Sendable {
    func read(days: Int, timeZone: String) async throws -> MemberActivityRead
}

public struct LiveMemberActivity: MemberActivitySource {
    let client: AgentClient

    public init(client: AgentClient) { self.client = client }

    public func read(days: Int, timeZone: String) async throws -> MemberActivityRead {
        async let permissions = try? client.permissions()
        guard let members = MemberActivity.read(try await client.memberActivity(days: days, timeZone: timeZone)) else {
            throw AgentClientError.invalidResponse
        }
        let names = (try? await client.userNames(members.map(\.userId))) ?? [:]
        return MemberActivityRead(members: members, names: names, team: await permissions?.allows(.usageViewServer) == true)
    }
}

/// A fixed answer, for tests and screenshots.
public struct FixtureMemberActivity: MemberActivitySource {
    public var answer: MemberActivityRead

    public init(_ answer: MemberActivityRead) { self.answer = answer }

    public func read(days: Int, timeZone: String) async throws -> MemberActivityRead { answer }
}

extension AgentClient {
    /// Whether the server lists each person's activity (`capabilities.memberActivity`).
    public func servesMemberActivity() async -> Bool {
        (try? await served())?["capabilities"]?["memberActivity"]?.boolValue == true
    }

    /// `GET /v0/usage/members`: the last `days` local days in `timeZone`.
    public func memberActivity(days: Int, timeZone: String) async throws -> JSONValue {
        try await decode(JSONValue.self, "GET", "/v0/usage/members?days=\(days)&tz=\(Self.escape(timeZone))")
    }
}

/// Settings › Usage on a server that lists each person's activity, as
/// desktop's `HappyAgentTeamActivitySettings` draws it, simply: four numbers
/// for today and this week, then last month and this one as calendars of
/// days, each shaded by what it came to, for everyone or one person.
public struct TeamActivity: Equatable, Sendable {
    public struct Cell: Equatable, Sendable {
        public var date: String
        /// A day of the week the month shares with the one beside it: drawn empty.
        public var outside: Bool
        public var future: Bool
        public var today: Bool
        public var value: Int
        /// 0 for nothing, then 1–4 by its rank among the days shown.
        public var level: Int
    }

    public struct Month: Equatable, Sendable {
        /// Its first day, `YYYY-MM-01`.
        public var first: String
        public var total: Int
        /// Monday to Sunday.
        public var weeks: [[Cell]]
    }

    /// Some of a whole: "3 of 12".
    public struct Share: Equatable, Sendable {
        public var count: Int
        public var of: Int
    }

    public var today: Int
    public var week: Int
    /// The days of this month so far with anything, of how many there were.
    public var activeDays: Share
    /// Everyone: how many did anything this week, of how many listed.
    public var activeThisWeek: Share?
    /// One person: the local day of their last message; nil if never.
    public var lastActive: String?
    public var months: [Month]

    /// How many days back the page asks for: last month and this one, and
    /// the days of the week last month starts in.
    public static let days = 70

    /// `selected` nil is everyone. `today` is the local day, `YYYY-MM-DD`.
    public static func build(_ members: [MemberActivity], selected: String?, metric: ActivityMetric, today: String, timeZone: TimeZone) -> TeamActivity {
        let person = selected.flatMap { id in members.first { $0.userId == id } }
        let shown = person.map { [$0] } ?? members
        var values: [String: Int] = [:]
        for member in shown {
            for day in member.daily { values[day.date, default: 0] += day.value(metric) }
        }
        func value(_ date: String) -> Int { values[date] ?? 0 }
        let thisMonth = String(today.prefix(8)) + "01"
        let lastMonth = String(UsageDates.adding(-1, to: thisMonth).prefix(8)) + "01"
        let monday = UsageDates.adding(-UsageDates.weekday(today), to: today)
        let monthSoFar = UsageDates.span(from: thisMonth, through: today)

        let used = UsageDates.span(from: UsageDates.adding(-UsageDates.weekday(lastMonth), to: lastMonth), through: today).map(value).filter { $0 > 0 }.sorted()
        // By rank among the days shown that had anything, so the busiest is
        // always the darkest and one enormous day doesn't pale the rest.
        func level(_ amount: Int) -> Int {
            guard amount > 0, !used.isEmpty else { return 0 }
            let rank = Double(used.lastIndex { $0 <= amount }.map { $0 + 1 } ?? 1) / Double(used.count)
            return min(4, max(1, Int((4 * rank).rounded(.up))))
        }
        func month(_ first: String) -> Month {
            let next = String(UsageDates.adding(4, to: String(first.prefix(8)) + "28").prefix(8)) + "01"
            let last = UsageDates.adding(-1, to: next)
            var weeks: [[Cell]] = []
            var start = UsageDates.adding(-UsageDates.weekday(first), to: first)
            while start <= last {
                weeks.append((0..<7).map { offset in
                    let date = UsageDates.adding(offset, to: start)
                    let future = date > today
                    let amount = future ? 0 : value(date)
                    return Cell(date: date, outside: date < first || date > last, future: future, today: date == today, value: amount, level: level(amount))
                })
                start = UsageDates.adding(7, to: start)
            }
            let total = UsageDates.span(from: first, through: min(last, today)).reduce(0) { $0 + value($1) }
            return Month(first: first, total: total, weeks: weeks)
        }

        return TeamActivity(
            today: value(today),
            week: UsageDates.span(from: monday, through: today).reduce(0) { $0 + value($1) },
            activeDays: Share(count: monthSoFar.filter { value($0) > 0 }.count, of: monthSoFar.count),
            activeThisWeek: person == nil
                ? Share(count: members.filter { $0.daily.contains { $0.date >= monday && $0.date <= today && $0.value(metric) > 0 } }.count, of: members.count) : nil,
            lastActive: person?.lastActiveAt.map { UsageDates.day($0, in: timeZone) },
            months: [month(lastMonth), month(thisMonth)]
        )
    }
}
