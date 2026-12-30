import Foundation
import HappyCore

extension Strings {
    /// What VoiceOver says of a Gen UI's controls beyond their labels. Not
    /// in happy-app's catalogs: every language's are in
    /// `TranslationCatalog.nativeSources` (`genUISources`).
    enum GenUI {
        /// A choice that was made.
        static var selected: String { L.native_genui_selected }
        /// A button whose action can't run where it is shown.
        static var unavailable: String { L.native_genui_unavailable }
        /// A secret action whose form saved.
        static var saved: String { L.native_genui_saved }
        /// A plugin action whose plugin was set up, and its agent told.
        static var setUp: String { L.native_genui_setUp }
        /// A handbook review whose pages were applied.
        static var applied: String { L.native_genui_applied }
        /// A capped chart's control: the chart at its full height, and back.
        static var expandChart: String { L.native_genui_expandChart }
        static var collapseChart: String { L.native_genui_collapseChart }
        /// An element whose action failed.
        static var failed: String { L.native_genui_failed }
        /// The outcome row a Gen UI action's message is drawn as, by what it
        /// came to; `title` is the plugin's or the secret's name, or the
        /// handbook pages'.
        static func result(_ result: GenUIActionResult) -> String {
            let title = result.title.flatMap { $0.isEmpty ? nil : $0 } ?? result.element
            if result.isFailure { return L.native_genui_result_failed(title: title) }
            if result.isPlugin { return L.native_genui_result_setUp(title: title) }
            if result.isHandbookApply { return L.native_genui_result_applied(title: title) }
            return L.native_genui_result_saved(title: title)
        }
    }
}

extension Strings {
    /// The Happy Agent secret form a Gen UI `secret` action opens
    /// (`GenUISecretFormViewController`). Not in happy-app's catalogs: every
    /// language's are in `TranslationCatalog.nativeSources` (`genUISecretSources`).
    enum GenUISecret {
        static var newTitle: String { L.native_genuiSecret_newTitle }
        static var changeTitle: String { L.native_genuiSecret_changeTitle }
        static var addedTitle: String { L.native_genuiSecret_addedTitle }
        static var updatedTitle: String { L.native_genuiSecret_updatedTitle }
        static var done: String { L.native_genuiSecret_done }
        static var name: String { L.native_genuiSecret_name }
        static var namePlaceholder: String { L.native_genUISecret_namePlaceholder }
        static var nameProblem: String { L.native_genuiSecret_nameProblem }
        static var checking: String { L.native_genuiSecret_checking }
        static var changes: String { L.native_genuiSecret_changes }
        static var managed: String { L.native_genuiSecret_managed }
        static var description: String { L.native_genuiSecret_description }
        static var descriptionPlaceholder: String { L.native_genuiSecret_descriptionPlaceholder }
        static var descriptionProblem: String { L.native_genuiSecret_descriptionProblem }
        static var variables: String { L.native_genuiSecret_variables }
        static var variableName: String { L.native_genuiSecret_variableName }
        static var variablePlaceholder: String { L.native_genUISecret_variablePlaceholder }
        static var value: String { L.native_genuiSecret_value }
        static var keepPlaceholder: String { L.native_genuiSecret_keepPlaceholder }
        static var valueMissing: String { L.native_genuiSecret_valueMissing }
        static var remove: String { L.native_genuiSecret_remove }
        static func removeNamed(_ name: String) -> String {
            name.isEmpty ? remove : L.native_genuiSecret_removeNamed(name: name)
        }
        static var add: String { L.native_genuiSecret_add }
        static var noVariables: String { L.native_genuiSecret_noVariables }
        static var variableNameProblem: String { L.native_genuiSecret_variableNameProblem }
        static var variableTwice: String { L.native_genuiSecret_variableTwice }
        static var valueProblem: String { L.native_genuiSecret_valueProblem }
        static var about: String { L.native_genuiSecret_about }
        static func added(_ name: String) -> String { L.native_genuiSecret_added(name: name) }
        static func updated(_ name: String) -> String { L.native_genuiSecret_updated(name: name) }
        static func told(_ names: [String]) -> String {
            let names = names.joined(separator: ", ")
            return L.native_genuiSecret_told(names: names)
        }
        static var failedTitle: String { L.native_genuiSecret_failedTitle }
        static var stale: String { L.native_genuiSecret_stale }
        static var exists: String { L.native_genuiSecret_exists }
        static var conflict: String { L.native_genuiSecret_conflict }
        static var refused: String { L.native_genuiSecret_refused }
        static var unavailable: String { L.native_genuiSecret_unavailable }
        static var failed: String { L.native_genuiSecret_failed }
    }
}

extension Strings {
    /// The Happy Cloud secret form a Gen UI `cluster_secret` action opens
    /// (`GenUIClusterSecretFormViewController`): its own words in
    /// `genUIClusterSecretSources`, the rest the Happy Agent form's.
    enum GenUIClusterSecret {
        typealias Method = GenUIClusterSecretDraft.Method
        private typealias Shared = GenUISecret

        static var newTitle: String { Shared.newTitle }
        static var changeTitle: String { Shared.changeTitle }
        static var addedTitle: String { Shared.addedTitle }
        static var updatedTitle: String { Shared.updatedTitle }
        static var done: String { Shared.done }
        static var name: String { Shared.name }
        static var description: String { Shared.description }
        static var descriptionPlaceholder: String { Shared.descriptionPlaceholder }
        static var descriptionProblem: String { Shared.descriptionProblem }
        static var keepPlaceholder: String { Shared.keepPlaceholder }
        static var valueMissing: String { Shared.valueMissing }
        static var variables: String { Shared.variables }
        static var addVariable: String { Shared.add }
        static var values: String { Shared.value }
        static var failedTitle: String { Shared.failedTitle }
        static func added(_ name: String) -> String { Shared.added(name) }
        static func updated(_ name: String) -> String { Shared.updated(name) }
        static var namePlaceholder: String { L.native_genUIClusterSecret_namePlaceholder }
        static var variablePlaceholder: String { L.native_genUIClusterSecret_variablePlaceholder }
        static let hostPlaceholder = "api.example.com"
        static let portsPlaceholder = "443"
        static let pathsPlaceholder = "/v1/"
        static var methodsPlaceholder: String { L.native_genUIClusterSecret_methodsPlaceholder }
        static var headerPlaceholder: String { L.native_genUIClusterSecret_headerPlaceholder }
        static var prefixPlaceholder: String { L.native_genUIClusterSecret_prefixPlaceholder }
        static var hostsPlaceholder: String { L.native_genUIClusterSecret_hostsPlaceholder }
        static let sshPortsPlaceholder = "22"
        static let serverPlaceholder = "github.com"
        static var knownHostPlaceholder: String { L.native_genUIClusterSecret_knownHostPlaceholder }
        static var keyPlaceholder: String { L.native_genUIClusterSecret_keyPlaceholder }

        static var loading: String { L.native_genuiClusterSecret_loading }
        static var remove: String { L.native_genuiClusterSecret_remove }
        static var nameProblem: String { L.native_genuiClusterSecret_nameProblem }
        static var owner: String { L.native_genuiClusterSecret_owner }
        static var me: String { L.native_genuiClusterSecret_me }
        static var team: String { L.native_genuiClusterSecret_team }
        static var ownerNote: String { L.native_genuiClusterSecret_ownerNote }
        static var ownerNoServer: String { L.native_genuiClusterSecret_ownerNoServer }
        static var ownerNoMine: String { L.native_genuiClusterSecret_ownerNoMine }
        static var ownerProblem: String { L.native_genuiClusterSecret_ownerProblem }
        static var loadFailed: String { L.native_genuiClusterSecret_loadFailed }
        /// Moving a stored secret to `owner`: the action's words and what it means.
        static func move(_ owner: GenUIClusterSecretPrefill.Owner) -> String {
            owner == .team ? L.native_genuiClusterSecret_moveTeam : L.native_genuiClusterSecret_moveMe
        }
        static func moveAbout(_ owner: GenUIClusterSecretPrefill.Owner) -> String {
            owner == .team
                ? L.native_genuiClusterSecret_moveTeamAbout
                : L.native_genuiClusterSecret_moveMeAbout
        }
        static var moveFailed: String { L.native_genuiClusterSecret_moveFailed }
        static func moved(_ name: String) -> String { L.native_genuiClusterSecret_moved(name: name) }
        static var movedTold: String { L.native_genuiClusterSecret_movedTold }
        static var missing: String { L.native_genuiClusterSecret_missing }
        static var alreadyOwned: String { L.native_genuiClusterSecret_alreadyOwned }
        static var uses: String { L.native_genuiClusterSecret_uses }
        static func use(_ use: String) -> String {
            switch use {
            case "egress": L.native_genuiClusterSecret_use_egress
            case "mcp": L.native_genuiClusterSecret_use_mcp
            case "ssh": L.native_genuiClusterSecret_use_ssh
            case "git": L.native_genuiClusterSecret_use_git
            case "environment": L.native_genuiClusterSecret_use_environment
            default: use
            }
        }
        static var usesProblem: String { L.native_genuiClusterSecret_usesProblem }
        static var targets: String { L.native_genuiClusterSecret_targets }
        static var addTarget: String { L.native_genuiClusterSecret_addTarget }
        static var targetsProblem: String { L.native_genuiClusterSecret_targetsProblem }
        static var targetsNote: String { L.native_genuiClusterSecret_targetsNote }
        static var headers: String { L.native_genuiClusterSecret_headers }
        static var addHeader: String { L.native_genuiClusterSecret_addHeader }
        static var headersProblem: String { L.native_genuiClusterSecret_headersProblem }
        static var headersNote: String { L.native_genuiClusterSecret_headersNote }
        static var portsLabel: String { L.native_genuiClusterSecret_portsLabel }
        static var pathsLabel: String { L.native_genuiClusterSecret_pathsLabel }
        static var methodsLabel: String { L.native_genuiClusterSecret_methodsLabel }
        static var prefixLabel: String { L.native_genuiClusterSecret_prefixLabel }
        static func valueOf(_ name: String) -> String {
            name.isEmpty ? Shared.value : L.native_genuiClusterSecret_valueOf(name: name)
        }
        static var sshHosts: String { L.native_genuiClusterSecret_sshHosts }
        static var hostsProblem: String { L.native_genuiClusterSecret_hostsProblem }
        static var portProblem: String { L.native_genuiClusterSecret_portProblem }
        static var server: String { L.native_genuiClusterSecret_server }
        static var serverProblem: String { L.native_genuiClusterSecret_serverProblem }
        static var method: String { L.native_genuiClusterSecret_method }
        static func method(_ method: Method) -> String {
            switch method {
            case .sshKey: L.native_genuiClusterSecret_method_sshKey
            case .password: L.native_genuiClusterSecret_method_password
            case .token: L.native_genuiClusterSecret_method_token
            }
        }
        static func methodNote(_ method: Method) -> String {
            switch method {
            case .sshKey: L.native_genuiClusterSecret_methodNote_sshKey
            case .password: L.native_genuiClusterSecret_methodNote_password
            case .token: L.native_genuiClusterSecret_methodNote_token
            }
        }
        static var access: String { L.native_genuiClusterSecret_access }
        static func operation(_ operation: String) -> String {
            switch operation {
            case "read": L.native_genuiClusterSecret_operation_read
            case "write": L.native_genuiClusterSecret_operation_write
            case "sign": L.native_genuiClusterSecret_operation_sign
            default: operation
            }
        }
        static var valuesNote: String { L.native_genuiClusterSecret_valuesNote }
        static var knownHosts: String { L.native_genuiClusterSecret_knownHosts }
        static var addKnownHost: String { L.native_genuiClusterSecret_addKnownHost }
        static var knownHostsNote: String { L.native_genuiClusterSecret_knownHostsNote }
        static var keyNote: String { L.native_genuiClusterSecret_keyNote }
        static var portLabel: String { L.native_genuiClusterSecret_portLabel }
        static var usernameLabel: String { L.native_genuiClusterSecret_usernameLabel }
        static var reposLabel: String { L.native_genuiClusterSecret_reposLabel }
        static var passphraseLabel: String { L.native_genuiClusterSecret_passphraseLabel }
        static var optional: String { L.native_genuiClusterSecret_optional }
        static var portPlaceholder: String { L.native_genuiClusterSecret_portPlaceholder }
        static func usernamePlaceholder(_ method: Method) -> String { method == .token ? optional : L.native_genUIClusterSecret_usernamePlaceholder }
        static var reposPlaceholder: String { L.native_genuiClusterSecret_reposPlaceholder }
        static var passwordPlaceholder: String { method(.password) }
        static var tokenPlaceholder: String { method(.token) }
        static var passphrasePlaceholder: String { optional }
        static var variablesProblem: String { L.native_genuiClusterSecret_variablesProblem }
        static var about: String { L.native_genuiClusterSecret_about }
        static var moves: String { L.native_genuiClusterSecret_moves }
        static var changes: String { L.native_genuiClusterSecret_changes }
        static var resaving: String { L.native_genuiClusterSecret_resaving }
        static var told: String { L.native_genuiClusterSecret_told }
        static var toldUngranted: String { L.native_genuiClusterSecret_toldUngranted }
        static var failed: String { L.native_genuiClusterSecret_failed }
        static var noOrigin: String { L.native_genuiClusterSecret_noOrigin }
        static var forbidden: String { L.native_genuiClusterSecret_forbidden }
        static var unavailable: String { L.native_genuiClusterSecret_unavailable }
    }
}
