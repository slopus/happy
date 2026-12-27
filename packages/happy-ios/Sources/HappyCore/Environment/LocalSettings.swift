import Foundation
import HappyLayout
import HappyWire

/// The ticks on Link Your Computer. Scanning opens once both are ticked.
public struct LinkChecklist: Codable, Equatable, Sendable {
    public var install: Bool
    public var open: Bool

    public init(install: Bool = false, open: Bool = false) {
        self.install = install
        self.open = open
    }

    public var isComplete: Bool {
        install && open
    }

    // happy-app stores a partial record of booleans, so read missing keys
    // as unticked.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        install = try container.decodeIfPresent(Bool.self, forKey: .install) ?? false
        open = try container.decodeIfPresent(Bool.self, forKey: .open) ?? false
    }
}

/// sync/localSettings.ts `themePreference`: follow the system, or pin one.
public enum ThemePreference: String, CaseIterable, Sendable {
    case adaptive
    case light
    case dark

    /// The order the Appearance row cycles through.
    public var next: ThemePreference {
        switch self {
        case .adaptive: .light
        case .light: .dark
        case .dark: .adaptive
        }
    }
}


/// Device-only settings that belong to the signed-in account, like
/// happy-app's `local-settings`. Logout clears them, as happy-app's
/// `clearPersistence()` does; the server setting lives elsewhere because it
/// must survive logout.
public final class LocalSettings: Sendable {
    public static let storageSuite = "local-settings"

    public static func storageSuite(accountID: String) -> String {
        "happy-ios.local-settings.\(accountID)"
    }

    private let storage: KeyValueStore

    public init(storage: KeyValueStore) {
        self.storage = storage
        // Choices the app no longer offers: whatever was picked, the one
        // way left is used, and the stored pick goes.
        for key in Keys.retired where storage.string(forKey: key) != nil {
            storage.set(nil, forKey: key)
        }
    }

    public var linkComputerChecklist: LinkChecklist {
        get {
            guard let json = storage.string(forKey: Keys.linkComputerChecklist),
                  let value = try? JSONDecoder().decode(LinkChecklist.self, from: Data(json.utf8)) else {
                return LinkChecklist()
            }
            return value
        }
        set {
            let data = (try? JSONEncoder().encode(newValue)) ?? Data()
            storage.set(String(decoding: data, as: UTF8.self), forKey: Keys.linkComputerChecklist)
        }
    }

    public var themePreference: ThemePreference {
        get { storage.string(forKey: Keys.themePreference).flatMap(ThemePreference.init(rawValue:)) ?? .adaptive }
        set { storage.set(newValue.rawValue, forKey: Keys.themePreference) }
    }

    /// The custom theme the active server's settings last chose for this
    /// device (`ThemeSettings`), kept so launch and an offline start paint
    /// it before the server's settings are read; nil when a built-in one
    /// (`themePreference`) applies.
    public var customTheme: CustomTheme? {
        get {
            guard let json = storage.string(forKey: Keys.customTheme),
                  let value = try? JSONDecoder().decode(JSONValue.self, from: Data(json.utf8)) else { return nil }
            return ThemeSettings.theme(value)
        }
        set {
            let data = newValue.flatMap { try? JSONEncoder().encode(ThemeSettings.json($0)) }
            storage.set(data.map { String(decoding: $0, as: UTF8.self) }, forKey: Keys.customTheme)
        }
    }


    /// Ten taps on Settings › Version.
    public var devModeEnabled: Bool {
        get { storage.string(forKey: Keys.devModeEnabled) == "true" }
        set { storage.set(newValue ? "true" : nil, forKey: Keys.devModeEnabled) }
    }

    /// Developer › Markdown Copy v2: a long press on an agent's markdown
    /// opens the text selection screen instead of copying the paragraph
    /// (localSettings.ts `markdownCopyV2`).
    public var markdownCopyV2: Bool {
        get { storage.string(forKey: Keys.markdownCopyV2) == "true" }
        set { storage.set(newValue ? "true" : nil, forKey: Keys.markdownCopyV2) }
    }

    /// localSettings.ts `zenMode`: the tablet shell's zen control collapses
    /// the sidebar, and the composer trims its controls.
    public var zenMode: Bool {
        get { storage.string(forKey: Keys.zenMode) == "true" }
        set { storage.set(newValue ? "true" : nil, forKey: Keys.zenMode) }
    }

    /// Settings › Agents › Open task after dictating: a task started from
    /// home's microphone opens (the default), or starts while home stays.
    public var dictationOpensTask: Bool {
        get { storage.string(forKey: Keys.dictationStaysHome) != "true" }
        set { storage.set(newValue ? nil : "true", forKey: Keys.dictationStaysHome) }
    }

    /// Settings › Agents › Multilingual dictation: a recording listens in
    /// the person's two most likely languages and keeps the one spoken
    /// (the default), or only in the most likely one.
    public var multilingualDictation: Bool {
        get { storage.string(forKey: Keys.dictationOneLanguage) != "true" }
        set { storage.set(newValue ? nil : "true", forKey: Keys.dictationOneLanguage) }
    }

    /// Settings › Agents › Chat pages, a preview while it is shaped: an
    /// agent's chat gets desktop's side panel as pages beside it (Activity,
    /// Changes, Browser), swiped between, with tabs under the composer.
    /// Off by default; read as a chat opens.
    public var chatPages: Bool {
        get { storage.string(forKey: Keys.chatPages) == "true" }
        set { storage.set(newValue ? "true" : nil, forKey: Keys.chatPages) }
    }

    /// Settings › Agents › Context ring: with chat pages, the context share
    /// as a ring at the end of the composer's row (the default), or the
    /// line under the composer.
    public var contextRing: Bool {
        get { storage.string(forKey: Keys.contextLine) != "true" }
        set { storage.set(newValue ? nil : "true", forKey: Keys.contextLine) }
    }

    /// Settings › Agents › Subtle send button: with chat pages, the round
    /// button a step off the glass (the default), or white as elsewhere.
    public var subtleSendButton: Bool {
        get { storage.string(forKey: Keys.sendButtonWhite) != "true" }
        set { storage.set(newValue ? nil : "true", forKey: Keys.sendButtonWhite) }
    }

    /// Settings › Appearance › Group tool calls: in an agent's chat each
    /// run of tool calls is one grey line (the default), or every call is
    /// a row of its own.
    public var groupsToolCalls: Bool {
        get { storage.string(forKey: Keys.toolCallsUngrouped) != "true" }
        set { storage.set(newValue ? nil : "true", forKey: Keys.toolCallsUngrouped) }
    }

    /// Settings › Appearance › Highlight unread subtasks: a subtask's row
    /// on home stands out while it is unread, as a task's does; off (the
    /// default), only top-level rows do.
    public var highlightsSubtasks: Bool {
        get { storage.string(forKey: Keys.subtasksHighlighted) == "true" }
        set { storage.set(newValue ? "true" : nil, forKey: Keys.subtasksHighlighted) }
    }

    /// Settings › Appearance › Show thinking: in an agent's chat its
    /// reasoning shows under a "Thinking" line, always open; off (the
    /// default), it is never shown.
    public var showsThinking: Bool {
        get { storage.string(forKey: Keys.thinkingShown) == "true" }
        set { storage.set(newValue ? "true" : nil, forKey: Keys.thinkingShown) }
    }

    /// Settings › Appearance › Always use bubbles: an agent's chat is drawn
    /// as a channel's is, the agent's words in another person's bubble at
    /// the left and its tool calls in quieter ones, over the channels'
    /// wallpaper (on unless turned off); off, they lie on the plain ground.
    public var alwaysBubbles: Bool {
        get { storage.string(forKey: Keys.alwaysBubbles) != "false" }
        set { storage.set(newValue ? nil : "false", forKey: Keys.alwaysBubbles) }
    }

    /// The tab the composer's emoji and stickers panel was last put on:
    /// stickers until one is chosen.
    public var composerPanelStickers: Bool {
        get { storage.string(forKey: Keys.composerPanel) != "emoji" }
        set { storage.set(newValue ? "stickers" : "emoji", forKey: Keys.composerPanel) }
    }

    /// The emoji last put into a message from that panel, the newest first.
    public var recentEmoji: [String] {
        get { storage.string(forKey: Keys.recentEmoji)?.split(separator: " ").map(String.init) ?? [] }
        set { storage.set(newValue.isEmpty ? nil : newValue.joined(separator: " "), forKey: Keys.recentEmoji) }
    }

    /// The projects showing every worktree on the grouped home list
    /// (localSettings.ts `expandedProjects`, keyed by project id).
    public var expandedProjects: Set<String> {
        get {
            guard let json = storage.string(forKey: Keys.expandedProjects),
                  let value = try? JSONDecoder().decode([String: Bool].self, from: Data(json.utf8)) else {
                return []
            }
            return Set(value.filter(\.value).keys)
        }
        set {
            let record = Dictionary(uniqueKeysWithValues: newValue.map { ($0, true) })
            let data = (try? JSONEncoder().encode(record)) ?? Data()
            storage.set(newValue.isEmpty ? nil : String(decoding: data, as: UTF8.self), forKey: Keys.expandedProjects)
        }
    }

    /// The CLI versions whose outdated warning was dismissed in the chat, by
    /// machine id (localSettings.ts `acknowledgedCliVersions`).
    public var acknowledgedCliVersions: [String: String] {
        get {
            guard let json = storage.string(forKey: Keys.acknowledgedCliVersions),
                  let value = try? JSONDecoder().decode([String: String].self, from: Data(json.utf8)) else {
                return [:]
            }
            return value
        }
        set {
            let data = (try? JSONEncoder().encode(newValue)) ?? Data()
            storage.set(newValue.isEmpty ? nil : String(decoding: data, as: UTF8.self), forKey: Keys.acknowledgedCliVersions)
        }
    }

    /// The new-session draft (persistence.ts `new-session-draft-v1`), nil
    /// until one is saved.
    public var newSessionDraft: NewSessionDraft? {
        get {
            storage.string(forKey: NewSessionDraft.storageKey).flatMap {
                NewSessionDraft(json: $0, now: Int64(Date().timeIntervalSince1970 * 1000))
            }
        }
        set { storage.set(newValue?.json, forKey: NewSessionDraft.storageKey) }
    }

    public func clear() {
        for key in [Keys.linkComputerChecklist, Keys.composerPanel, Keys.recentEmoji, Keys.themePreference, Keys.customTheme, Keys.devModeEnabled, Keys.markdownCopyV2, Keys.expandedProjects, Keys.acknowledgedCliVersions, Keys.registeredPushToken, Keys.zenMode, Keys.dictationStaysHome, Keys.toolCallsUngrouped, Keys.subtasksHighlighted, Keys.thinkingShown, Keys.alwaysBubbles, NewSessionDraft.storageKey] {
            storage.set(nil, forKey: key)
        }
    }

    /// persistence.registered-push-token-v1, scoped to this account's local-settings suite.
    /// Sign-out clears it so a later sign-in registers the installation again.
    public var registeredPushToken: String? {
        get { storage.string(forKey: Keys.registeredPushToken) }
        set { storage.set(newValue, forKey: Keys.registeredPushToken) }
    }

    private enum Keys {
        static let linkComputerChecklist = "linkComputerChecklist"
        static let themePreference = "themePreference"
        static let customTheme = "customTheme"
        /// The chat's and Home's renderer picks, from when Appearance
        /// offered UICollectionView and UITableView beside UltraList.
        /// The migration card's flag answer, kept per account before; now in memory only.
        static let retired = ["chatListRenderer", "homeListRenderer", "posthog.direct-connection-migration-note"]

        static let devModeEnabled = "devModeEnabled"
        static let markdownCopyV2 = "markdownCopyV2"
        static let expandedProjects = "expandedProjects"
        static let acknowledgedCliVersions = "acknowledgedCliVersions"
        static let registeredPushToken = "registered-push-token-v1"
        static let zenMode = "zenMode"
        static let dictationStaysHome = "dictationStaysHome"
        static let dictationOneLanguage = "dictationOneLanguage"
        static let chatPages = "chatPages"
        static let contextLine = "contextLine"
        static let sendButtonWhite = "sendButtonWhite"
        static let toolCallsUngrouped = "toolCallsUngrouped"
        static let subtasksHighlighted = "subtasksHighlighted"
        static let thinkingShown = "thinkingShown"
        static let alwaysBubbles = "alwaysBubbles"
        static let composerPanel = "composerPanel"
        static let recentEmoji = "recentEmoji"
    }
}
