import Foundation
import HappyWire

/// One picture a `gen_ui` card showed (the presentation's `images`): the
/// render document names it `media/<n>`, and its bytes are the call's media
/// item `index` (`GET /v0/agents/:agent/tool-calls/:call/media/:n`).
public struct GenUIPicture: Equatable, Hashable, Sendable {
    public var file: String
    public var index: Int
    public var mimeType: String
    public var size: Double?
    public var width: Double?
    public var height: Double?
    public var thumbhash: String?
    /// It holds more than one frame.
    public var animated = false
    /// A card an agent posted to a channel: the channel's file it is, by
    /// digest, in place of a call's media item.
    public var digest: String?

    public init(file: String, index: Int, mimeType: String, size: Double? = nil, width: Double? = nil, height: Double? = nil, thumbhash: String? = nil) {
        self.file = file; self.index = index; self.mimeType = mimeType; self.size = size; self.width = width; self.height = height; self.thumbhash = thumbhash
    }

    /// `n` of `media/<n>`; nil for any other name.
    static func index(_ file: String) -> Int? {
        file.wholeMatch(of: /media\/(0|[1-9][0-9]{0,3})/).flatMap { Int($0.1) }
    }

    /// The presentation's `images`, each by its file; an entry that doesn't
    /// name `media/<n>` is left out.
    public static func list(_ json: JSONValue?) -> [String: GenUIPicture] {
        var pictures: [String: GenUIPicture] = [:]
        for item in json?.arrayValue ?? [] {
            guard let file = item["file"]?.stringValue, let index = index(file) else { continue }
            pictures[file] = GenUIPicture(file: file, index: index, mimeType: item["mimeType"]?.stringValue ?? "",
                                          size: item["size"]?.numberValue, width: item["width"]?.numberValue,
                                          height: item["height"]?.numberValue, thumbhash: item["thumbhash"]?.stringValue)
            pictures[file]?.animated = item["animated"]?.boolValue == true
        }
        return pictures
    }
}

/// A `gen_ui` card the server recorded with its tool call
/// (`request_secret`'s): its `cluster_secret` saves through the call where
/// health reports `capabilities.inlineSecretActions`.
public struct GenUIRecordedCard: Equatable, Hashable, Sendable {
    /// The call asked only to move a stored secret to another owner (`changeOwner`).
    public var ownerOnly: Bool

    public init(ownerOnly: Bool = false) { self.ownerOnly = ownerOnly }
}

/// Direct message presentations have no artifact authority; their only
/// files are the pictures the call showed.
public enum GenUIMessage {
    /// The tool whose card the server records with its call, so its secret
    /// form saves through the call (API.md "Inline cards").
    public static let requestSecret = "request_secret"

    /// `json`'s render document. A picture must be one the call showed
    /// (`pictures`, `media/<n>`); a document naming any other file keeps
    /// only its fallback, so no unresolved path reaches the renderer.
    /// `pages`: the web pages a widget holds; no other card may show one.
    public static func document(_ json: JSONValue?, pictures: Set<String> = [], pages: Set<String> = []) -> GenUIRenderDocument {
        guard let json, json.objectValue != nil else {
            return GenUIRenderDocument(fallback: "Gen UI", root: nil, elements: [:])
        }
        // Unlike old artifact documents, this new contract requires a version.
        guard json["genuiRender"]?.numberValue == 1,
              (json["elements"]?.objectValue?.count ?? 0) <= GenUIRenderDocument.maxElements,
              (json["elements"]?.objectValue ?? [:]).values.allSatisfy({ shows($0, pictures) }),
              let bytes = try? JSONEncoder().encode(json), bytes.count <= 4 * 1024 * 1024,
              var parsed = GenUIRenderDocument.parse(json),
              parsed.viewers.values.joined().allSatisfy({ pictures.contains($0.file) }) else {
            return GenUIRenderDocument(fallback: fallback(json["fallback"]?.stringValue), root: nil, elements: [:])
        }
        parsed.fallback = fallback(parsed.fallback)
        parsed.pages = pages
        return parsed
    }

    /// Whether every picture `element` draws is one the call showed: an
    /// `image`'s file, and each picture a form's options carry.
    private static func shows(_ element: JSONValue, _ pictures: Set<String>) -> Bool {
        switch element["type"]?.stringValue {
        case "image": return element["props"]?["file"]?.stringValue.map(pictures.contains) == true
        case "input":
            return (element["props"]?["options"]?.arrayValue ?? []).allSatisfy { option in
                option["image"].map { $0["file"]?.stringValue.map(pictures.contains) == true } ?? true
            }
        default: return true
        }
    }

    private static func fallback(_ text: String?) -> String {
        guard let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return "Gen UI" }
        return text
    }

    /// `plugin` only opens the plugin's page, and only where the server
    /// serves plugins (`GenUIHost.enables`); it reports a setup only from a
    /// recorded inline card. `billing` only opens Billing (or Settings,
    /// where it isn't offered). A recorded card's `cluster_secret` is its
    /// host's to enable (`GenUIHost`), never this rule's.
    public static func enables(_ action: GenUIAction) -> Bool {
        switch action {
        case .message, .copy, .plugin, .billing, .openLink: true
        case .open(let address): opens(address)
        case .tool, .secret, .clusterSecret, .handbookApply, .submit, .unsupported: false
        }
    }

    /// Whether a card may open `address` (GEN_UI.md "Actions and links"):
    /// a credential-free https URL, or a Happy link.
    public static func opens(_ address: String) -> Bool {
        safeURL(address) || happyLink(address) != nil
    }

    /// The Happy link a card may open, by happyLinks' grammar: an artifact
    /// (with `?version`), agent, workspace, project, surface, user, a
    /// workspace's service, an agent's or workspace's file, or a settings
    /// page. Never an instance link, `happy-file:` or anything malformed.
    public static func happyLink(_ address: String) -> HappyLink? {
        guard address.hasPrefix("happy://"), let link = HappyLink(address), link.instanceId == nil else { return nil }
        return link
    }

    public static func safeURL(_ address: String) -> Bool {
        guard address.lowercased().hasPrefix("https://"), !address.contains("\\"),
              !address.unicodeScalars.contains(where: { CharacterSet.whitespacesAndNewlines.contains($0) || CharacterSet.controlCharacters.contains($0) }),
              let url = URLComponents(string: address), url.scheme?.lowercased() == "https",
              let host = url.host, !host.isEmpty, url.user == nil, url.password == nil else { return false }
        return true
    }
}
