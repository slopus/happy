import Foundation
import HappyWire

/// What a Happy Cloud server read about one web link a person wrote
/// (`GET /v0/link-previews`, desktop's `linkPreviewsStore.ts`): a page with
/// its title, a picture the link points straight at, or a recording's page
/// with its poster.
public struct LinkPreview: Equatable, Sendable {
    public enum Kind: String, Equatable, Sendable {
        case page, image, video
    }

    /// A picture the server keeps for a preview, named by the digest of its bytes.
    public struct Image: Equatable, Sendable {
        /// `sha256:` and 64 hex digits.
        public var digest: String
        /// Its pixel size, so its box is kept before its bytes arrive.
        public var width: Double
        public var height: Double
        /// Base64 ThumbHash drawn in that box until the picture lands.
        public var thumbhash: String

        public init(digest: String, width: Double, height: Double, thumbhash: String) {
            self.digest = digest
            self.width = width
            self.height = height
            self.thumbhash = thumbhash
        }

        /// Where the server serves its bytes.
        public var path: String { "/v0/link-previews/images/\(AgentClient.escape(digest))" }
    }

    /// The link as it was asked for.
    public var url: String
    public var kind: Kind
    public var siteName: String?
    public var title: String?
    public var description: String?
    public var image: Image?

    public init(url: String, kind: Kind, siteName: String? = nil, title: String? = nil, description: String? = nil, image: Image? = nil) {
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
        let image = value["image"].flatMap(Self.image)
        let (site, title, description) = (text(value["siteName"]), text(value["title"]), text(value["description"]))
        if kind == .image ? image == nil : title == nil && description == nil && image == nil { return nil }
        return LinkPreview(url: url, kind: kind, siteName: site, title: title, description: description, image: image)
    }

    private static func image(_ value: JSONValue) -> Image? {
        guard let digest = value["digest"]?.stringValue, isDigest(digest),
              let width = value["width"]?.numberValue, width.isFinite, width > 0,
              let height = value["height"]?.numberValue, height.isFinite, height > 0,
              let thumbhash = value["thumbhash"]?.stringValue else { return nil }
        return Image(digest: digest, width: width, height: height, thumbhash: thumbhash)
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
    public static func url(in text: String) -> String? {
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
        guard LinkPreview.isWeb(url) else { return false }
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
