import Foundation
import HappyCore

extension Strings {
    /// A personal bot's settings on a Happy Cloud server (`BotSettingsViewController`).
    enum Bots {
        static var editTitle: String { L.native_bots_editTitle }
        static var editRow: String { L.native_bots_editRow }
        static var name: String { L.native_bots_name }
        static var instructions: String { L.native_bots_instructions }
        static var instructionsPlaceholder: String { L.native_bots_instructionsPlaceholder }
        static var changePhoto: String { L.native_bots_changePhoto }
        static var choosePhoto: String { L.native_bots_choosePhoto }
        static var removePhoto: String { L.native_bots_removePhoto }
        /// A bot the person may only rename: its name and picture (not in en.ts).
        static var renameAbout: String { L.native_bots_renameAbout }
        static var save: String { L.native_bots_save }
        static var tryAgain: String { L.native_bots_tryAgain }
        static var about: String { L.native_bots_about }
        static var loadFailed: String { L.native_bots_loadFailed }
        static var saveFailed: String { L.native_bots_saveFailed }
        static var notAllowed: String { L.native_bots_notAllowed }
        static var changedElsewhere: String { L.native_bots_changedElsewhere }
        static func problem(_ problem: BotEdit.Problem) -> String {
            switch problem {
            case .nameMissing: L.native_bots_problem_nameMissing
            case .nameTooLong: L.native_bots_problem_nameTooLong(nameLimit: "\(BotEdit.nameLimit)")
            case .instructionsTooLong: L.native_bots_problem_instructionsTooLong(botEdit: "\(BotEdit.instructionsLimit / 1024)")
            }
        }
        static var discardTitle: String { L.native_bots_discardTitle }
        static var discard: String { L.native_bots_discard }
        static var keepEditing: String { L.native_bots_keepEditing }
    }
}
