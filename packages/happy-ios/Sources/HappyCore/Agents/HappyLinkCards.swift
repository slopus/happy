import Foundation
import HappyWire

/// The card a person's message closes with for a Happy link someone
/// shared (a link.happy.page share link, or a Happy Cloud server's web
/// link): what it names, as this phone already knows it, so the card is
/// there the moment the message is (desktop's and Android's "Share
/// anything" previews). Its kind heads it, its live name is its title,
/// and a line under that says more: a channel's members, a vault's file's
/// vault, a task at work. What the reader may not see is a neutral "No
/// access" card. The names fill in as the conversation's reads land
/// (`References.unread`, `unknownUsers`, `unreadAgents`), which the store
/// keeps. A `happy://` link (a mention, a tag's) is part of the words and
/// gets no card; neither does a link another server's or one this phone
/// can't open, which stays a plain link.
extension References {
    /// The card for the first shared Happy link `text` holds; nil for none.
    public func happyCard(in text: String) -> LinkPreview? {
        guard !happyPreviews, Self.holds(text, "https://") else { return nil }
        var found: [(at: Int, url: String)] = HappyMarkdownLinks.matches(text).compactMap { match in
            match.url.lowercased().hasPrefix("https://") && !match.source.hasPrefix("!") ? (match.start, match.url) : nil
        }
        found += ChatLinks.bare(in: text).map { ($0.range.location, $0.url) }
        for candidate in found.sorted(by: { $0.at < $1.at }) {
            guard let link = ChatLinks.happyLink(candidate.url) else { continue }
            return happyCard(link, url: candidate.url)
        }
        return nil
    }

    /// The card for `link`, written as `url`; nil for one that opens
    /// nowhere on this connection.
    public func happyCard(_ link: HappyLink, url: String) -> LinkPreview? {
        if let named = link.instanceId, named != instanceId { return nil }
        if let named = link.server, named != server { return nil }
        func card(_ kind: String, _ title: String, _ detail: String? = nil) -> LinkPreview {
            LinkPreview(url: url, kind: .page, siteName: kind, title: title, description: detail)
        }
        let noAccess = { (kind: String) in card(kind, L.native_happyCards_noAccess, L.native_happyCards_noAccessDetail) }
        let reading = L.native_happyCards_loading
        /// One of a list's: nil while it is read, holding nil where it is left out.
        func listed(_ kind: String, _ found: (name: String, detail: String?)??) -> LinkPreview {
            guard let read = found else { return card(kind, reading) }
            guard let found = read else { return noAccess(kind) }
            let name = Self.trimmed(found.name)
            return card(kind, name.isEmpty ? L.native_happyCards_untitled : name, found.detail)
        }
        switch link.target {
        case .settings(let page):
            let words = page.rawValue.split(separator: "/").map { $0.replacingOccurrences(of: "-", with: " ").capitalized }
            return card(L.native_happyReferences_settings, words.joined(separator: " › "))
        case .message(let message):
            let kind = L.native_happyCards_message
            switch message.conversation {
            case .agent(let id):
                let name = self.entity(.init(kind: "agent", id: id))?.label ?? subagents[id]
                return card(kind, name.map { L.native_happyCards_messageIn(name: Self.trimmed($0)) } ?? reading)
            case .channel(let id):
                guard let channel = chats[id] else { return noAccess(kind) }
                return card(kind, L.native_happyCards_messageIn(name: channel.isDM ? channel.name : "# " + channel.name))
            }
        case .file(let file):
            let name = (file.path as NSString).lastPathComponent
            switch file.target {
            case .surface(let id), .vault(let id):
                guard let vault = surfaces[id] else { return noAccess(L.native_happyCards_file) }
                return card(L.native_happyCards_file, name, Self.trimmed(vault.name))
            case .agent(let id):
                return card(L.native_happyCards_file, name, self.entity(.init(kind: "agent", id: id)).map { Self.trimmed($0.label) })
            case .workspace(let id):
                return card(L.native_happyCards_file, name, workspaces[id].map { Self.trimmed($0.label) })
            }
        case .reference(let named):
            let reference = HappyReferences.Reference(kind: named.kind.rawValue, id: named.id, version: named.version, workspaceId: named.workspaceId)
            switch named.kind {
            case .space:
                return card(L.native_happyCards_space, named.preview ? L.native_happyReferences_spacePreview : L.native_happyReferences_space)
            case .agent:
                let kind = Self.agentKind(HappyShareLink.parse(url)?.role)
                if isPrivate(reference) { return noAccess(kind) }
                guard let entity = self.entity(reference) else {
                    if let title = subagents[named.id] { return card(kind, Self.trimmed(title).isEmpty ? L.native_references_subagent : Self.trimmed(title)) }
                    // Not read yet: it is, as the conversation opens.
                    return agentsRead[named.id] == nil ? card(kind, reading) : noAccess(kind)
                }
                let title = Self.trimmed(entity.label)
                return card(kind, title.isEmpty ? L.native_happyCards_untitled : title, busy.contains(entity.agentId) ? L.native_happyCards_working : nil)
            case .artifact:
                let kind = L.native_happyCards_artifact
                switch artifacts[named.id] {
                case nil: return card(kind, reading)
                case .missing?, .deleted?: return noAccess(kind)
                case .active(let title, let type, _)?:
                    let shown = Self.trimmed(title)
                    return card(kind, shown.isEmpty ? L.native_references_untitledArtifact : shown, type.isEmpty ? nil : type.capitalized)
                }
            case .user:
                let kind = L.native_happyCards_person
                guard let name = users[named.id].map(Self.trimmed), !name.isEmpty else {
                    return missingUsers.contains(named.id) ? noAccess(kind) : card(kind, reading)
                }
                return card(kind, name, named.id == me ? L.native_happyCards_you : nil)
            case .vault:
                let kind = L.native_happyCards_vault
                guard let vault = surfaces[named.id] else { return noAccess(kind) }
                let name = Self.trimmed(vault.name)
                return card(kind, name.isEmpty ? L.native_happyCards_untitled : name)
            case .surface:
                if let channel = chats[named.id] {
                    if channel.isDM { return card(L.native_happyCards_directMessage, Self.trimmed(channel.name)) }
                    return card(L.native_happyCards_channel, "# " + Self.trimmed(channel.name), channel.memberCount.map { L.native_happyCards_members(count: $0) })
                }
                if let surface = surfaces[named.id] {
                    let kind = surface.type == "vault" ? L.native_happyCards_vault : L.native_happyCards_surface
                    let name = Self.trimmed(surface.name)
                    return card(kind, name.isEmpty ? L.native_happyCards_untitled : name)
                }
                // A todo list, document or calendar kept its ID as an artifact.
                if case .active(let title, let type, _)? = artifacts[named.id] {
                    return card(L.native_happyCards_artifact, Self.trimmed(title), type.isEmpty ? nil : type.capitalized)
                }
                return noAccess(L.native_happyCards_surface)
            case .channel:
                let kind = L.native_happyCards_channel
                if let channel = chats[named.id], !channel.isDM {
                    return card(kind, "# " + Self.trimmed(channel.name), channel.memberCount.map { L.native_happyCards_members(count: $0) })
                }
                guard let name = channels[named.id].map(Self.trimmed), !name.isEmpty else { return noAccess(kind) }
                return card(kind, "# " + name)
            case .computer:
                return listed(L.native_happyCards_computer, computers.map { $0[named.id].map { ($0.name, $0.detail) } })
            case .repository:
                return listed(L.native_happyCards_repository, repositories.map { $0[named.id].map { ($0.name, $0.detail) } })
            case .workspace, .project, .quest, .service, .folder:
                return nil
            }
        }
    }

    private static func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// What an agent's card is headed with: what its link says it is.
    private static func agentKind(_ role: HappyShareLink.Role?) -> String {
        switch role {
        case .task?: L.native_happyCards_task
        case .bot?: L.native_happyCards_bot
        case .subtask?, .subagent?: L.native_happyCards_subtask
        case .session?, nil: L.native_happyCards_conversation
        }
    }
}
