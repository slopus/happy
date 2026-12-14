import Foundation

/// Setup desktop app, the last step after a Happy Cloud server's onboarding
/// walked on this phone: one per server connection, kept across launches
/// until it is answered, so a phone closed on it shows it again and one
/// answered never does.
///
/// - `offer` marks a server joined or created in the phone's own Happy
///   Cloud sign-in (`CloudScreens.enter`). A server signed in to from Happy
///   Desktop's code (`PhonePairing`) is never marked: its computer already
///   has it.
/// - `complete` answers it: Skip for now, or Happy Desktop's sign-in
///   approved from this phone (`AgentConnections.approveDesktopSignIn`),
///   wherever that was scanned.
///
/// Only connection ids are kept, in the app's defaults: nothing secret.
public final class SetupDesktopOffer: @unchecked Sendable {
    public static let shared = SetupDesktopOffer()
    /// Posted with the connection's `id` once an offer is answered by
    /// something other than its own screen (Happy Desktop's sign-in
    /// approved here), for the server's walk to go on.
    public static let answered = Notification.Name("happy.cloud.setupDesktop.answered")
    static let key = "happy.cloud.setupDesktop.pending.v1"

    private let defaults: UserDefaults
    private let lock = NSLock()

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    public func isPending(_ id: String) -> Bool { pending.contains(id) }

    public func offer(_ id: String) { change { $0.insert(id) } }

    public func complete(_ id: String) { change { $0.remove(id) } }

    /// `complete`, then tells whoever shows the offer.
    public func answer(_ id: String) {
        complete(id)
        NotificationCenter.default.post(name: Self.answered, object: nil, userInfo: ["id": id])
    }

    private var pending: Set<String> {
        lock.lock(); defer { lock.unlock() }
        return Set(defaults.stringArray(forKey: Self.key) ?? [])
    }

    private func change(_ update: (inout Set<String>) -> Void) {
        lock.lock(); defer { lock.unlock() }
        var ids = Set(defaults.stringArray(forKey: Self.key) ?? [])
        update(&ids)
        defaults.set(ids.sorted(), forKey: Self.key)
    }
}
