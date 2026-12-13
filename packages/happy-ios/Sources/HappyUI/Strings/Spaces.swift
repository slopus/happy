import HappyCore

extension Strings {
    enum Spaces {
        static let title = "Spaces"
        static let search = "Search spaces"
        static let joined = "Joined"
        static let discover = "Discover"
        static let join = "Join"
        static let leave = "Leave Space"
        static let loading = "Loading spaces…"
        static let empty = "No spaces yet. Ask an agent to make one."
        static let noMatches = "No spaces match your search."
        static let unavailable = "Spaces couldn’t be loaded. Try again."
        static let removed = "This space is no longer available to you."
        static let loadFailed = "This space couldn’t be opened. Try again."
        static let changeFailed = "The change couldn’t be saved. Check your access and try again."
        static let conflict = "This space changed. Review the latest version and try again."
        static let more = "Show more"
        static let preview = "Preview draft"
        static let live = "Open published version"
        static let fork = "Fork Space"
        static let publish = "Publish draft"
        static let discard = "Discard draft"
        static let sharing = "Sharing"
        static let everyone = "Everyone on this server"
        static let privateSpace = "Only me"
        static let selected = "Selected people"
        static let copyLink = "Copy link"
        static let membersUnavailable = "Members couldn’t be loaded."
        static let controls = "Space options"
        static let draft = "Draft"
        static let published = "Published"
        static let upstream = "Open original space"
        static let publishPrompt = "People with access will see this version. Preview data stays separate."
        static let discardPrompt = "This will remove the current draft. This can’t be undone."
        static let serverPrompt = "Everyone on this server will have access to this space and its drafts."
        static let privatePrompt = "Other people will lose access to this space."
        static let forkPrompt = "Make a private draft from this version, with its own data."
        static func memberPrompt(_ name: String, remove: Bool, replacesServer: Bool) -> String {
            if replacesServer { return "Limit access to you and \(name)? Everyone else will lose access." }
            return remove ? "Remove access for \(name)?" : "Share this space and its drafts with \(name)?"
        }
        static func memberResult(_ joined: Bool) -> String { joined ? "Joined space" : "Left space" }
        static func version(_ number: Int, preview: Bool) -> String { "\(preview ? draft : published) · v\(number)" }
        static func card(_ result: SpaceResult) -> String {
            guard let number = result.version else { return "Open space" }
            return "Space · \(result.preview ? "Preview draft" : "Open") v\(number)"
        }
        static func detail(_ space: SpaceApp) -> String {
            var parts: [String] = []
            if let number = space.publishedVersion { parts.append("Live v\(number)") }
            if let number = space.draftVersion { parts.append("Draft v\(number)") }
            if let sharing = space.sharing {
                parts.append(sharing.kind == .server ? "Server-wide" : (sharing.userIds?.isEmpty == true ? "Private" : "Shared"))
            }
            if let source = space.forkedFrom { parts.append("Fork of v\(source.version)") }
            return parts.joined(separator: " · ")
        }
    }
}
