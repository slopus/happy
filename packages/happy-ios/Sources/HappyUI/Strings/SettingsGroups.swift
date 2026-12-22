import Foundation

// The names of an agent connection's settings groups: desktop's sidebar
// headers (AppHappyAgentSettingsView's categories), word for word.
extension Strings {
    enum SettingsGroups {
        static var agents: String { L.native_settingsGroups_agents }
        static var team: String { L.native_settingsGroups_team }
    }
}
