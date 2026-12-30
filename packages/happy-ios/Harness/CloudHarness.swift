#if DEBUG
import HappyCore
import HappyUI
import UIKit

/// One of Happy Cloud's screens (`-cloudScreen start|connect|welcome|servers|create|connecting|email|code|invite`,
/// a name, an email or an invite link with `-cloudName`) under the account token in
/// `-cloudToken`, for device screenshots. `-cloudAccounts <origin>` sends
/// the welcome's sign-ins, and the account they make, to a stand-in for
/// the accounts service and the API alike (scripts/cloud-email-mock); on `email`,
/// `-cloudSend` then taps Send code and `-cloudCode <code>` types the code;
/// on `code`, `-cloudCode` types it straight in (a wrong one shows the toast).
@MainActor
final class CloudHarness {
    init(window: UIWindow, arguments: [String]) {
        func value(_ flag: String) -> String? { arguments.firstIndex(of: flag).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil } }
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/cloud-harness",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            // A launch's own accounts: nothing of an earlier one's.
            cloudDirectory: CloudDirectory(backend: HarnessKeychain()),
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) })
        let context = AppContext(account: account, variant: .development, version: "cloud-harness")
        let http: any HTTPTransport = value("-cloudAccounts").map { MockAccountsTransport(origin: $0) } ?? NoRedirectURLSessionTransport()
        window.rootViewController = CloudScreensPreview.make(context: context, token: value("-cloudToken") ?? "preview", screen: value("-cloudScreen") ?? "welcome",
                                                             name: value("-cloudName"), http: http, send: arguments.contains("-cloudSend"), code: value("-cloudCode"))
    }
}

/// Accounts kept in memory: an unsigned build has no Keychain.
private final class HarnessKeychain: AccountKeychainBackend, @unchecked Sendable {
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

/// The accounts service's and the API's requests, both sent to `origin`
/// instead.
private struct MockAccountsTransport: HTTPTransport {
    let origin: String
    let http = NoRedirectURLSessionTransport()

    func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        var request = request
        let url = request.url.absoluteString
        for real in [HappyCloud.accounts, HappyCloud.api] where url.hasPrefix(real) {
            if let moved = URL(string: origin + url.dropFirst(real.count)) { request.url = moved }
            break
        }
        return try await http.send(request)
    }
}
#endif
