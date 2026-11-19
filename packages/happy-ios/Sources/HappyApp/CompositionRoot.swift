#if canImport(UIKit)
import Foundation
import HappyAnalytics
import HappyCore
import HappyUI
import UIKit

/// Builds the real dependencies: credentials in expo-secure-store's Keychain
/// item, the server setting and the account's local settings in their own
/// defaults suites, and account stores in Application Support.
@MainActor
enum CompositionRoot {
    /// A headless Siri launch shares the pending context with the first scene.
    static var context: AppContext { callContext() }

    /// The app's context: the scene's, or one made for a call that rang
    /// before any scene connected (a launch for a VoIP push), which the
    /// scene then takes.
    private(set) static var current: AppContext?
    private static var waitingForScene = false

    static func sceneContext() -> AppContext {
        if let current, waitingForScene {
            waitingForScene = false
            return current
        }
        let made = makeContext()
        current = made
        return made
    }

    /// The context a call needs now, with or without a scene.
    static func callContext() -> AppContext {
        if let current { return current }
        let made = makeContext()
        current = made
        waitingForScene = true
        return made
    }

    /// The calls store of the server and member a call's push names: the
    /// accounts read first where nothing has yet.
    static func callsStore(for target: NotificationRouting.MessagingTarget) async -> HappyCallsStore? {
        let account = callContext().account
        // As the scene's coordinator restores them; a second call does nothing.
        await account.restore()
        let connections = account.agentConnections
        guard let id = target.connection(in: connections.accounts, userId: { connections.userId(for: $0) }, open: connections.activeID),
              let engine = connections.syncEngine(for: id) else { return nil }
        return engine.calls
    }

    static func makeContext(bundle: Bundle = .main) -> AppContext {
        let variant = AppVariant.current(bundle: bundle)
        let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "0.0.0"
        let account = NativeAccountFactory.make(
            version: version,
            directory: storeDirectory(),
            // No namespace on iOS: retain the exact RN-compatible items.
            backend: SecurityKeychainBackend(),
            appState: {
                await MainActor.run {
                    UIApplication.shared.applicationState == .background ? "background" : "active"
                }
            },
            deliveryActivity: { active in
                await MainActor.run {
                    if active { DeliveryLease.shared.acquire() } else { DeliveryLease.shared.release() }
                }
            }
        )
        account.agentConnections.startup = startup
        account.agentConnections.streamHold = { expired in
            await MainActor.run { () -> (@Sendable () async -> Void)? in
                let lease = EventStreamLease(expired: expired)
                guard lease.acquired else { return nil }
                return { await lease.end() }
            }
        }
        startAnalytics(bundle: bundle, variant: variant, version: version)
        let build = bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String
        let context = AppContext(account: account, variant: variant, version: version, build: build, isNewInstall: Analytics.shared.isNewInstall)
        #if HAPPY_SHARE
        // Built with the share extension (Share/FullApp.yml).
        if let app = bundle.bundleIdentifier { ShareExtensionFeed.start(context, group: ShareGroup(app: app)) }
        #endif
        return context
    }

    private static func startAnalytics(bundle: Bundle, variant: AppVariant, version: String) {
        #if DEBUG
        let debug = true
        #else
        let debug = false
        #endif
        Analytics.shared.launch(bundle: bundle, debug: debug, variant: variant, appVersion: version,
                                tablet: UIDevice.current.userInterfaceIdiom == .pad)
    }

    /// Application Support/Happy, as a path only: nothing touches the disk
    /// on the main thread at launch. The accounts code creates it, and marks
    /// it excluded from backups, off the main thread when it first reads or
    /// writes there (everything in it can be pulled again from the server,
    /// and the keys to read it are device-only anyway).
    /// The open computer's tunnel, started at launch (`startLink`) and taken by its engine.
    private static let startup = StartupLink()

    /// Connects the computer that opens, beside the scene and the account's restore.
    static func startLink() {
        startup.start(directory: storeDirectory(), credentials: KeychainAgentConnectionCredentialStore(backend: SecurityKeychainBackend()))
    }

    private static func storeDirectory() -> URL? {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first?
            .appendingPathComponent("Happy", isDirectory: true)
    }
}

/// Background time for a held event stream. The engine closes it at its
/// own deadline, before this runs out; if iOS ends the time first, the
/// stream is told to close and the task ends at once, as iOS requires.
@MainActor
private final class EventStreamLease {
    private var task: UIBackgroundTaskIdentifier = .invalid
    var acquired: Bool { task != .invalid }

    init(expired: @escaping @Sendable () -> Void) {
        task = UIApplication.shared.beginBackgroundTask(withName: "happy.events") { [weak self] in
            expired()
            self?.end()
        }
    }

    func end() {
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }
}

/// One background task for however many sends are in flight, so a send
/// that started in the foreground can finish after the app is backgrounded.
/// New sends don't start while backgrounded (`SyncEngine.setBackgrounded`).
@MainActor
final class DeliveryLease {
    static let shared = DeliveryLease()
    private var count = 0
    private var task: UIBackgroundTaskIdentifier = .invalid

    func acquire() {
        count += 1
        guard task == .invalid else { return }
        task = UIApplication.shared.beginBackgroundTask(withName: "happy.delivery") { [weak self] in
            // Out of time: iOS ends the task; the outbox retries the send
            // on the next launch or foreground.
            self?.end()
        }
    }

    func release() {
        count = max(0, count - 1)
        if count == 0 { end() }
    }

    private func end() {
        guard task != .invalid else { return }
        UIApplication.shared.endBackgroundTask(task)
        task = .invalid
    }
}
#endif
