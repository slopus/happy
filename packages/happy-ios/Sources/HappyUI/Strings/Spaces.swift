import HappyCore

extension Strings {
    enum Spaces {
        static var title: String { L.native_spaces_title }
        static var search: String { L.native_spaces_search }
        static var joined: String { L.native_spaces_joined }
        static var discover: String { L.native_spaces_discover }
        static var join: String { L.native_spaces_join }
        static var leave: String { L.native_spaces_leave }
        static var remove: String { L.native_spaces_remove }
        static var removeFromSidebar: String { L.native_spaces_removeFromSidebar }
        static var loading: String { L.native_spaces_loading }
        static var empty: String { L.native_spaces_empty }
        static var noMatches: String { L.native_spaces_noMatches }
        static var unavailable: String { L.native_spaces_unavailable }
        static var removed: String { L.native_spaces_removed }
        static var retrying: String { L.native_spaces_retrying }
        static var unsupported: String { L.native_spaces_unsupported }
        static var draftGone: String { L.native_spaces_draftGone }
        static var changeFailed: String { L.native_spaces_changeFailed }
        static var conflict: String { L.native_spaces_conflict }
        static var more: String { L.native_spaces_more }
        static var preview: String { L.native_spaces_preview }
        static var live: String { L.native_spaces_live }
        static var fork: String { L.native_spaces_fork }
        static var publish: String { L.native_spaces_publish }
        static var discard: String { L.native_spaces_discard }
        static var sharing: String { L.native_spaces_sharing }
        static var everyone: String { L.native_spaces_everyone }
        static var privateSpace: String { L.native_spaces_privateSpace }
        static var selected: String { L.native_spaces_selected }
        static func selectedOption(_ name: String) -> String { L.native_spaces_selectedOption(name: name) }
        static var copyLink: String { L.native_spaces_copyLink }
        static var membersUnavailable: String { L.native_spaces_membersUnavailable }
        static var controls: String { L.native_spaces_controls }
        static var draft: String { L.native_spaces_draft }
        static var published: String { L.native_spaces_published }
        static var upstream: String { L.native_spaces_upstream }
        static var publishPrompt: String { L.native_spaces_publishPrompt }
        static var memoryAllow: String { L.native_spaces_memoryAllow }
        static var memoryRevoke: String { L.native_spaces_memoryRevoke }
        static var memoryUnavailable: String { L.native_spaces_memoryUnavailable }
        static func memory(_ preview: Bool) -> String { preview ? L.native_spaces_memory : L.native_spaces_memory_2 }
        static func memoryPrompt(_ status: SpaceApp.Memory, preview: Bool) -> String {
            if status.canRevoke {
                let current = status.access == .write ? L.native_spaces_current : L.native_spaces_current_2
                return current + L.native_spaces_memoryPrompt
            }
            guard status.access != nil else { return memoryUnavailable }
            guard status.maySeekWrite else { return L.native_spaces_memoryPrompt_2 }
            let warning = preview ? L.native_spaces_warning : L.native_spaces_warning_2
            let scope = preview ? L.native_spaces_scope : L.native_spaces_scope_2
            return warning + L.native_spaces_memoryPrompt_3(scope: "\(scope)")
        }
        static var discardPrompt: String { L.native_spaces_discardPrompt }
        static var serverPrompt: String { L.native_spaces_serverPrompt }
        static var privatePrompt: String { L.native_spaces_privatePrompt }
        static var forkPrompt: String { L.native_spaces_forkPrompt }
        static func memberPrompt(_ name: String, remove: Bool, replacesServer: Bool) -> String {
            if replacesServer { return L.native_spaces_memberPrompt(name: name) }
            return remove ? L.native_spaces_memberPrompt_2(name: name) : L.native_spaces_memberPrompt_3(name: name)
        }
        static func memberResult(_ joined: Bool) -> String { joined ? L.native_spaces_memberResult : L.native_spaces_memberResult_2 }
        static func version(_ number: Int, preview: Bool) -> String { L.native_spaces_version(preview: "\(preview ? draft : published)", number: number) }
        static func card(_ result: SpaceResult) -> String {
            guard let number = result.version else { return L.native_spaces_number }
            return result.preview ? L.native_spaces_cardPreview(number: number) : L.native_spaces_cardOpen(number: number)
        }
        static func detail(_ space: SpaceApp) -> String {
            var parts: [String] = []
            if let number = space.publishedVersion { parts.append(L.native_spaces_number_2(number: number)) }
            if let number = space.draftVersion { parts.append(L.native_spaces_number_3(number: number)) }
            if let sharing = space.sharing {
                parts.append(sharing.kind == .server ? L.native_spaces_sharing_2 : (sharing.userIds?.isEmpty == true ? L.native_spaces_sharing_3 : L.native_spaces_sharing_4))
            }
            if let source = space.forkedFrom { parts.append(L.native_spaces_source(version: "\(source.version)")) }
            return parts.joined(separator: " · ")
        }
    }
}
