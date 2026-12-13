import Foundation
import HappyWire

/// Where a Happy link that came from outside the app (another app, a
/// browser, the system) opens, per the edge SSO contract: only on the
/// connection whose installation it names (`happy://<instanceId>/…`),
/// never on another one. A link naming no installation isn't opened at all.
/// A link.happy.page share link opens as the instance link it carries; a
/// Happy Cloud server's web link (`CloudWebLink`) only on the connection
/// signed in to the server it names.
public enum InstanceLinkRoute: Equatable, Sendable {
    /// Not a Happy entity or file link: someone else's to read.
    case notALink
    /// A Happy link that opens nothing from outside: one naming no
    /// installation, or a malformed one.
    case notOpened
    /// An installation this phone isn't connected to.
    case unknownInstance
    /// A Happy Cloud server, by name, this phone isn't signed in to.
    case unknownServer(String)
    /// That connection, and what to show there.
    case open(connection: String, link: HappyLink)

    /// `connections` with the instance IDs they last reported; `active`
    /// wins when more than one is the same installation.
    public static func route(_ text: String, connections: [AgentConnection], active: String?) -> InstanceLinkRoute {
        if let link = CloudWebLink.parse(text), let name = link.server {
            guard let chosen = connection(server: HappyCloud.server(named: name), in: connections, active: active) else { return .unknownServer(name) }
            return .open(connection: chosen, link: link)
        }
        let text = HappyShareLink.parse(text)?.url ?? text
        guard let link = HappyLink(text) else {
            // The app's own `happy://` routes (pairing, OAuth) aren't these.
            guard let host = URLComponents(string: text)?.host, HappyLink.isInstanceID(host) || text.lowercased().hasPrefix("happy-file:") else { return .notALink }
            return .notOpened
        }
        guard let instance = link.instanceId else { return .notOpened }
        guard let chosen = connection(for: instance, in: connections, active: active) else { return .unknownInstance }
        return .open(connection: chosen, link: link)
    }

    /// The connection to the installation `instance`: `active` when that is
    /// one, else one still signed in, else any.
    public static func connection(for instance: String, in connections: [AgentConnection], active: String?) -> String? {
        chosen(connections.filter { $0.instanceId == instance }, active: active)
    }

    /// The connection signed in to the team server at `server`, chosen the same way.
    public static func connection(server: String, in connections: [AgentConnection], active: String?) -> String? {
        chosen(connections.filter { $0.server == server }, active: active)
    }

    private static func chosen(_ matches: [AgentConnection], active: String?) -> String? {
        (matches.first(where: { $0.id == active }) ?? matches.first(where: { !$0.revoked }) ?? matches.first)?.id
    }
}
