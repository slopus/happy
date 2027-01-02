import Foundation
import HappyWire

/// An endpoint a plugin's setup may pick (`GET
/// /v0/plugins/endpoint-options`): an endpoint secret, or a Happy tunnel's
/// route. Its secret's ID is what the form sends, and is never shown.
public struct PluginEndpoint: Decodable, Equatable, Sendable, Identifiable {
    public struct Tunnel: Decodable, Equatable, Sendable {
        public var name: String
        public var online: Bool
        public init(name: String, online: Bool) { self.name = name; self.online = online }

        enum CodingKeys: String, CodingKey { case name, online }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? ""
            online = (try? c.decodeIfPresent(Bool.self, forKey: .online)) ?? false
        }
    }

    /// Why one can't be picked. `other`: a reason this app doesn't know.
    public enum Reason: Equatable, Sendable {
        /// The member's own secret, for the team's installation.
        case personal
        case severalHosts
        case tunnelRemoved
        case other
    }

    /// The secret's.
    public var id: String
    public var name: String
    /// May be a pattern (`*.example.com`) where it covers several hosts.
    public var host: String
    public var port: Int
    /// The tunnel it goes through; nil for one reached directly.
    public var tunnel: Tunnel?
    /// Nil where it can be picked.
    public var reason: Reason?

    public var usable: Bool { reason == nil }

    public init(id: String, name: String, host: String, port: Int = 443, tunnel: Tunnel? = nil, reason: Reason? = nil) {
        self.id = id; self.name = name; self.host = host; self.port = port; self.tunnel = tunnel; self.reason = reason
    }

    enum CodingKeys: String, CodingKey { case secretId, name, host, port, tunnel, usable, reason }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .secretId)
        host = try c.decode(String.self, forKey: .host)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)).flatMap { $0.isEmpty ? nil : $0 } ?? host
        port = (try? c.decodeIfPresent(Int.self, forKey: .port)) ?? 443
        tunnel = try? c.decodeIfPresent(Tunnel.self, forKey: .tunnel)
        let usable = (try? c.decodeIfPresent(Bool.self, forKey: .usable)) ?? true
        let why = try? c.decodeIfPresent(String.self, forKey: .reason)
        reason = switch why {
        case _ where usable: nil
        case "personal": .personal
        case "several_hosts": .severalHosts
        case "tunnel_removed": .tunnelRemoved
        default: .other
        }
    }

    /// Its host, with its port unless that is https's own.
    public var address: String { port == 443 ? host : "\(host):\(port)" }

    /// Whether every word of `query` is in its name, address or tunnel.
    public func matches(_ query: String) -> Bool {
        let text = [name, address, tunnel?.name ?? ""].joined(separator: "\n")
        return query.split(whereSeparator: \.isWhitespace).allSatisfy { text.localizedStandardContains($0) }
    }

    /// The events after which the list is read again: the server's secrets,
    /// the member's own, and tunnels made, removed, online or offline. A
    /// policy change may send none, so opening the list reads it too.
    public static let refreshEvents = ["cluster_secrets.changed", "cluster_secret.", "tunnels.changed"]
}

extension AgentClient {
    /// What a setup may pick, as the server sorts it, for the member's own
    /// installation (`own`) or the team's. Nil from a server without the
    /// list (`404`): the field is typed there.
    public func pluginEndpoints(own: Bool) async throws -> [PluginEndpoint]? {
        struct Response: Decodable { var options: [Lossy<PluginEndpoint>] }
        do {
            return try await decode(Response.self, "GET", "/v0/plugins/endpoint-options?owner=\(own ? "me" : "team")").options.compactMap(\.value)
        } catch AgentClientError.status(404, _, _) { return nil }
    }

    /// What an installation is set up with, by its method's field keys: an
    /// endpoint's secret ID, a plain field's text, never a secret's. Empty
    /// where there is nothing, or the server doesn't say or refuses to.
    public func currentPluginSetup(_ id: String) async throws -> [String: String] {
        struct Response: Decodable {
            var endpoints: [String: String]?
            var values: [String: String]?
        }
        do {
            let set = try await decode(Response.self, "GET", Self.installation(id))
            return (set.values ?? [:]).merging(set.endpoints ?? [:]) { _, endpoint in endpoint }
        } catch AgentClientError.status(let status, _, _) where status == 403 || status == 404 { return [:] }
    }
}
