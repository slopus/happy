import Foundation
import HappyWire

/// One team's page (`GET /v0/teams/:teamId`, happy-cluster API.md "Teams,
/// members and permissions"): the team and everyone in it, each with the
/// direct memberships that put them there (`via`: the team itself, or a
/// team inside it).
public struct TeamPage: Decodable, Equatable, Sendable {
    public struct Member: Decodable, Equatable, Sendable {
        public var accountId: String
        public var userId: String?
        public var name: String?
        public var via: [String]

        public init(accountId: String, userId: String? = nil, name: String? = nil, via: [String] = []) {
            self.accountId = accountId
            self.userId = userId
            self.name = name
            self.via = via
        }

        enum CodingKeys: String, CodingKey { case accountId, userId, name, via }

        public init(from decoder: Decoder) throws {
            let container = try decoder.container(keyedBy: CodingKeys.self)
            accountId = try container.decode(String.self, forKey: .accountId)
            userId = (try? container.decodeIfPresent(String.self, forKey: .userId)) ?? nil
            name = (try? container.decodeIfPresent(String.self, forKey: .name)) ?? nil
            via = ((try? container.decodeIfPresent([Lossy<String>].self, forKey: .via)) ?? nil)?.compactMap(\.value) ?? []
        }

        /// In `team` themselves, not only through a team inside it: the
        /// ones a removal from it takes out.
        public func direct(in team: String) -> Bool { via.isEmpty || via.contains(team) }
    }

    public var team: Team
    public var members: [Member]

    public init(team: Team, members: [Member] = []) {
        self.team = team
        self.members = members
    }

    enum CodingKeys: String, CodingKey { case team, members }

    /// Someone it can't read is left out.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        team = try container.decode(Team.self, forKey: .team)
        members = ((try? container.decodeIfPresent([Lossy<Member>].self, forKey: .members)) ?? nil)?.compactMap(\.value) ?? []
    }
}

/// Why a change to a team or a member was refused, as the server's `code`
/// says (API.md's table); its words are for people and come along.
public enum TeamChangeRefusal: Error, Equatable, Sendable {
    /// `If-Match` was stale: someone changed the team meanwhile.
    case changed
    /// `owners` or `members`, which nobody changes.
    case builtIn
    /// Not theirs to change (`forbidden`, `not_held`, `not_owner`).
    case notAllowed(String?)
    /// The last owner keeps the flag (`last_owner`).
    case lastOwner
    /// Refused as asked: a name, a taken ID, too many teams.
    case refused(String?)
    /// Not on the server any more.
    case notFound

    static func of(_ error: Error) -> Error {
        guard case AgentClientError.status(let status, let code, let message) = error else { return error }
        switch (status, code) {
        case (409, "conflict"?): return Self.changed
        case (_, "derived_team"?): return Self.builtIn
        case (403, _): return Self.notAllowed(message)
        case (409, "last_owner"?): return Self.lastOwner
        case (404, _): return Self.notFound
        case (400..<500, _) where status != 401: return Self.refused(message)
        default: return error
        }
    }
}

public extension AgentClient {
    /// A team and everyone in it.
    func teamPage(_ teamId: String) async throws -> TeamPage {
        do { return try await decode(TeamPage.self, "GET", "/v0/teams/\(Self.escape(teamId))") }
        catch { throw TeamChangeRefusal.of(error) }
    }

    /// Makes a team of nobody yet, its ID made from its name.
    func createTeam(name: String, mutationId: String = ClientID.make()) async throws -> Team {
        struct Response: Decodable { var team: Team }
        do {
            return try await decode(Response.self, "POST", "/v0/teams", json: .object(["name": .string(name), "mutationId": .string(mutationId)])).team
        } catch { throw TeamChangeRefusal.of(error) }
    }

    /// Renames `team` at the version it was read at; one that lost a race
    /// reads the newer version and renames that, once.
    func renameTeam(_ team: Team, to name: String, mutationId: String = ClientID.make()) async throws -> Team {
        struct Response: Decodable { var team: Team }
        let path = "/v0/teams/\(Self.escape(team.id))"
        var version = team.version
        for attempt in 0..<2 {
            guard let current = version else { throw TeamChangeRefusal.builtIn }
            do {
                let response = try await send("PATCH", path, json: .object(["name": .string(name), "mutationId": .string(mutationId)]), headers: ["If-Match": current])
                guard let read = try? JSONDecoder().decode(Response.self, from: response.body) else { throw AgentClientError.invalidResponse }
                return read.team
            } catch AgentClientError.status(409, "conflict", _) where attempt == 0 {
                version = try await teamPage(team.id).team.version
            } catch {
                throw TeamChangeRefusal.of(error)
            }
        }
        throw TeamChangeRefusal.changed
    }

    /// Deletes `team` at the version it was read at. A stale one is
    /// `changed`, never retried: what was confirmed is not what is there.
    func deleteTeam(_ team: Team) async throws {
        guard let version = team.version else { throw TeamChangeRefusal.builtIn }
        do { _ = try await send("DELETE", "/v0/teams/\(Self.escape(team.id))", headers: ["If-Match": version]) }
        catch { throw TeamChangeRefusal.of(error) }
    }

    /// Puts someone in `teamId` themselves, or takes them out; the team's
    /// page as it is after.
    func setPerson(_ accountId: String, in teamId: String, _ inside: Bool) async throws -> TeamPage {
        do {
            let response = try await send(inside ? "PUT" : "DELETE", "/v0/teams/\(Self.escape(teamId))/people/\(Self.escape(accountId))")
            guard let page = try? JSONDecoder().decode(TeamPage.self, from: response.body) else { throw AgentClientError.invalidResponse }
            return page
        } catch { throw TeamChangeRefusal.of(error) }
    }

    /// Sets the custom teams someone is directly in, all at once; the
    /// teams the server says they are in after.
    func setTeams(of accountId: String, _ teams: [String], mutationId: String = ClientID.make()) async throws -> [String] {
        struct Response: Decodable { struct Member: Decodable { var teams: [String] }; var member: Member }
        do {
            let body: JSONValue = .object(["teams": .array(teams.map(JSONValue.string)), "mutationId": .string(mutationId)])
            return try await decode(Response.self, "PUT", "/v0/members/\(Self.escape(accountId))/teams", json: body).member.teams
        } catch { throw TeamChangeRefusal.of(error) }
    }

    /// Gives or takes someone's owner flag, which only an owner may.
    func setOwner(_ accountId: String, _ owner: Bool, mutationId: String = ClientID.make()) async throws {
        do {
            _ = try await send("PATCH", "/v0/members/\(Self.escape(accountId))", json: .object(["owner": .bool(owner), "mutationId": .string(mutationId)]))
        } catch { throw TeamChangeRefusal.of(error) }
    }

    /// Takes someone off the server (`members.manage`). Leaving is not
    /// this: the server sends one's own account to `/v0/members/leave`.
    func removeMember(_ accountId: String) async throws {
        do { _ = try await send("DELETE", "/v0/members/\(Self.escape(accountId))") }
        catch { throw TeamChangeRefusal.of(error) }
    }
}
