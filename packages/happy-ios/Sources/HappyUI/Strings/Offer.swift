import Foundation
import HappyCore

/// The offer sheets' and Settings' Subscribe and Restore (`Offers`). New
/// with the native apps: happy-app's are inside RevenueCat's hosted paywall,
/// so nothing here is in en.ts.
extension Strings {
    enum Offer {
        static var voiceHours: Int { AppVariant.current().monthlyVoiceHours }
        static var restore: String { L.native_offer_restore }
        static var manage: String { L.native_offer_manage }
        static var subscribed: String { L.native_offer_subscribed }
        static var includedVoice: String { L.native_offer_includedVoice }
        static var includedValue: String { L.native_offer_includedValue(voiceHours: "\(voiceHours)") }
        static var voiceFooter: String { L.native_offer_voiceFooter(voiceHours: "\(voiceHours)") }
        static var unconfirmedNote: String { L.native_offer_unconfirmedNote }
        static var paidUsedNote: String { L.native_offer_paidUsedNote(voiceHours: "\(voiceHours)") }
        static func paidUsedNote(_ when: String) -> String { L.native_offer_paidUsedNote_2(voiceHours: "\(voiceHours)", when: when) }

        static var pendingTitle: String { L.native_offer_pendingTitle }
        static var pendingMessage: String { L.native_offer_pendingMessage }
        static var failedTitle: String { L.native_offer_failedTitle }
        static var failedMessage: String { L.native_offer_failedMessage }
        static var unconfirmedTitle: String { L.native_offer_unconfirmedTitle }
        static var unconfirmedMessage: String { L.native_offer_unconfirmedMessage }
        static var restoredTitle: String { L.native_offer_restoredTitle }
        static var nothingTitle: String { L.native_offer_nothingTitle }
        static var nothingMessage: String { L.native_offer_nothingMessage }
        static var restoreFailedTitle: String { L.native_offer_restoreFailedTitle }
        static var restoreFailedMessage: String { L.native_offer_restoreFailedMessage }
    }
}
