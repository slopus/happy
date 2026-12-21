import Foundation

extension Strings {
    /// A bot's asks of the Chief of Staff, in a held row's menu and on its
    /// profile (`ChiefOfStaffAsk.botAsks`), as desktop and Android say them.
    enum BotAsks {
        /// `chief`: the name the Chief of Staff goes by (`Session.chiefName`).
        static func picture(chief: String) -> String { L.native_botAsks_picture(name: chief) }
        static func rename(chief: String) -> String { L.native_botAsks_rename(name: chief) }
    }
}
