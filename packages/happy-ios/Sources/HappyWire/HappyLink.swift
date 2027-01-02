import Foundation

/// What a Happy URL names: an entity (`happy://artifacts/<id>`), a file
/// (`happy://agents/<id>/files/Foo.tsx#L42`, or the API's
/// `happy-file://agents/<id>/Foo.tsx#L42`), or a page of the client's own
/// settings (`happy://settings/providers`). A port of
/// `@slopus/happy-agent-client`'s `happyLinks.ts`, so the two agree on
/// exactly what a link names.
///
/// An instance link, `happy://<instanceId>/artifacts/<id>`, puts an
/// installation's 24-character health `instanceId` in front, so the link
/// names that one installation outside Happy. Hosts are plural nouns, or a
/// 24-character instance ID, so neither collides with the app's own
/// `happy://` routes (`direct`, `terminal`, `oauth`). The grammar is
/// strict: anything else is malformed and never partly read.
public struct HappyLink: Equatable, Sendable {
    public enum Kind: String, CaseIterable, Sendable {
        case artifact, agent, workspace, service, surface, user, space
        /// A Happy Agent's own project: a folder or repository on its computer.
        case project
        /// A Happy Cloud server's quest, `happy://quests/<id>`.
        case quest
        /// A Happy Cloud server's vault, `happy://vaults/<id>`. Links written
        /// before it name the same vault `happy://surfaces/<id>`.
        case vault
        /// A channel, `happy://channels/<id>`: distinct from a link to one
        /// of its messages (`Message`). Never a DM.
        case channel
        /// A sidebar folder, `happy://folders/<id>`: its unguessable ID is
        /// all it takes to join it.
        case folder
        /// A Happy Cloud server's computer, `happy://computers/<id>`, and
        /// one of its repositories, `happy://repositories/<id>`. Opening
        /// one only navigates: it joins, attaches and grants nothing.
        case computer, repository

        var host: String { self == .repository ? "repositories" : rawValue + "s" }
    }

    public struct Reference: Equatable, Sendable {
        public var kind: Kind
        public var id: String
        /// An artifact's version.
        public var version: Int?
        /// The workspace a service runs in; every service has one.
        public var workspaceId: String?

        /// Only a Space can name its draft preview.
        public var preview: Bool

        public init(kind: Kind, id: String, version: Int? = nil, workspaceId: String? = nil, preview: Bool = false) {
            self.preview = preview
            self.kind = kind; self.id = id; self.version = version; self.workspaceId = workspaceId
        }
    }

    public struct File: Equatable, Sendable {
        /// An agent's workspace, a workspace, or a vault (`vaults/<id>`, or
        /// `surfaces/<id>` as older links and Happy Agent name one), whose
        /// files are its own.
        public enum Target: Equatable, Sendable {
            case agent(String), workspace(String), surface(String), vault(String)

            /// The vault it names, either way; nil for a workspace's.
            public var vaultId: String? {
                switch self { case .surface(let id), .vault(let id): id; case .agent, .workspace: nil }
            }
        }
        public var target: Target
        /// Decoded, relative to the workspace root.
        public var path: String
        /// Inclusive: `#L42` is 42...42.
        public var lines: ClosedRange<Int>?

        public init(target: Target, path: String, lines: ClosedRange<Int>? = nil) {
            self.target = target; self.path = path; self.lines = lines
        }
    }

    /// A page of the client's settings (API.md, "Settings links"): a
    /// closed list, naming no entity. They are the desktop's pages, by its
    /// IDs, so a phone reads every one and says where it has none
    /// (`SettingsLinkPlace`). `computes`, `roles`, `policy` and `mcp`
    /// are older names of `compute`, `teams`, `policies` and `plugins`.
    public enum SettingsPage: String, CaseIterable, Sendable {
        case general, account, sharing, servers, instructions, secrets, providers
        case providersImport = "providers/import"
        /// Adding a provider: the chooser, ChatGPT's device sign-in,
        /// Claude's sign-in, an API key form (`?vendor=`). Each may name
        /// where it goes (`to=private|team`); nothing else rides along.
        case providersAdd = "providers/add"
        case providersAddOpenAI = "providers/add/openai"
        case providersAddAnthropic = "providers/add/anthropic"
        case providersAddAPIKey = "providers/add/api-key"
        case usage, voice, notifications
        case mobileAccess = "mobile-access"
        case members, roles, policy, mcp, computes, permissions
        case devices, browser, teams, policies, compute, tunnels, repositories, plugins, skills
        case administration, payments, danger
        case systemMonitor = "system-monitor"
        case fileTiers = "file-tiers"
        case experimental, debug

        /// Whether a link to it may name one setting there: any page but the
        /// providers' own flows and the system notification settings.
        public var namesSettings: Bool { self != .notifications && !rawValue.contains("/") }
    }

    /// One message in a conversation (sidebar-folders-mentions-presence
    /// §9): `happy://agents/<agentId>/messages/<messageId>` for any agent
    /// conversation, `happy://channels/<channelId>/messages/<messageId>`
    /// for a channel or DM.
    public struct Message: Equatable, Sendable {
        public enum Conversation: Equatable, Sendable { case agent(String), channel(String) }
        public var conversation: Conversation
        public var messageId: String

        public init(conversation: Conversation, messageId: String) {
            self.conversation = conversation; self.messageId = messageId
        }
    }

    public enum Target: Equatable, Sendable {
        case reference(Reference)
        case file(File)
        case settings(SettingsPage)
        case message(Message)
    }

    public var target: Target
    /// Present only on an instance link: the installation it names.
    public var instanceId: String?
    /// Present only on a Happy Cloud server's web link
    /// (`https://<server>.<web>/…`): the name of the server it names. The
    /// canonical `url` leaves it out, as the web link's path does.
    public var server: String?
    /// An add-provider page's choices: navigation only, never a secret.
    public var providerOptions = ProviderOptions()
    /// The setting a settings page's link names (`?setting=<id>`): the page
    /// opens on it. Navigation only; a page without it just opens.
    public var setting: String?

    public struct ProviderOptions: Equatable, Sendable {
        /// `openai` or `anthropic`, on the API key form.
        public var vendor: String?
        /// `private` or `team`.
        public var destination: String?
        public init(vendor: String? = nil, destination: String? = nil) { self.vendor = vendor; self.destination = destination }
    }

    public init(_ target: Target, instanceId: String? = nil, server: String? = nil, providerOptions: ProviderOptions = ProviderOptions(), setting: String? = nil) {
        self.target = target; self.instanceId = instanceId; self.server = server; self.providerOptions = providerOptions; self.setting = setting
    }

    public static let maxLength = 4096

    /// Whether `id` is an installation's health `instanceId` (a cuid2).
    public static func isInstanceID(_ id: String) -> Bool {
        id.utf8.count == 24 && id.utf8.first.map { (97...122).contains($0) } == true
            && id.utf8.allSatisfy { (97...122).contains($0) || (48...57).contains($0) }
    }

    /// Whether `text` uses the `happy` or `happy-file` scheme at all,
    /// well-formed or not.
    public static func isHappyURL(_ text: String) -> Bool {
        let lower = text.lowercased()
        return lower.hasPrefix("happy:") || lower.hasPrefix("happy-file:")
    }

    /// Whether `text` is under one of the hosts Happy links use, or an
    /// instance ID, or `happy-file:`, well-formed or not: one asking to be
    /// a button that is malformed shows its words. The app's own routes
    /// (`direct`, `terminal`, `oauth`) aren't.
    public static func owns(_ text: String) -> Bool {
        if text.lowercased().hasPrefix("happy-file:") { return true }
        return groups(owned, text) != nil
    }

    /// The link `text` is exactly, or nil.
    public init?(_ text: String) {
        guard text.utf16.count <= Self.maxLength else { return nil }
        let prefix = "happy://"
        if text.hasPrefix(prefix) {
            let rest = text.dropFirst(prefix.count)
            if let slash = rest.firstIndex(of: "/"), Self.isInstanceID(String(rest[..<slash])) {
                // Only the `happy://` forms follow an instance ID.
                let inner = prefix + rest[rest.index(after: slash)...]
                if let (page, setting) = Self.settingOnPage(inner) {
                    self.init(.settings(page), instanceId: String(rest[..<slash]), setting: setting)
                    return
                }
                guard let target = Self.parse(inner), target != .settings(.notifications) else { return nil }
                self.init(target, instanceId: String(rest[..<slash]))
                return
            }
        }
        if let (page, setting) = Self.settingOnPage(text) {
            self.init(.settings(page), setting: setting)
            return
        }
        if let (page, options) = Self.addProvider(text) {
            self.init(.settings(page), providerOptions: options)
            return
        }
        guard let target = Self.parse(text) else { return nil }
        self.init(target)
    }

    /// A settings page's link that names one setting on it,
    /// `happy://settings/<page>?setting=<id>`, exactly: any other query
    /// isn't a link. Whether the page has that setting is the page's to say.
    private static func settingOnPage(_ text: String) -> (SettingsPage, String)? {
        guard let parts = groups(setting, text), let page = parts[1].flatMap(SettingsPage.init(rawValue:)), page.namesSettings,
              let id = parts[2], isSettingID(id) else { return nil }
        return (page, id)
    }

    /// Whether `id` is spelled as a setting's ID: lowercase words joined by
    /// `-`, such as `hide-subtasks`.
    private static func isSettingID(_ id: String) -> Bool {
        (1...64).contains(id.utf8.count) && id.split(separator: "-", omittingEmptySubsequences: false).allSatisfy { word in
            !word.isEmpty && word.utf8.allSatisfy { (97...122).contains($0) || (48...57).contains($0) }
        }
    }

    /// An add-provider link with its query: `to` on any of them, `vendor`
    /// (required) only on the key form; any other key, value or repeat
    /// isn't a link.
    private static func addProvider(_ text: String) -> (SettingsPage, ProviderOptions)? {
        guard let parts = groups(settings, text), let rest = parts[1] else { return nil }
        let split = rest.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false)
        guard let page = SettingsPage(rawValue: String(split[0])),
              [.providersAdd, .providersAddOpenAI, .providersAddAnthropic, .providersAddAPIKey].contains(page) else { return nil }
        var options = ProviderOptions()
        if split.count == 2 {
            for pair in split[1].split(separator: "&", omittingEmptySubsequences: false) {
                let kv = pair.split(separator: "=", maxSplits: 1, omittingEmptySubsequences: false)
                guard kv.count == 2 else { return nil }
                let value = String(kv[1])
                switch kv[0] {
                case "to" where options.destination == nil && ["private", "team"].contains(value): options.destination = value
                case "vendor" where page == .providersAddAPIKey && options.vendor == nil && ["openai", "anthropic", "grok"].contains(value): options.vendor = value
                default: return nil
                }
            }
        }
        return (page, options)
    }

    /// The canonical URL; nil for a link the grammar can't express.
    public var url: String? {
        let inner: String?
        switch target {
        case .reference(let reference): inner = Self.format(reference)
        case .file(let file): inner = Self.format(file)
        case .message(let message): inner = Self.format(message)
        case .settings(let page):
            if page == .notifications, instanceId != nil || providerOptions != .init() { return nil }
            if let setting, !page.namesSettings || !Self.isSettingID(setting) { return nil }
            let query = [setting.map { "setting=\($0)" }, providerOptions.vendor.map { "vendor=\($0)" }, providerOptions.destination.map { "to=\($0)" }].compactMap { $0 }
            inner = "happy://settings/\(page.rawValue)" + (query.isEmpty ? "" : "?" + query.joined(separator: "&"))
        }
        guard let inner else { return nil }
        guard let instanceId else { return inner }
        guard Self.isInstanceID(instanceId) else { return nil }
        let url = "happy://\(instanceId)/" + inner.dropFirst("happy://".count)
        return url.utf16.count <= Self.maxLength ? url : nil
    }

    // MARK: Reading

    private static let id = "[A-Za-z0-9_-]{1,128}"
    private static let number = "[1-9][0-9]{0,8}"
    private static let encodedPath = "[A-Za-z0-9\\-._~!$&'*+,;=:@%/]+"
    private static let lines = "#L(\(number))(?:-L(\(number)))?"
    private static let entity = try! NSRegularExpression(pattern: "^happy://(artifacts|agents|workspaces|projects|quests|surfaces|vaults|users|channels|folders|computers|repositories)/(\(id))(?:\\?version=(\(number)))?$")
    private static let space = try! NSRegularExpression(pattern: #"^happy://spaces/([a-z][a-z0-9]{23})(\?preview=true)?\z"#)
    private static let service = try! NSRegularExpression(pattern: "^happy://workspaces/(\(id))/services/(\(id))$")
    private static let file = try! NSRegularExpression(pattern: "^happy://(agents|workspaces|surfaces|vaults)/(\(id))/files/(\(encodedPath))(?:\(lines))?$")
    private static let settings = try! NSRegularExpression(pattern: "^happy://settings/(.+)$")
    private static let setting = try! NSRegularExpression(pattern: #"^happy://settings/([a-z-]+)\?setting=([a-z0-9-]+)\z"#)
    private static let message = try! NSRegularExpression(pattern: "^happy://(agents|channels)/(\(id))/messages/(\(id))$")
    private static let owned = try! NSRegularExpression(
        pattern: "^happy://(artifacts|agents|workspaces|projects|quests|services|surfaces|vaults|users|spaces|settings|channels|folders|computers|repositories|[a-z][a-z0-9]{23})(?:[/?#].*)?$",
        options: [.caseInsensitive, .dotMatchesLineSeparators]
    )
    private static let happyFile = try! NSRegularExpression(pattern: "^happy-file://(agents|workspaces)/(\(id))/(\(encodedPath))(?:\(lines))?$")

    private static func groups(_ regex: NSRegularExpression, _ text: String) -> [String?]? {
        let ns = text as NSString
        guard let match = regex.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)) else { return nil }
        return (0..<match.numberOfRanges).map { index in
            let range = match.range(at: index)
            return range.location == NSNotFound ? nil : ns.substring(with: range)
        }
    }

    private static func parse(_ text: String) -> Target? {
        if let parts = groups(settings, text), let page = parts[1] {
            if page == "notifications", text != "happy://settings/notifications" { return nil }
            return SettingsPage(rawValue: page).map(Target.settings)
        }
        if let parts = groups(message, text), let host = parts[1], let id = parts[2], let messageId = parts[3] {
            return .message(Message(conversation: host == "agents" ? .agent(id) : .channel(id), messageId: messageId))
        }
        if let parts = groups(space, text), let id = parts[1] {
            return .reference(Reference(kind: .space, id: id, preview: parts[2] != nil))
        }
        if let parts = groups(entity, text), let host = parts[1], let id = parts[2] {
            guard let kind = Kind.allCases.first(where: { $0.host == host }) else { return nil }
            let version = parts[3].flatMap { Int($0) }
            if version != nil, kind != .artifact { return nil }
            return .reference(Reference(kind: kind, id: id, version: version))
        }
        if let parts = groups(service, text), let workspace = parts[1], let id = parts[2] {
            return .reference(Reference(kind: .service, id: id, workspaceId: workspace))
        }
        guard let parts = groups(file, text) ?? groups(happyFile, text),
              let host = parts[1], let id = parts[2], let encoded = parts[3],
              let path = decode(encoded) else { return nil }
        var link = File(target: host == "agents" ? .agent(id) : host == "surfaces" ? .surface(id) : host == "vaults" ? .vault(id) : .workspace(id), path: path)
        if let start = parts[4].flatMap({ Int($0) }) {
            let end = parts[5].flatMap { Int($0) } ?? start
            guard end >= start else { return nil }
            link.lines = start...end
        }
        return isValid(link) ? .file(link) : nil
    }

    /// Each segment percent-decoded as UTF-8; nil for an empty or invalid one.
    private static func decode(_ encoded: String) -> String? {
        var segments: [String] = []
        for segment in encoded.split(separator: "/", omittingEmptySubsequences: false) {
            guard !segment.isEmpty else { return nil }
            var bytes: [UInt8] = []
            var utf8 = Array(segment.utf8)[...]
            while let byte = utf8.popFirst() {
                guard byte == UInt8(ascii: "%") else { bytes.append(byte); continue }
                let hex = utf8.prefix(2)
                guard hex.count == 2, hex.allSatisfy({ (48...57).contains($0) || (65...70).contains($0) || (97...102).contains($0) }),
                      let value = UInt8(String(decoding: hex, as: UTF8.self), radix: 16) else { return nil }
                bytes.append(value)
                utf8 = utf8.dropFirst(2)
            }
            // Invalid UTF-8 decodes with replacements, so it doesn't round-trip.
            let decoded = String(decoding: bytes, as: UTF8.self)
            guard Array(decoded.utf8) == bytes, !decoded.contains("/") else { return nil }
            segments.append(decoded)
        }
        return segments.joined(separator: "/")
    }

    private static func isID(_ text: String) -> Bool {
        (1...128).contains(text.utf8.count) && text.utf8.allSatisfy { (65...90).contains($0) || (97...122).contains($0) || (48...57).contains($0) || $0 == 95 || $0 == 45 }
    }

    private static func isValid(_ file: File) -> Bool {
        let targetID: String
        switch file.target { case .agent(let id), .workspace(let id), .surface(let id), .vault(let id): targetID = id }
        guard isID(targetID), file.path.utf16.count <= maxLength else { return false }
        if let lines = file.lines, lines.lowerBound < 1 || lines.upperBound > 999_999_999 { return false }
        // Never `.` or `..`, and no `\` or control character.
        return file.path.split(separator: "/", omittingEmptySubsequences: false).allSatisfy { segment in
            !segment.isEmpty && segment != "." && segment != ".."
                && !segment.unicodeScalars.contains { $0 == "\\" || $0.value < 0x20 || (0x7F...0x9F).contains($0.value) }
        }
    }

    // MARK: Writing

    private static func format(_ reference: Reference) -> String? {
        guard isID(reference.id), reference.version.map({ (1...999_999_999).contains($0) }) ?? true,
              reference.version == nil || reference.kind == .artifact,
              !reference.preview || reference.kind == .space,
              (reference.workspaceId == nil) != (reference.kind == .service) else { return nil }
        if reference.kind == .space {
            guard isInstanceID(reference.id) else { return nil }
            return "happy://spaces/\(reference.id)" + (reference.preview ? "?preview=true" : "")
        }
        if reference.kind == .service {
            guard let workspace = reference.workspaceId, isID(workspace) else { return nil }
            return "happy://workspaces/\(workspace)/services/\(reference.id)"
        }
        return "happy://\(reference.kind.host)/\(reference.id)" + (reference.version.map { "?version=\($0)" } ?? "")
    }

    private static func format(_ message: Message) -> String? {
        let conversation = switch message.conversation {
        case .agent(let id): ("agents", id)
        case .channel(let id): ("channels", id)
        }
        guard isID(conversation.1), isID(message.messageId) else { return nil }
        return "happy://\(conversation.0)/\(conversation.1)/messages/\(message.messageId)"
    }

    private static func format(_ file: File) -> String? {
        guard isValid(file) else { return nil }
        let target = switch file.target {
        case .agent(let id): "agents/\(id)"
        case .workspace(let id): "workspaces/\(id)"
        case .surface(let id): "surfaces/\(id)"
        case .vault(let id): "vaults/\(id)"
        }
        let path = file.path.split(separator: "/").map(encode).joined(separator: "/")
        let lines = file.lines.map { $0.lowerBound == $0.upperBound ? "#L\($0.lowerBound)" : "#L\($0.lowerBound)-L\($0.upperBound)" } ?? ""
        let url = "happy://\(target)/files/\(path)\(lines)"
        return url.utf16.count <= maxLength ? url : nil
    }

    /// Every byte but the unreserved characters percent-encoded, in uppercase hex.
    private static func encode(_ segment: Substring) -> String {
        var out = ""
        for byte in segment.utf8 {
            if (65...90).contains(byte) || (97...122).contains(byte) || (48...57).contains(byte) || byte == 45 || byte == 46 || byte == 95 || byte == 126 {
                out.unicodeScalars.append(UnicodeScalar(byte))
            } else {
                out += String(format: "%%%02X", byte)
            }
        }
        return out
    }
}
