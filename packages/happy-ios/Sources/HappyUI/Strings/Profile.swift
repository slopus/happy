import Foundation
import HappyCore

// The person's own profile on a computer, and the two rows that ask the
// agent to change its own name or picture. English only, as the rest of V2 is.
extension Strings {
    enum Profile {
        /// happy-app's `settingsAccount.profile` and `.name`.
        static var title: String { L.native_profile_title }
        static var name: String { L.native_profile_name }
        static var changePhoto: String { L.native_profile_changePhoto }
        static var removePhoto: String { L.native_profile_removePhoto }
        static var couldNotSave: String { L.native_profile_couldNotSave }
        static var couldNotChangePhoto: String { L.native_profile_couldNotChangePhoto }
        static var couldNotRemovePhoto: String { L.native_profile_couldNotRemovePhoto }
    }

    static var changeAgentName: String { L.native_profile_changeAgentName }
    static var changeAgentAvatar: String { L.native_profile_changeAgentAvatar }

    // The menu on the agent's picture, on its connection's Settings.
    enum AgentMenu {
        static var button: String { L.native_agentMenu_button }
        static var changeAvatar: String { L.native_agentMenu_changeAvatar }
        static var editName: String { L.native_agentMenu_editName }
    }

    // "Edit name" on a Happy Cloud server: the server's own name.
    enum ServerName {
        static var title: String { L.native_serverName_title }
        static var message: String { L.native_serverName_message }
        static var save: String { L.native_serverName_save }
        static var couldNotSave: String { L.native_serverName_couldNotSave }
    }
}
