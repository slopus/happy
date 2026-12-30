#if canImport(UIKit)
import Foundation
import HappyCore

extension Strings {
    enum AgentVoicePlugin {
        static let confirm = "Start a voice call?"
        static let microphoneDenied = "Microphone permission was denied. Allow microphone access for Happy in Settings to start a call."
        static let legacy = "Use legacy ElevenLabs"
        static let legacyRoute = "Legacy ElevenLabs"
        static let route = "Calls use"
        static let disabled = "Disabled"
        static let enabled = "Enabled"
        static let unavailable = "Unavailable"
        static let switchDetail = "Legacy calls use the voice time on this device and its subscription. They don’t use your server’s credits."
        static let noOffer = "Agent calls with server credits aren’t available for your account."
        static let changed = "The voice offer changed. Check the new price before starting a call."
        static func cost(_ offer: AgentVoiceOffer) -> String {
            "\(offer.formattedUSD(locale: AppLocalization.locale))/min from server credits. Billed by the second, rounded up to the next cent."
        }
    }
}
#endif
