import Foundation
import HappyWire

// The Plugin Store: plugins shown as small apps to install, the way the App
// Store shows apps (happy-cluster's "Plugin Store API contract"). A plugin's
// `store` holds what people read about it; `install` says which button it
// shows. What each shelf, row, button and fact says is decided here, so the
// screens only draw it.

/// A picture or video a plugin ships for its store page, served by digest
/// from the plugins' image route.
public struct PluginAsset: Decodable, Equatable, Sendable {
    public enum Kind: String, Equatable, Sendable { case image, video }

    /// What the guide's Markdown calls it.
    public var name: String
    public var kind: Kind
    public var digest: String
    public var mime: String
    /// A video's is its poster's.
    public var thumbhash: String?
    /// A video's are its poster's.
    public var width: Double
    public var height: Double
    /// A video's still, shown until it plays.
    public var poster: PluginImage?

    public init(name: String, kind: Kind = .image, digest: String, mime: String = "image/png", thumbhash: String? = nil,
                width: Double = 0, height: Double = 0, poster: PluginImage? = nil) {
        self.name = name; self.kind = kind; self.digest = digest; self.mime = mime; self.thumbhash = thumbhash
        self.width = width; self.height = height; self.poster = poster
    }

    enum CodingKeys: String, CodingKey { case name, kind, digest, mime, thumbhash, width, height, poster }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        digest = try c.decode(String.self, forKey: .digest)
        name = (try? c.decodeIfPresent(String.self, forKey: .name)) ?? digest
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)).flatMap(Kind.init(rawValue:)) ?? .image
        mime = (try? c.decodeIfPresent(String.self, forKey: .mime)) ?? ""
        thumbhash = (try? c.decodeIfPresent(String.self, forKey: .thumbhash)).flatMap { $0.isEmpty ? nil : $0 }
        width = (try? c.decodeIfPresent(Double.self, forKey: .width)) ?? 0
        height = (try? c.decodeIfPresent(Double.self, forKey: .height)) ?? 0
        poster = try? c.decodeIfPresent(PluginImage.self, forKey: .poster)
    }

    /// Its bytes on the server.
    public var image: PluginImage { PluginImage(digest: digest, thumbhash: thumbhash) }
    /// What is drawn for it: a video's poster, else itself.
    public var still: PluginImage { kind == .video ? (poster ?? image) : image }

    /// Width over height; a square when the server doesn't say.
    public var aspect: Double { width > 0 && height > 0 ? width / height : 1 }
}

/// Which button a plugin shows, as the server decides it.
public struct PluginInstallState: Decodable, Equatable, Sendable {
    public enum State: String, Equatable, Sendable { case notInstalled, needsSetup, ready }
    public var state: State
    /// The installation Open and Configure act on; nil when not installed.
    public var installationId: String?

    public init(state: State, installationId: String? = nil) { self.state = state; self.installationId = installationId }

    enum CodingKeys: String, CodingKey { case state, installationId }
    struct Unknown: Error {}
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let state = State(rawValue: try c.decode(String.self, forKey: .state)) else { throw Unknown() }
        self.state = state
        installationId = (try? c.decodeIfPresent(String.self, forKey: .installationId)).flatMap { $0.isEmpty ? nil : $0 }
    }
}

/// How using a plugin is paid for. Never a price: what a call costs
/// changes, the kind doesn't.
public struct PluginPricing: Decodable, Equatable, Sendable {
    /// A kind this app doesn't know reads as `free`, with its note.
    public enum Kind: String, Equatable, Sendable { case free, payPerUse, ownAccount }
    public var kind: Kind
    public var note: String?

    public init(kind: Kind, note: String? = nil) { self.kind = kind; self.note = note }

    enum CodingKeys: String, CodingKey { case kind, note }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        kind = (try? c.decodeIfPresent(String.self, forKey: .kind)).flatMap(Kind.init(rawValue:)) ?? .free
        note = (try? c.decodeIfPresent(String.self, forKey: .note)).flatMap { $0.isEmpty ? nil : $0 }
    }
}

/// Who made a plugin.
public struct PluginPublisher: Decodable, Equatable, Sendable {
    public var name: String
    public var url: String?
    /// Happy's own, compiled into the server; anything else is the team's.
    public var builtIn: Bool

    public init(name: String, url: String? = nil, builtIn: Bool = true) { self.name = name; self.url = url; self.builtIn = builtIn }

    enum CodingKeys: String, CodingKey { case name, url, builtIn }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        name = try c.decode(String.self, forKey: .name)
        url = (try? c.decodeIfPresent(String.self, forKey: .url)).flatMap { $0.isEmpty ? nil : $0 }
        builtIn = (try? c.decodeIfPresent(Bool.self, forKey: .builtIn)) ?? true
    }
}

/// A shelf in the store.
public struct PluginCategory: Decodable, Equatable, Sendable {
    public var id: String
    public var title: String
    /// Where its shelf goes, 0 first.
    public var order: Int

    public init(id: String, title: String, order: Int = 0) { self.id = id; self.title = title; self.order = order }

    enum CodingKeys: String, CodingKey { case id, title, order }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = (try? c.decodeIfPresent(String.self, forKey: .title)).flatMap { $0.isEmpty ? nil : $0 } ?? id
        order = (try? c.decodeIfPresent(Int.self, forKey: .order)) ?? .max
    }
}

/// A plugin's own fact for its facts row ("Models · 3 · Nano Banana, Seedream").
public struct PluginStoreFact: Decodable, Equatable, Sendable {
    public var label: String
    public var value: String
    public var detail: String?

    public init(label: String, value: String, detail: String? = nil) { self.label = label; self.value = value; self.detail = detail }
}

/// One of a plugin's preview screenshots.
public struct PluginPreview: Decodable, Equatable, Sendable {
    public enum Platform: String, Equatable, Sendable { case desktop, phone }
    public var platform: Platform
    public var image: PluginAsset
    public var caption: String?

    public init(platform: Platform, image: PluginAsset, caption: String? = nil) {
        self.platform = platform; self.image = image; self.caption = caption
    }

    enum CodingKeys: String, CodingKey { case platform, image, caption }
    struct Unknown: Error {}
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        guard let platform = Platform(rawValue: try c.decode(String.self, forKey: .platform)) else { throw Unknown() }
        self.platform = platform
        image = try c.decode(PluginAsset.self, forKey: .image)
        caption = (try? c.decodeIfPresent(String.self, forKey: .caption)).flatMap { $0.isEmpty ? nil : $0 }
    }
}

/// A plugin on one of the cards at the top of Discover.
public struct PluginFeature: Decodable, Equatable, Sendable {
    /// Small capitals over the headline: "NEW THIS WEEK".
    public var eyebrow: String
    public var headline: String
    public var image: PluginAsset

    public init(eyebrow: String, headline: String, image: PluginAsset) { self.eyebrow = eyebrow; self.headline = headline; self.image = image }
}

/// One thing agents can do with a plugin, in words a person reads, with
/// the tools that do it.
public struct PluginToolGroup: Decodable, Equatable, Sendable, Identifiable {
    public struct Tool: Decodable, Equatable, Sendable {
        /// The tool's own name, as default-tools names it.
        public var name: String
        /// What a person reads: "Open a pull request".
        public var title: String
        public var description: String?

        public init(name: String, title: String? = nil, description: String? = nil) {
            self.name = name; self.title = title ?? name; self.description = description
        }

        enum CodingKeys: String, CodingKey { case name, title, description }
        public init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            name = try c.decode(String.self, forKey: .name)
            title = (try? c.decodeIfPresent(String.self, forKey: .title)).flatMap { $0.isEmpty ? nil : $0 } ?? name
            description = (try? c.decodeIfPresent(String.self, forKey: .description)).flatMap { $0.isEmpty ? nil : $0 }
        }
    }

    public var id: String
    public var title: String
    public var description: String
    /// An Ionicons name.
    public var icon: String?
    public var tools: [Tool]

    public init(id: String, title: String, description: String = "", icon: String? = nil, tools: [Tool] = []) {
        self.id = id; self.title = title; self.description = description; self.icon = icon; self.tools = tools
    }

    enum CodingKeys: String, CodingKey { case id, title, description, icon, tools }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        title = (try? c.decodeIfPresent(String.self, forKey: .title)).flatMap { $0.isEmpty ? nil : $0 } ?? id
        description = (try? c.decodeIfPresent(String.self, forKey: .description)) ?? ""
        icon = (try? c.decodeIfPresent(String.self, forKey: .icon)).flatMap { $0.isEmpty ? nil : $0 }
        tools = ((try? c.decodeIfPresent([Lossy<Tool>].self, forKey: .tools)) ?? []).compactMap(\.value)
    }
}

/// A plugin's own guide to one way in: Markdown whose `![alt](name)`
/// names one of its assets.
public struct PluginGuide: Decodable, Equatable, Sendable {
    public struct Link: Decodable, Equatable, Sendable {
        public var label: String
        public var url: String
        public init(label: String, url: String) { self.label = label; self.url = url }
    }

    public var markdown: String
    public var link: Link?
    public var assets: [PluginAsset]

    public init(markdown: String, link: Link? = nil, assets: [PluginAsset] = []) { self.markdown = markdown; self.link = link; self.assets = assets }

    enum CodingKeys: String, CodingKey { case markdown, link, assets }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        markdown = (try? c.decodeIfPresent(String.self, forKey: .markdown)) ?? ""
        link = try? c.decodeIfPresent(Link.self, forKey: .link)
        assets = ((try? c.decodeIfPresent([Lossy<PluginAsset>].self, forKey: .assets)) ?? []).compactMap(\.value)
    }

    public func asset(_ name: String) -> PluginAsset? { assets.first { $0.name == name } }

    /// The guide in pieces to draw one after another: text, and the
    /// pictures and videos it names on lines of their own. A name with no
    /// asset is dropped; an absolute URL stays a link in the text.
    public enum Block: Equatable, Sendable {
        case text(String)
        case asset(PluginAsset, alt: String)
    }

    public var blocks: [Block] {
        var blocks: [Block] = []
        var text: [Substring] = []
        func flush() {
            let joined = text.joined(separator: "\n").trimmingCharacters(in: .newlines)
            if !joined.trimmingCharacters(in: .whitespaces).isEmpty { blocks.append(.text(joined)) }
            text = []
        }
        for line in markdown.split(separator: "\n", omittingEmptySubsequences: false) {
            let trimmed = line.trimmingCharacters(in: .whitespaces)
            if trimmed.hasPrefix("!["), trimmed.hasSuffix(")"), let close = trimmed.range(of: "]("),
               trimmed.firstIndex(of: "]") == close.lowerBound {
                let alt = String(trimmed[trimmed.index(trimmed.startIndex, offsetBy: 2)..<close.lowerBound])
                let name = String(trimmed[close.upperBound..<trimmed.index(before: trimmed.endIndex)])
                if name.contains("://") { text.append(line); continue }
                guard let asset = asset(name) else { continue }
                flush()
                blocks.append(.asset(asset, alt: alt))
                continue
            }
            text.append(line)
        }
        flush()
        return blocks
    }
}

/// What the store says about one way in, joined with `auth.methods` by ID.
public struct PluginMethodStore: Decodable, Equatable, Sendable {
    public var id: String
    public var summary: String
    public var recommended: Bool
    public var setupGuide: PluginGuide?

    public init(id: String, summary: String = "", recommended: Bool = false, setupGuide: PluginGuide? = nil) {
        self.id = id; self.summary = summary; self.recommended = recommended; self.setupGuide = setupGuide
    }

    enum CodingKeys: String, CodingKey { case id, summary, recommended, setupGuide }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        summary = (try? c.decodeIfPresent(String.self, forKey: .summary)) ?? ""
        recommended = (try? c.decodeIfPresent(Bool.self, forKey: .recommended)) ?? false
        let guide = try? c.decodeIfPresent(PluginGuide.self, forKey: .setupGuide)
        // A guide with nothing to read is no guide: no link to it.
        setupGuide = guide.flatMap { $0.markdown.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
    }
}

/// A plugin's store page.
public struct PluginStorePage: Decodable, Equatable, Sendable {
    public var tagline: String
    public var category: PluginCategory
    public var publisher: PluginPublisher
    public var pricing: PluginPricing
    /// Markdown.
    public var about: String
    public var facts: [PluginStoreFact]
    public var previews: [PluginPreview]
    public var featured: PluginFeature?
    public var toolGroups: [PluginToolGroup]
    public var methods: [PluginMethodStore]

    public init(tagline: String, category: PluginCategory, publisher: PluginPublisher = PluginPublisher(name: "Happy"),
                pricing: PluginPricing = PluginPricing(kind: .free), about: String = "", facts: [PluginStoreFact] = [], previews: [PluginPreview] = [],
                featured: PluginFeature? = nil, toolGroups: [PluginToolGroup] = [], methods: [PluginMethodStore] = []) {
        self.tagline = tagline; self.category = category; self.publisher = publisher; self.pricing = pricing; self.about = about
        self.facts = facts; self.previews = previews; self.featured = featured; self.toolGroups = toolGroups; self.methods = methods
    }

    enum CodingKeys: String, CodingKey { case tagline, category, publisher, pricing, about, facts, previews, featured, toolGroups, methods }
    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        tagline = (try? c.decodeIfPresent(String.self, forKey: .tagline)) ?? ""
        category = try c.decode(PluginCategory.self, forKey: .category)
        publisher = (try? c.decodeIfPresent(PluginPublisher.self, forKey: .publisher)) ?? PluginPublisher(name: "Happy")
        pricing = (try? c.decodeIfPresent(PluginPricing.self, forKey: .pricing)) ?? PluginPricing(kind: .free)
        about = (try? c.decodeIfPresent(String.self, forKey: .about)) ?? ""
        facts = ((try? c.decodeIfPresent([Lossy<PluginStoreFact>].self, forKey: .facts)) ?? []).compactMap(\.value)
        previews = ((try? c.decodeIfPresent([Lossy<PluginPreview>].self, forKey: .previews)) ?? []).compactMap(\.value)
        featured = try? c.decodeIfPresent(PluginFeature.self, forKey: .featured)
        toolGroups = ((try? c.decodeIfPresent([Lossy<PluginToolGroup>].self, forKey: .toolGroups)) ?? []).compactMap(\.value)
        methods = ((try? c.decodeIfPresent([Lossy<PluginMethodStore>].self, forKey: .methods)) ?? []).compactMap(\.value)
    }
}

extension Plugin {
    /// One line a person reads under its name: its tagline, else (no store
    /// page) the first line of its description.
    public var tagline: String {
        if let tagline = store?.tagline, !tagline.isEmpty { return tagline }
        return description.split(whereSeparator: \.isNewline).first.map(String.init) ?? ""
    }

    /// What agents can do with it. Without a store page its tools are one
    /// group named as the plugin.
    public var toolGroups: [PluginToolGroup] {
        if let groups = store?.toolGroups, !groups.isEmpty { return groups }
        guard !tools.isEmpty else { return [] }
        return [PluginToolGroup(id: "tools", title: name, description: tagline, icon: nil,
                                tools: tools.map { PluginToolGroup.Tool(name: $0.name, title: $0.name, description: $0.summary.isEmpty ? nil : $0.summary) })]
    }

    /// Every action across its groups.
    public var actionCount: Int { toolGroups.reduce(0) { $0 + $1.tools.count } }

    /// What a phone shows: only the phone previews, in order.
    public var phonePreviews: [PluginPreview] { (store?.previews ?? []).filter { $0.platform == .phone } }

    public var publisher: PluginPublisher { store?.publisher ?? PluginPublisher(name: "Happy") }
    public var pricing: PluginPricing { store?.pricing ?? PluginPricing(kind: .free) }

    /// The store's word on one of its ways in.
    public func methodStore(_ method: PluginAuthMethod) -> PluginMethodStore {
        store?.methods.first { $0.id == method.id } ?? PluginMethodStore(id: method.id)
    }

    /// Its ways in, the recommended one first, else as the server lists them.
    public var orderedMethods: [PluginAuthMethod] {
        let recommended = authMethods.filter { methodStore($0).recommended }
        return recommended + authMethods.filter { !methodStore($0).recommended }
    }
}

/// The store's three tabs.
public enum PluginStoreSegment: String, CaseIterable, Equatable, Sendable {
    case discover, installed, team
}

/// What one plugin's pill button says and does.
public enum PluginStoreAction: Equatable, Sendable {
    /// Not installed: Install.
    case install
    /// Installed and ready: Open.
    case open
    /// Installed, waiting for a sign-in: Configure.
    case configure
    /// A write runs, or the server is still installing it: a spinner.
    case working
    /// The person may not install or set it up here: View, which opens
    /// its page and nothing more.
    case view
}

/// One shelf of the store.
public struct PluginShelf: Equatable, Sendable, Identifiable {
    public var id: String
    public var title: String
    public var plugins: [Plugin]

    public init(id: String, title: String, plugins: [Plugin]) { self.id = id; self.title = title; self.plugins = plugins }
}

/// One of the facts under a plugin's header: a small caption, a big value
/// and a quiet line, as the App Store draws them.
public struct PluginFact: Equatable, Sendable {
    public enum Tone: Equatable, Sendable { case plain, warning, success }
    public var caption: String
    public var value: String
    public var detail: String
    public var tone: Tone

    public init(caption: String, value: String, detail: String = "", tone: Tone = .plain) {
        self.caption = caption; self.value = value; self.detail = detail; self.tone = tone
    }
}

extension PluginCatalog {
    /// Where the plugin stands: the server's word, else (a server from
    /// before the store) read off the installations.
    public func installState(_ plugin: Plugin) -> PluginInstallState {
        if let install = plugin.install { return install }
        if plugin.kind == .feature { return PluginInstallState(state: installed(plugin) ? .ready : .notInstalled, installationId: plugin.id) }
        let mine = installations(of: plugin.id)
        if let ready = mine.first(where: { $0.status == .active }) { return PluginInstallState(state: .ready, installationId: ready.id) }
        if let first = mine.first { return PluginInstallState(state: .needsSetup, installationId: first.id) }
        return PluginInstallState(state: .notInstalled)
    }

    /// The installation Open and Configure act on.
    public func installation(for plugin: Plugin) -> PluginInstallation? {
        guard let id = installState(plugin).installationId else { return nil }
        return installations?.first { $0.id == id }
    }

    /// What its button says, given whether a write for it runs (`busy`).
    public func action(_ plugin: Plugin, busy: Bool = false) -> PluginStoreAction {
        if busy { return .working }
        // Anyone installs a feature for themselves; the team's are a manager's.
        let mayChange = plugin.kind == .feature || canManage
        switch installState(plugin).state {
        case .notInstalled: return mayChange ? .install : .view
        case .ready: return .open
        case .needsSetup:
            if installation(for: plugin)?.status == .installing { return .working }
            return mayChange ? .configure : .view
        }
    }

    public func isInstalled(_ plugin: Plugin) -> Bool { installState(plugin).state != .notInstalled }
    public func needsSetup(_ plugin: Plugin) -> Bool { installState(plugin).state == .needsSetup }

    /// What a search keeps: every word found in its name, tagline,
    /// category, maker or one of its groups' titles.
    public static func matches(_ plugin: Plugin, query: String) -> Bool {
        let words = query.lowercased().split(whereSeparator: \.isWhitespace)
        guard !words.isEmpty else { return true }
        let haystack = ([plugin.name, plugin.tagline, plugin.store?.category.title ?? "", plugin.publisher.name]
            + plugin.toolGroups.map(\.title)).joined(separator: " ").lowercased()
        return words.allSatisfy { haystack.contains($0) }
    }

    /// The shelves a tab shows for `query`. Rows are by name, as the
    /// catalog is.
    ///
    /// - Discover: only what isn't installed (needing setup counts as
    ///   installed), a shelf per category by its order, then the plugins
    ///   without a store page; a category with nothing left has no shelf.
    /// - Installed: everything installed, what needs setup first.
    /// - Made by your team: what isn't built in.
    /// - Searching, any tab: one shelf of what matches there.
    public func shelves(_ segment: PluginStoreSegment, query: String = "", words: ShelfWords = ShelfWords()) -> [PluginShelf] {
        let searching = !query.trimmingCharacters(in: .whitespaces).isEmpty
        let kept = plugins.filter { Self.matches($0, query: query) }
        func installedFirstSetup() -> [Plugin] {
            let installed = kept.filter(isInstalled)
            return installed.filter(needsSetup) + installed.filter { !needsSetup($0) }
        }
        switch segment {
        case .installed:
            let installed = installedFirstSetup()
            return installed.isEmpty ? [] : [PluginShelf(id: "installed", title: words.installed, plugins: installed)]
        case .team:
            let team = kept.filter { !$0.publisher.builtIn }
            return team.isEmpty ? [] : [PluginShelf(id: "team", title: words.team, plugins: team)]
        case .discover:
            let kept = kept.filter { !isInstalled($0) }
            if searching { return kept.isEmpty ? [] : [PluginShelf(id: "results", title: words.results, plugins: kept)] }
            var shelves: [PluginShelf] = []
            var categories: [PluginCategory] = []
            for plugin in kept {
                if let category = plugin.store?.category, !categories.contains(where: { $0.id == category.id }) { categories.append(category) }
            }
            categories.sort { ($0.order, $0.title.lowercased(), $0.id) < ($1.order, $1.title.lowercased(), $1.id) }
            for category in categories {
                shelves.append(PluginShelf(id: "category-\(category.id)", title: category.title, plugins: kept.filter { $0.store?.category.id == category.id }))
            }
            let loose = kept.filter { $0.store == nil }
            if !loose.isEmpty { shelves.append(PluginShelf(id: "more", title: categories.isEmpty ? words.all : words.more, plugins: loose)) }
            return shelves
        }
    }

    /// The plugins on Discover's cards, as the catalog lists them; an
    /// installed one has none.
    public var featured: [Plugin] { plugins.filter { $0.store?.featured != nil && !isInstalled($0) } }

    /// Whether everything offered is installed, so Discover has nothing left.
    public var everythingInstalled: Bool { !plugins.isEmpty && plugins.allSatisfy(isInstalled) }

    /// How many each tab holds, beside its name.
    public var installedCount: Int { plugins.filter(isInstalled).count }
    public var teamCount: Int { plugins.filter { !$0.publisher.builtIn }.count }

    /// A plugin's facts row: abilities, its status once installed (else
    /// what setting it up takes), pricing, maker, then its own facts.
    public func facts(_ plugin: Plugin, words: FactWords = FactWords()) -> [PluginFact] {
        var facts: [PluginFact] = []
        let groups = plugin.toolGroups
        if !groups.isEmpty {
            facts.append(PluginFact(caption: words.abilities, value: "\(groups.count)", detail: words.abilitiesDetail(groups.count, plugin.actionCount)))
        }
        switch installState(plugin).state {
        case .ready where plugin.kind == .integration:
            facts.append(PluginFact(caption: words.status, value: words.ready, detail: words.readyDetail, tone: .success))
        case .needsSetup:
            switch installation(for: plugin)?.status {
            case .configurationNeeded?:
                facts.append(PluginFact(caption: words.status, value: words.needsSetup, detail: words.oneMoreStep, tone: .warning))
            case .submitting?:
                facts.append(PluginFact(caption: words.status, value: words.connecting, detail: words.connectingDetail))
            case .configurationFailed?:
                facts.append(PluginFact(caption: words.status, value: words.setupFailed, detail: words.setupFailedDetail, tone: .warning))
            default:
                facts.append(PluginFact(caption: words.status, value: words.needsSetup, detail: words.needsSetupDetail, tone: .warning))
            }
        default:
            if plugin.kind == .integration {
                facts.append(plugin.authRequired
                    ? PluginFact(caption: words.setup, value: words.setupSignIn, detail: words.setupSignInDetail)
                    : PluginFact(caption: words.setup, value: words.setupNone, detail: words.setupNoneDetail, tone: .success))
            }
        }
        let pricing = plugin.pricing
        facts.append(PluginFact(caption: words.pricing, value: words.pricing(pricing.kind), detail: pricing.note ?? words.pricingDetail(pricing.kind)))
        let publisher = plugin.publisher
        facts.append(PluginFact(caption: words.madeBy, value: publisher.name, detail: publisher.builtIn ? words.builtIn : words.yourTeam))
        for fact in plugin.store?.facts ?? [] {
            facts.append(PluginFact(caption: fact.label.uppercased(), value: fact.value, detail: fact.detail ?? ""))
        }
        return facts
    }

    /// The words shelves are titled with.
    public struct ShelfWords: Sendable {
        public var installed = "Installed"
        public var team = "Made by your team"
        public var results = "Results"
        public var more = "More plugins"
        public var all = "All plugins"
        public init() {}
    }

    /// The facts' words.
    public struct FactWords: Sendable {
        public var abilities = "ABILITIES"
        public var status = "STATUS"
        public var setup = "SETUP"
        public var pricing = "PRICING"
        public var madeBy = "MADE BY"
        public var ready = "Ready"
        public var readyDetail = "working now"
        public var needsSetup = "Needs setup"
        public var needsSetupDetail = "not connected yet"
        public var oneMoreStep = "one more step"
        public var connecting = "Connecting"
        public var connectingDetail = "finishing setup"
        public var setupFailed = "Setup failed"
        public var setupFailedDetail = "try again"
        public var setupNone = "None"
        public var setupNoneDetail = "works right away"
        public var setupSignIn = "Sign in"
        public var setupSignInDetail = "connect an account"
        public var builtIn = "built in"
        public var yourTeam = "your team"
        public init() {}

        public func abilitiesDetail(_ groups: Int, _ actions: Int) -> String {
            "\(groups == 1 ? "group" : "groups"), \(actions) \(actions == 1 ? "action" : "actions")"
        }

        public func pricing(_ kind: PluginPricing.Kind) -> String {
            switch kind {
            case .free: "Free"
            case .payPerUse: "Pay per use"
            case .ownAccount: "Your plan"
            }
        }

        public func pricingDetail(_ kind: PluginPricing.Kind) -> String {
            switch kind {
            case .free: "nothing to pay"
            case .payPerUse: "from your Happy credits"
            case .ownAccount: "uses your own account"
            }
        }
    }
}

/// Which of an installation's tool groups agents may use
/// (`/default-tools`'s `groups`).
public struct PluginGroupDefaults: Equatable, Sendable {
    public enum State: String, Equatable, Sendable { case on, off, partial }
    public var groups: [String: State]

    public init(groups: [String: State]) { self.groups = groups }

    /// A group the server doesn't name is on.
    public func isOn(_ id: String) -> Bool { (groups[id] ?? .on) != .off }
}

extension AgentClient {
    /// The tool groups an installation's agents may use.
    public func pluginGroupDefaults(_ installationId: String) async throws -> PluginGroupDefaults {
        struct Group: Decodable { var id: String; var state: String }
        struct Defaults: Decodable { var groups: [Lossy<Group>]? }
        struct Response: Decodable { var defaults: Defaults }
        let read = try await decode(Response.self, "GET", Self.installation(installationId) + "/default-tools")
        let groups = (read.defaults.groups ?? []).compactMap(\.value).compactMap { group in
            PluginGroupDefaults.State(rawValue: group.state).map { (group.id, $0) }
        }
        return PluginGroupDefaults(groups: Dictionary(groups, uniquingKeysWith: { first, _ in first }))
    }

    /// Allows exactly `groups`' tools.
    public func setPluginGroups(_ installationId: String, groups: [String]) async throws {
        _ = try await send("PUT", Self.installation(installationId) + "/default-tools", json: .object(["groups": .array(groups.map(JSONValue.string))]))
    }
}
