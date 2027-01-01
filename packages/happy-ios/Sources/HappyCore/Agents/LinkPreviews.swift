import Foundation
import HappyWire

/// What a Happy Cloud server read about one web link a person wrote
/// (`GET /v0/link-previews`, desktop's `linkPreviewsStore.ts`): a page with
/// its title, a picture the link points straight at, or a recording's page
/// with its poster.
public struct LinkPreview: Equatable, Sendable {
    public enum Kind: String, Equatable, Sendable {
        case page, image, video
        /// A Happy link to the reader's own server: what it names, as the
        /// server read it for the reader (`capabilities.happyLinkPreviews`).
        case happy
    }

    /// What a Happy link names, as the server read it for the reader: its
    /// kind, whether they may see it, its live title and the line under
    /// it, and a picture where it has one. Nothing is known of what they
    /// may not see but that.
    public struct Happy: Equatable, Sendable {
        /// `agent`, `message`, `channel`, `surface`, `vault`, `vaultFile`, `user`,
        /// `artifact`, `space`, `workspace`, `project`, `quest`, `file`, `settings`,
        /// `computer` or `repository`.
        public var type: String
        public var access: Bool
        public var title: String?
        public var subtitle: String?
        /// What an agent is: `task`, `bot`, `subtask`, `subagent` or `session`.
        public var agentRole: String?
        public var status: String?
        /// A message's few words.
        public var snippet: String?

        /// What heads its card: its kind, an agent's as what it is.
        public var kindLabel: String {
            switch type {
            case "agent":
                switch agentRole {
                case "task": L.native_happyCards_task
                case "bot": L.native_happyCards_bot
                case "subtask", "subagent": L.native_happyCards_subtask
                default: L.native_happyCards_conversation
                }
            case "message": L.native_happyCards_message
            case "channel": L.native_happyCards_channel
            case "vault": L.native_happyCards_vault
            case "vaultFile", "file": L.native_happyCards_file
            case "user": L.native_happyCards_person
            case "artifact": L.native_happyCards_artifact
            case "space": L.native_happyCards_space
            case "quest": L.native_quests_untitled
            case "computer": L.native_happyCards_computer
            case "repository": L.native_happyCards_repository
            case "settings": L.native_happyReferences_settings
            default: L.native_happyCards_surface
            }
        }

        public init(type: String, access: Bool, title: String? = nil, subtitle: String? = nil, agentRole: String? = nil, status: String? = nil, snippet: String? = nil) {
            self.type = type
            self.access = access
            self.title = title
            self.subtitle = subtitle
            self.agentRole = agentRole
            self.status = status
            self.snippet = snippet
        }
    }

    /// A picture the server keeps for a preview, named by the digest of its bytes.
    public struct Image: Equatable, Sendable {
        /// `sha256:` and 64 hex digits.
        public var digest: String
        /// Its pixel size, so its box is kept before its bytes arrive.
        public var width: Double
        public var height: Double
        /// Base64 ThumbHash drawn in that box until the picture lands; a
        /// Happy link's picture may have none.
        public var thumbhash: String?
        /// A Happy link's picture: the server's own route for it (an
        /// avatar, a photo, an artifact's cover), read with the account's
        /// auth like any other; its digest may be unknown.
        public var served: String?
        /// An emoji avatar's character (`happy.image.avatar`): drawn as
        /// text, its bytes never read.
        public var emoji: String?

        public init(digest: String, width: Double, height: Double, thumbhash: String?, served: String? = nil, emoji: String? = nil) {
            self.emoji = emoji
            self.digest = digest
            self.width = width
            self.height = height
            self.thumbhash = thumbhash
            self.served = served
        }

        /// Where the server serves its bytes.
        public var path: String { served ?? "/v0/link-previews/images/\(AgentClient.escape(digest))" }
    }

    /// The link as it was asked for.
    public var url: String
    public var kind: Kind
    public var siteName: String?
    public var title: String?
    public var description: String?
    public var image: Image?
    /// A Happy link's (`kind == .happy`).
    public var happy: Happy?

    public init(url: String, kind: Kind, siteName: String? = nil, title: String? = nil, description: String? = nil, image: Image? = nil, happy: Happy? = nil) {
        self.happy = happy
        self.url = url
        self.kind = kind
        self.siteName = siteName
        self.title = title
        self.description = description
        self.image = image
    }

    /// The server's answer as a card shows it; nil for anything it can't:
    /// a kind this build doesn't know, a picture link without its picture,
    /// or a page with nothing to say.
    public static func read(_ url: String, _ value: JSONValue) -> LinkPreview? {
        guard let kind = value["kind"]?.stringValue.flatMap(Kind.init(rawValue:)) else { return nil }
        if kind == .happy {
            guard let happy = value["happy"], let type = happy["type"]?.stringValue, !type.isEmpty else { return nil }
            let read = Happy(type: type, access: happy["access"]?.boolValue ?? false, title: text(happy["title"]), subtitle: text(happy["subtitle"]),
                             agentRole: text(happy["agentRole"]), status: text(happy["status"]), snippet: text(happy["snippet"]))
            // What the reader may not see is a neutral card, nothing of it shown.
            guard read.access else {
                return LinkPreview(url: url, kind: .happy, siteName: read.kindLabel, title: L.native_happyCards_noAccess, description: L.native_happyCards_noAccessDetail, happy: read)
            }
            let detail = [read.subtitle, read.snippet].compactMap { $0 }.joined(separator: " · ")
            return LinkPreview(url: url, kind: .happy, siteName: read.kindLabel, title: read.title ?? L.native_happyCards_untitled,
                               description: detail.isEmpty ? nil : detail, image: happy["image"].flatMap(Self.happyImage), happy: read)
        }
        let image = value["image"].flatMap(Self.image)
        let (site, title, description) = (text(value["siteName"]), text(value["title"]), text(value["description"]))
        if kind == .image ? image == nil : title == nil && description == nil && image == nil { return nil }
        return LinkPreview(url: url, kind: kind, siteName: site, title: title, description: description, image: image)
    }

    private static func image(_ value: JSONValue) -> Image? {
        guard let digest = value["digest"]?.stringValue, isDigest(digest),
              let width = value["width"]?.numberValue, width.isFinite, width > 0,
              let height = value["height"]?.numberValue, height.isFinite, height > 0 else { return nil }
        return Image(digest: digest, width: width, height: height, thumbhash: value["thumbhash"]?.stringValue)
    }

    /// A Happy link's picture: a path on the server's own `/v0/` routes,
    /// never another origin; a size it does not say is drawn square.
    private static func happyImage(_ value: JSONValue) -> Image? {
        if value["avatar"]?["kind"]?.stringValue == "emoji", let emoji = value["avatar"]?["emoji"]?.stringValue, !emoji.isEmpty {
            return Image(digest: "", width: 1, height: 1, thumbhash: nil, emoji: emoji)
        }
        guard let served = value["url"]?.stringValue, served.hasPrefix("/v0/"), !served.contains("//"), !served.contains(".."),
              !served.unicodeScalars.contains(where: { $0.properties.isWhitespace || $0.value < 0x20 || $0 == "\\" }) else { return nil }
        func side(_ key: String) -> Double? { value[key]?.numberValue.flatMap { $0.isFinite && $0 > 0 ? $0 : nil } }
        let digest = value["digest"]?.stringValue.flatMap { isDigest($0) ? $0 : nil } ?? ""
        return Image(digest: digest, width: side("width") ?? 1, height: side("height") ?? 1, thumbhash: text(value["thumbhash"]), served: served)
    }

    private static func isDigest(_ digest: String) -> Bool {
        let prefix = "sha256:"
        guard digest.hasPrefix(prefix) else { return false }
        let hex = digest.utf8.dropFirst(prefix.utf8.count)
        return hex.count == 64 && hex.allSatisfy { (0x30...0x39).contains($0) || (0x61...0x66).contains($0) }
    }

    /// Runs of white space read as one space; nothing left is nothing.
    public static func text(_ value: JSONValue?) -> String? {
        guard let string = value?.stringValue else { return nil }
        let collapsed = string.split(whereSeparator: { $0.isWhitespace || $0.isNewline }).joined(separator: " ")
        return collapsed.isEmpty ? nil : collapsed
    }

    /// The name the card is headed with: the site's own, or its address's
    /// host without `www.`.
    public var site: String {
        if let siteName { return siteName }
        guard let host = URL(string: url)?.host, !host.isEmpty else { return url }
        return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
    }

    // MARK: Which link

    /// The link a person's message shows a preview of (desktop's
    /// `messageLinkPreviewUrl`): its first web link, written as a Markdown
    /// link or out bare, never one in code. A share link or a Happy Cloud
    /// server's web link is Happy's own address, which the conversation
    /// opens itself, and is passed over.
    public static func url(in text: String, happy: Bool = false) -> String? {
        if happy, let found = happyURL(in: text) { return found }
        guard References.holds(text, "http://") || References.holds(text, "https://") || References.holds(text, "www.") else { return nil }
        for chunk in prose(text) {
            let ns = chunk as NSString
            for match in pattern.matches(in: chunk, range: NSRange(location: 0, length: ns.length)) {
                let written: String
                if match.range(at: 1).location != NSNotFound {
                    written = ns.substring(with: match.range(at: 1))
                } else {
                    written = trimmed(ns.substring(with: match.range))
                }
                let url = written.lowercased().hasPrefix("www.") ? "http://" + written : written
                guard isWeb(url), HappyShareLink.parse(url) == nil, CloudWebLink.parse(url) == nil else { continue }
                return url
            }
        }
        return nil
    }

    /// The first Happy link `text` shares, a Markdown link's destination
    /// or a share link or server web link written out bare: what a server
    /// that reads Happy links (`capabilities.happyLinkPreviews`) previews.
    /// A `happy://` link written by an agent counts; a mention doesn't.
    public static func happyURL(in text: String) -> String? {
        guard References.holds(text, "happy") else { return nil }
        var found: [(at: Int, url: String)] = HappyMarkdownLinks.matches(text).compactMap { match in
            guard !match.source.hasPrefix("!"), let link = match.link else { return nil }
            if case .reference(let named) = link.target, named.kind == .user, HappyLink.isHappyURL(match.url) { return nil }
            return (match.start, match.url)
        }
        found += ChatLinks.bare(in: text).map { ($0.range.location, $0.url) }
        return found.min { $0.at < $1.at }?.url
    }

    /// A Markdown link's destination (group 1), or an address written out bare.
    private static let pattern = try! NSRegularExpression(
        pattern: "\\[[^\\]\\n]*\\]\\(<?((?:https?://)[^\\s<>)]+)>?(?:\\s+\"[^\"]*\")?\\)|(?<![\\w@/.])(?:https?://|www\\.)[^\\s<>]+",
        options: [.caseInsensitive]
    )

    /// An address written out bare ends before a sentence's closing
    /// punctuation, and before a closing bracket it didn't open (GFM's
    /// extended autolinks).
    private static func trimmed(_ url: String) -> String {
        var url = Substring(url)
        while let last = url.last {
            if "?!.,:*_~'\";".contains(last) {
                url = url.dropLast()
            } else if last == ")", url.filter({ $0 == ")" }).count > url.filter({ $0 == "(" }).count {
                url = url.dropLast()
            } else {
                break
            }
        }
        return String(url)
    }

    /// Only an absolute web address with a host has something to read.
    public static func isWeb(_ url: String) -> Bool {
        guard let parsed = URL(string: url), let scheme = parsed.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = parsed.host, !host.isEmpty else { return false }
        return true
    }

    /// `text` outside fenced code, each block with its code spans blanked.
    private static func prose(_ text: String) -> [String] {
        let units = Array(text.utf16)
        return HappyReferences.textBlocks(units).map { block in
            var out: [UInt16] = []
            var index = block.start
            while index < block.end {
                switch units[index] {
                case 0x5C:
                    out.append(contentsOf: units[index..<min(index + 2, block.end)])
                    index += 2
                case 0x60:
                    let end = HappyReferences.skipCodeSpan(units, index, block.end, open: false)
                    out.append(0x20)
                    index = max(end, index + 1)
                default:
                    out.append(units[index])
                    index += 1
                }
            }
            return String(decoding: out, as: UTF16.self)
        }
    }
}

/// One connection's link previews: one cache keyed by link, which every
/// conversation on it reads (desktop's `linkPreviewsStoreCreate`). A link
/// already asked about is not asked again; one whose read failed is asked
/// once more, five minutes on, and never after that. The oldest settled
/// links are forgotten past `limit`.
public struct LinkPreviewCache: Sendable {
    public enum State: Equatable, Sendable {
        case loading
        case ready(LinkPreview)
        /// Nothing to show, or the server couldn't say: no card.
        case none
    }

    /// How long a failed link waits before it may be asked about once more.
    public static let retryAfter: TimeInterval = 5 * 60
    /// Links held before the oldest settled ones are forgotten.
    public static let limit = 1_000

    public private(set) var states: [String: State] = [:]
    /// First asked first.
    private var order: [String] = []
    /// When each link that failed did, and whether its one retry is spent.
    private var failures: [String: (at: Date, retried: Bool)] = [:]
    /// The links with a card, as references read them.
    public private(set) var ready: [String: LinkPreview] = [:]

    public init() {}

    /// Whether `url` is to be read now; marked loading if so.
    public mutating func ask(_ url: String, now: Date = Date()) -> Bool {
        guard LinkPreview.isWeb(url) || HappyLink.isHappyURL(url) else { return false }
        if let held = states[url] {
            guard held == .none, let failure = failures[url], !failure.retried,
                  now.timeIntervalSince(failure.at) >= Self.retryAfter else { return false }
        }
        put(url, .loading)
        return true
    }

    /// What reading `url` came to: its preview, nil for nothing to show, or
    /// `failed`. Returns whether the cards changed.
    @discardableResult
    public mutating func settle(_ url: String, _ preview: LinkPreview?, failed: Bool = false, now: Date = Date()) -> Bool {
        guard states[url] == .loading else { return false }
        if failed {
            failures[url] = (now, failures[url] != nil)
        } else {
            failures[url] = nil
        }
        let before = ready.count
        put(url, preview.map(State.ready) ?? .none)
        return preview != nil || ready.count != before
    }

    /// Previews a read of messages carried with them, as the server wrote
    /// them: held at once, so their cards draw with the messages. Returns
    /// whether the cards changed.
    @discardableResult
    public mutating func carried(_ values: [JSONValue]) -> Bool {
        var changed = false
        for value in values {
            guard let url = value["url"]?.stringValue, !url.isEmpty else { continue }
            let preview = LinkPreview.read(url, value)
            if states[url] == preview.map(State.ready) ?? State.none { continue }
            failures[url] = nil
            put(url, preview.map(State.ready) ?? .none)
            changed = true
        }
        return changed
    }

    private mutating func put(_ url: String, _ state: State) {
        if states[url] != nil { order.removeAll { $0 == url } }
        order.append(url)
        states[url] = state
        if case .ready(let preview) = state { ready[url] = preview } else { ready[url] = nil }
        var index = 0
        while states.count > Self.limit, index < order.count {
            let key = order[index]
            if states[key] == .loading {
                index += 1
                continue
            }
            order.remove(at: index)
            states[key] = nil
            ready[key] = nil
            failures[key] = nil
        }
    }
}

/// Where a client's reads of messages hand the link previews they carried
/// (`linkPreviews` beside a page of messages): the connection's store
/// holds them, so a card is there the moment its message is.
public final class CarriedLinkPreviews: @unchecked Sendable {
    private let lock = NSLock()
    private var listener: (@Sendable ([JSONValue]) -> Void)?

    public init() {}

    func listen(_ listener: @escaping @Sendable ([JSONValue]) -> Void) {
        lock.withLock { self.listener = listener }
    }

    func carried(_ values: [JSONValue]?) {
        guard let values, !values.isEmpty else { return }
        let listener = lock.withLock { self.listener }
        listener?(values)
    }
}
