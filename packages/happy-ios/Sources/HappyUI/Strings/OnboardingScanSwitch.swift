#if canImport(UIKit)
extension Strings {
    enum OnboardingScanSwitch {
        static let confirm = "Switch"

        static func prompt(_ destination: OnboardingScan) -> (title: String, message: String) {
            switch destination {
            case .local: ("Switch to Self Hosted?", "This code pairs your phone directly with your computer.")
            case .cloud: ("Switch to Happy Cloud?", "This link opens your Happy Cloud servers.")
            case .phone: ("Switch to Happy Cloud?", "This code signs this phone in to Happy Cloud. You’ll confirm on your computer.")
            case .computer: ("Switch to computer sign-in?", "This code asks you to sign your computer in to a Happy Cloud server open on this phone.")
            case .invite: ("Switch to a Happy Cloud invite?", "This code opens an invitation to join a Happy Cloud server.")
            case .team: ("Switch to a team server?", "This code opens a team server or asks you to sign in to it.")
            case .newCLI: ("Switch to Happy CLI?", "This code creates a Happy CLI account and connects your computer to it.")
            case .connectCLI: ("Switch to Happy CLI?", "This code connects your computer to your Happy CLI account.")
            case .device: ("Switch to linking a device?", "This code gives another device access to your Happy CLI account.")
            case .sharedLink: ("Switch to a Happy link?", "This code opens shared content on a Happy server.")
            }
        }
    }
}
#endif
