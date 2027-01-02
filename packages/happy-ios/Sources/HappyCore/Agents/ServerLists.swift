import Foundation
import HappyWire

/// The two lists of a Happy Cloud server that links and an `@` name things
/// from: its computers and its repositories, each only as the server lists
/// it to this person. Read on demand (`Store.read(_:)`), never at launch.
public enum ServerList: CaseIterable, Hashable, Sendable {
    case computers, repositories

    /// What its links name.
    public var kind: HappyLink.Kind { self == .computers ? .computer : .repository }

    /// Said when something in it may have changed: it is read again.
    static let events: [String: [ServerList]] = [
        "runners.updated": [.computers], "compute.nodes.updated": [.computers],
        "repository.created": [.repositories], "repository.updated": [.repositories], "repository.deleted": [.repositories],
        "policies.changed": allCases,
    ]
}

/// A computer as a link and an `@` show it: none of the agents on it, whose
/// coming and going would draw every conversation again.
public struct ListedComputer: Equatable, Sendable {
    public var name: String
    public var os: String?
    public var status: Computer.Status

    public init(name: String, os: String? = nil, status: Computer.Status) {
        self.name = name
        self.os = os
        self.status = status
    }

    init(_ computer: Computer) { self.init(name: computer.displayName, os: computer.os, status: computer.status) }

    /// "macOS · Online".
    public var detail: String {
        [ComputePlatform.name(os), status.label].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

/// A repository as a link and an `@` show it (`GET /v0/repositories`).
public struct ListedRepository: Decodable, Equatable, Sendable {
    public var id: String
    public var name: String
    public var host: String?
    /// Its path on the host, `slopus/happy`.
    public var path: String?

    public init(id: String, name: String, host: String? = nil, path: String? = nil) {
        self.id = id
        self.name = name
        self.host = host
        self.path = path
    }

    /// "github.com/slopus/happy": never its URL, which may say more.
    public var detail: String? {
        let detail = [host, path].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: "/")
        return detail.isEmpty ? nil : detail
    }
}

extension ComputePlatform {
    /// Systems keep their names in every language.
    public static func name(_ os: String?) -> String? {
        switch os {
        case "macos": "macOS"
        case "linux": "Linux"
        case "windows": "Windows"
        default: os
        }
    }
}

extension Computer.Status {
    public var label: String {
        switch self {
        case .online: L.native_compute_status_online
        case .offline: L.native_compute_status_offline
        case .draining: L.native_compute_status_draining
        case .enrolling: L.native_compute_status_joining
        case .revoked: L.native_compute_status_removed
        }
    }
}

extension AgentClient {
    /// The repositories the server lists to the reader; one the phone can't
    /// read is skipped, never the whole list.
    public func repositories() async throws -> [ListedRepository] {
        struct Response: Decodable { let repositories: [Lossy<ListedRepository>] }
        return try await decode(Response.self, "GET", "/v0/repositories").repositories.compactMap(\.value)
    }
}
