#if canImport(UIKit)
import Foundation
@testable import HappyCore
@testable import HappyUI

/// A Keychain in memory, for the accounts a test signs in to.
final class MemoryKeychain: AccountKeychainBackend, @unchecked Sendable {
    private let lock = NSLock()
    private var items: [KeychainItemQuery: Data] = [:]

    func accounts(service: String) throws -> [String] {
        lock.withLock { items.keys.filter { $0.service == service }.map { String(decoding: $0.account, as: UTF8.self) } }
    }
    func copyData(_ query: KeychainItemQuery) throws -> Data? { lock.withLock { items[query] } }
    func add(_ query: KeychainItemQuery, data: Data, accessibility: KeychainAccessibility) throws -> KeychainAddResult {
        lock.withLock {
            guard items[query] == nil else { return .duplicate }
            items[query] = data
            return .added
        }
    }
    func update(_ query: KeychainItemQuery, data: Data) throws { lock.withLock { items[query] = data } }
    func delete(_ query: KeychainItemQuery) { lock.withLock { items[query] = nil } }
    func removeAccount(_ query: KeychainItemQuery) throws { delete(query) }
}

/// Happy Cloud for one account: who it is and its servers (nil: the list
/// can't be read), and nothing else.
struct ListedCloud: HTTPTransport {
    var id = "alex"
    var servers: [String]? = []

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        let account = #""account":{"id":"\#(id)","username":"\#(id)","email":"\#(id)@example.com"}"#
        switch (request.url.path, servers) {
        case ("/v1/me", _): return HTTPResponse(status: 200, body: Data("{\(account)}".utf8))
        case ("/v1/servers", let servers?):
            let list = servers.map { #"{"id":"\#($0)","name":"\#($0)","url":"","role":"owner"}"# }.joined(separator: ",")
            return HTTPResponse(status: 200, body: Data("{\(account),\"servers\":[\(list)]}".utf8))
        default: return HTTPResponse(status: 503, body: Data())
        }
    }
}

extension CloudDirectory {
    static func inMemory() -> CloudDirectory { CloudDirectory(backend: MemoryKeychain(), http: ListedCloud(servers: nil)) }
}

extension CloudAccount {
    /// A session a `CloudDirectory` can keep.
    static func savable(token: String = "account", http: any HTTPTransport) -> CloudAccount {
        preview(token: token, refreshToken: "refresh-" + token, http: http)
    }
}
#endif
