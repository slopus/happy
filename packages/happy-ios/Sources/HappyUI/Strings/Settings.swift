import Foundation
import HappyCore

// V2 settings and the link sheet: the rows a profile's page shows
// beside the ones happy-app names (`Strings.Settings`), and adding a
// computer. English only, as the rest of V2 is.
extension Strings {
    public static var voice: String { L.native_settings_voice }
    public static var connectTerminal: String { L.native_settings_connectTerminal }
    public static var enterTerminalURL: String { L.native_settings_enterTerminalURL }
    public static var connect: String { L.native_settings_connect }
    public static var connected: String { L.native_settings_connected }

    // The link sheet: a computer straight to this phone, or by the relay.
    public static var linkTitle: String { L.native_settings_linkTitle }
    /// The last of its steps, after the relay checklist's two.
    public static var linkScanStep: String { L.native_settings_linkScanStep }
    public static var linkScanBody: String { L.native_settings_linkScanBody }
    public static var experiments: String { L.native_settings_experiments }
    public static var turnOn: String { L.native_settings_turnOn }
    public static var relay: String { L.native_settings_relay }
    public static var direct: String { L.native_settings_direct }
    public static var beta: String { L.native_settings_beta }
    /// Under About while developer mode is on: Version's ten taps turn it off as they turned it on.
    public static var developerModeFooter: String { L.native_settings_developerModeFooter }
}
