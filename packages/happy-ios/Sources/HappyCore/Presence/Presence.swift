import Foundation
import HappyWire

/// Whether a member is in the app anywhere now, and the last moment they
/// were, in epoch milliseconds: nil while they never have been.
public struct Presence: Codable, Equatable, Sendable {
    public var online: Bool
    public var lastSeenAt: Double?

    public init(online: Bool, lastSeenAt: Double? = nil) {
        self.online = online
        self.lastSeenAt = lastSeenAt
    }

    enum CodingKeys: String, CodingKey { case online, lastSeenAt }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        online = try c.decode(Bool.self, forKey: .online)
        lastSeenAt = (try? c.decodeIfPresent(Double.self, forKey: .lastSeenAt)) ?? nil
    }
}

/// What someone says they are at: an emoji, a line of words, or both.
public struct UserStatus: Codable, Equatable, Sendable {
    /// The most characters its words may have.
    public static let mostText = 100

    public var emoji: String?
    public var text: String
    public var updatedAt: Double

    public init(emoji: String? = nil, text: String = "", updatedAt: Double = 0) {
        self.emoji = emoji?.isEmpty == true ? nil : emoji
        self.text = text
        self.updatedAt = updatedAt
    }

    enum CodingKeys: String, CodingKey { case emoji, text, updatedAt }

    /// A field it can't read is none: a status never costs a profile.
    public init(from decoder: Decoder) throws {
        let c = try? decoder.container(keyedBy: CodingKeys.self)
        self.init(emoji: (try? c?.decodeIfPresent(String.self, forKey: .emoji)) ?? nil,
                  text: (try? c?.decodeIfPresent(String.self, forKey: .text)) ?? "",
                  updatedAt: (try? c?.decodeIfPresent(Double.self, forKey: .updatedAt)) ?? 0)
    }

    public var isEmpty: Bool { emoji == nil && text.isEmpty }

    /// Words as a status holds them: one trimmed line, at most `mostText`
    /// characters as the server counts them (Unicode scalars), no
    /// character cut in two.
    public static func line(_ typed: String) -> String {
        let line = typed.split(whereSeparator: \.isNewline).joined(separator: " ").trimmingCharacters(in: .whitespacesAndNewlines)
        return cut(line).trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// As much of `line` as a status may have, its spaces left alone: what
    /// the field keeps while it is typed.
    public static func cut(_ line: String) -> String {
        guard line.unicodeScalars.count > mostText else { return line }
        var kept = ""
        var count = 0
        for character in line {
            count += character.unicodeScalars.count
            guard count <= mostText else { break }
            kept.append(character)
        }
        return kept
    }
}

/// When someone away was last in the app, as their title and profile say it.
public enum LastSeen: Equatable, Sendable {
    case justNow
    case minutes(Int)
    case today(Date)
    case yesterday(Date)
    case day(Date)

    public static func of(_ milliseconds: Double, now: Date, calendar: Calendar) -> LastSeen {
        let seen = Date(timeIntervalSince1970: milliseconds / 1000)
        let gone = now.timeIntervalSince(seen)
        // A clock a little behind the server's has them seen ahead of now.
        if gone < 60 { return .justNow }
        if gone < 3600 { return .minutes(Int(gone / 60)) }
        if calendar.isDate(seen, inSameDayAs: now) { return .today(seen) }
        if let before = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(seen, inSameDayAs: before) { return .yesterday(seen) }
        return .day(seen)
    }

    /// When `of` next says something else; nil once it never will.
    public static func nextChange(_ milliseconds: Double, now: Date, calendar: Calendar) -> Date? {
        let seen = Date(timeIntervalSince1970: milliseconds / 1000)
        switch of(milliseconds, now: now, calendar: calendar) {
        case .justNow: return seen.addingTimeInterval(60)
        case .minutes(let minutes): return seen.addingTimeInterval(Double(minutes + 1) * 60)
        case .today, .yesterday: return calendar.dateInterval(of: .day, for: now)?.end
        case .day: return nil
        }
    }
}

/// One person as `GET /v0/users` describes them, for what of them changes
/// by the minute: never kept on disk, unlike their name and picture
/// (`TeamUser`).
public struct PersonPresence: Decodable, Equatable, Sendable {
    public var id: String
    public var presence: Presence?
    public var status: UserStatus?

    public init(id: String, presence: Presence? = nil, status: UserStatus? = nil) {
        self.id = id
        self.presence = presence
        self.status = status
    }

    enum CodingKeys: String, CodingKey { case id, presence, status }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        presence = (try? c.decodeIfPresent(Presence.self, forKey: .presence)) ?? nil
        status = (try? c.decodeIfPresent(UserStatus.self, forKey: .status)) ?? nil
    }
}

extension AgentClient {
    /// Who of `ids` is here and what they are at, at most 100 a read.
    public func peoplePresence(_ ids: [String]) async throws -> [PersonPresence] {
        guard !ids.isEmpty else { return [] }
        struct Response: Decodable { let users: [Lossy<PersonPresence>] }
        let answer = try await decode(Response.self, "GET", "/v0/users?ids=" + ids.prefix(100).map(Self.escape).joined(separator: ","))
        return answer.users.compactMap(\.value)
    }

    /// `PUT /v0/profile/status`: the caller's own.
    public func setStatus(emoji: String?, text: String) async throws -> UserStatus? {
        struct Response: Decodable { let status: UserStatus? }
        let body: JSONValue = .object(["emoji": emoji.map(JSONValue.string) ?? .null, "text": .string(text), "mutationId": .string(ClientID.make())])
        return try await decode(Response.self, "PUT", "/v0/profile/status", json: body).status
    }

    /// `DELETE /v0/profile/status`.
    public func clearStatus() async throws {
        _ = try await send("DELETE", "/v0/profile/status")
    }
}
