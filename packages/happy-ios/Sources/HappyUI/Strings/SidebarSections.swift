import Foundation
import HappyCore

extension Strings {
    /// What a sidebar heading's "+" says to VoiceOver (`Row.add`).
    enum SectionAdd {
        static func label(_ add: HappyCore.SectionAdd) -> String {
            switch add {
            case .bot: "New Bot"
            case .task: "New Task"
            case .channel: "Add Channels"
            case .directMessage: "New Message"
            case .folder: "New Folder"
            case .page: "New Page"
            }
        }
    }
}
