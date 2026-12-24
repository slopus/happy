import Foundation

/// An agent connection's Settings: the Support Happy row under Profile and
/// the Voice page (`AgentVoiceViewController`). New with the native apps:
/// happy-app has no such rows, so nothing here is in en.ts.
extension Strings {
    enum AgentVoice {
        static var supportTitle: String { L.native_agentVoice_supportTitle }
        static var supportLine: String { L.native_agentVoice_supportLine(voiceHours: "\(Strings.Offer.voiceHours)") }
        static var supportSpoken: String { L.native_agentVoice_supportSpoken(voiceHours: "\(Strings.Offer.voiceHours)") }
        // The same row for a subscriber.
        static var supportThanksTitle: String { L.native_agentVoice_supportThanksTitle }
        static var supportManage: String { L.native_agentVoice_supportManage }
        static var supportThanksSpoken: String { L.native_agentVoice_supportThanksSpoken }

        // The sheet the row opens (`SupportSheetViewController`): about Happy; voice is what a pledge comes with.
        static var sheetTitle: String { L.native_agentVoice_sheetTitle }
        static var sheetReplay: String { L.native_agentVoice_sheetReplay }
        static var sheetBody: String { L.native_agentVoice_sheetBody(voiceHours: "\(Strings.Offer.voiceHours)") }
        static func sheetPrice(_ price: String) -> String { L.native_agentVoice_sheetPrice(price: price) }
        static var sheetNotYet: String { L.native_agentVoice_sheetNotYet }
        static func sheetSubscribed(_ price: String) -> String { L.native_agentVoice_sheetSubscribed(price: price) }
        static var sheetSubscribedNoPrice: String { L.native_agentVoice_sheetSubscribedNoPrice }
        static var sheetThanks: String { L.native_agentVoice_sheetThanks }
        static var sheetPreviewMessage: String { L.native_agentVoice_sheetPreviewMessage }

        static var title: String { L.native_agentVoice_title }
        static func minutesLeft(_ minutes: Int) -> String { L.native_agentVoice_minutesLeft(minutes: minutes) }
        static var usedUp: String { L.native_agentVoice_usedUp }

        static var plan: String { L.native_agentVoice_plan }
        static var free: String { L.native_agentVoice_free }
        static var freeTime: String { L.native_agentVoice_freeTime }
        static var freeTimeValue: String { L.native_agentVoice_freeTimeValue }
        static var left: String { L.native_agentVoice_left }
        static func minutes(_ minutes: Int) -> String { L.native_agentVoice_minutes(minutes: minutes) }
        static var back: String { L.native_agentVoice_back }
        static var about: String { L.native_agentVoice_about }

        static var subscribe: String { L.native_agentVoice_subscribe(voiceHours: "\(Strings.Offer.voiceHours)") }
        static func perMonth(_ price: String) -> String { L.native_agentVoice_perMonth(price: price) }
        static var previewFooter: String { L.native_agentVoice_previewFooter(voiceHours: "\(Strings.Offer.voiceHours)") }
        static var notYet: String { L.native_agentVoice_notYet }
        static var notYetHint: String { L.native_agentVoice_notYetHint }
        static var comingFooter: String { L.native_agentVoice_comingFooter(voiceHours: "\(Strings.Offer.voiceHours)") }
        static var restoreHint: String { L.native_agentVoice_restoreHint }
    }
}
