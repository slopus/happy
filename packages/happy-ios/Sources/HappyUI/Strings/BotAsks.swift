import Foundation

extension Strings {
    /// A bot's asks of the Chief of Staff, in a held row's menu and on its
    /// profile (`ChiefOfStaffAsk.botAsks`), as desktop and Android say them.
    enum BotAsks {
        static var picture: String { L.native_botAsks_picture }
        static var rename: String { L.native_botAsks_rename }
    }
}
