import Foundation
import HappyCore

extension Strings {
    /// What a sidebar heading's "+" says to VoiceOver (`Row.add`).
    enum SectionAdd {
        static func label(_ add: HappyCore.SectionAdd) -> String {
            switch add {
            case .bot: L.native_sectionAdd_label_bot
            case .task: L.native_sectionAdd_label_task
            case .channel: L.native_sectionAdd_label_channel
            case .directMessage: L.native_sectionAdd_label_directMessage
            }
        }
    }
}
