import Foundation

// The phone's drawer (Steve): Home and Settings are the app's own words;
// the rest is VoiceOver's.
extension Strings {
    enum Drawer {
        static var home: String { L.common_home }
        static var settings: String { Strings.NewSession.settings }
        static var open: String { L.native_drawer_open }
        static var close: String { L.native_drawer_close }
    }
}
