#if canImport(UIKit)
import Foundation
import HappyCore
import os
import PushKit

/// Happy Calls' place in the app's launch: every call's media, and PushKit,
/// whose VoIP pushes ring calls while the app is closed.
public enum HappyCallsApp {
    /// This install's PushKit token, for the servers' `callToken` (`CloudPush`).
    public static let voipTokens = VoIPTokenSource()

    /// From `application(_:didFinishLaunchingWithOptions:)`: PushKit hands a
    /// push only to a registry made by then, in a launch for that push.
    @MainActor
    public static func launch() {
        #if canImport(HappyCallsCore)
        HappyCallMediaEngine.install()
        #endif
        HappyCallPushes.shared.start()
    }

    #if DEBUG
    /// A call's media against a bare relay (`HappyCallsTrial`), when the launch asks.
    @MainActor
    public static func trialIfAsked() {
        #if canImport(HappyCallsCore)
        HappyCallsTrial.startIfAsked()
        #endif
    }
    #endif
}

/// PushKit's VoIP pushes: each one told to CallKit at once (`HappyCallKit`),
/// and the token kept for the servers.
@MainActor
final class HappyCallPushes: NSObject, PKPushRegistryDelegate {
    static let shared = HappyCallPushes()
    private var registry: PKPushRegistry?

    func start() {
        guard registry == nil else { return }
        let registry = PKPushRegistry(queue: .main)
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
        self.registry = registry
    }

    nonisolated func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
        guard type == .voIP else { return }
        let token = credentials.token
        Task { await HappyCallsApp.voipTokens.didUpdate(token) }
    }

    nonisolated func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        guard type == .voIP else { return }
        Task { await HappyCallsApp.voipTokens.didInvalidate() }
    }

    /// On the main queue, the registry's: CallKit is told before this returns.
    nonisolated func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType,
                                  completion: @escaping () -> Void) {
        nonisolated(unsafe) let data = payload.dictionaryPayload
        nonisolated(unsafe) let completion = completion
        MainActor.assumeIsolated {
            HappyCallKit.shared.received(data, completion: { completion() })
        }
    }
}

/// Calls' own log: what the media and CallKit did, never a relay URL or key.
enum HappyCallMediaLog {
    static let log = Logger(subsystem: "app.happy.calls", category: "media")
    static func note(_ message: String) {
        log.notice("\(message, privacy: .public)")
    }
}
#endif
