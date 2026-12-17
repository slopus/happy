#if canImport(UIKit)
import Foundation
import HappyCore

/// Happy Calls' place in the app's launch.
public enum HappyCallsApp {
    /// Gives every call its media, where this build has the calls core.
    /// Without it a call is joined and says it can't send or play audio.
    @MainActor
    public static func launch() {
        #if canImport(HappyCallsCore)
        HappyCallMediaEngine.install()
        #endif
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
#endif
