import Foundation

// The effort list's Speed and Harness sections, in desktop's words.
// English only, as desktop is.
extension Strings {
    enum RouteSpeed {
        static let harness = "Harness"
        /// A model with one speed, where Fast is offered on other routes.
        static let standardOnly = "Speed · Standard"
        static let fastNotHere = "Fast isn't offered here"
        /// A harness picked that can't keep the speed (Fast): it goes back.
        static func notOffered(_ speed: String, on route: String) -> String { "\(speed) isn't offered on \(route). Using Standard." }
        /// A route's speeds, as its line ends with them: "Standard · Fast".
        static func speeds(_ names: [String]) -> String { names.joined(separator: " · ") }
        static let selectEffortSpeedAndHarness = "Select effort, speed and harness"
    }
}
