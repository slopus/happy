import Foundation
import HappyCore

extension Strings {
    /// A computer's Settings › Agents: what a new session starts on, in
    /// desktop's words (General › New sessions), its rows title-cased.
    enum NewSessions {
        static var startOn: String { L.native_newSessions_startOn }
        static var defaultModel: String { L.native_newSessions_defaultModel }
        static var defaultEffort: String { L.native_newSessions_defaultEffort }
        static var defaultAccess: String { L.native_newSessions_defaultAccess }
        static var reading: String { L.native_newSessions_reading }

        static func start(_ start: ModelPreferences.Start) -> String {
            switch start {
            case .lastSession: L.native_newSessions_start_lastSession
            case .defaultModel: L.native_newSessions_start_defaultModel
            }
        }

        static func startFooter(_ start: ModelPreferences.Start) -> String {
            switch start {
            case .lastSession: L.native_newSessions_startFooter_lastSession
            case .defaultModel: L.native_newSessions_startFooter_defaultModel
            }
        }

        static func modelFooter(_ start: ModelPreferences.Start) -> String {
            switch start {
            case .lastSession: L.native_newSessions_modelFooter_lastSession
            case .defaultModel: L.native_newSessions_modelFooter_defaultModel
            }
        }

        static var accessFooter: String { L.native_newSessions_accessFooter }
    }
}
