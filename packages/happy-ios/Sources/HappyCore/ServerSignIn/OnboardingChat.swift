import Foundation
import HappyWire

// Happy Cloud's onboarding chat (happy-cluster docs/onboarding-chat.md): an
// account with no server gets a temporary one (`new-` and 26 random
// letters) whose chat, with an agent on Happy's team, ends in the server's
// real name. The phone sees only the transcript and what input the agent
// waits for. The connect flow (`CloudFlow`) knows only that the chat is
// open and that it completed; everything here is the chat's own.

/// One message of the transcript. It never changes once sent.
public struct OnboardingChatItem: Codable, Equatable, Sendable, Identifiable {
    public enum Role: String, Codable, Equatable, Sendable { case agent, user }

    public var id: String
    public var role: Role
    /// Markdown for the agent's (paragraphs, bold, italic, links, lists);
    /// the person's own words, or an option's label, for theirs.
    public var text: String
    /// The option a person's item picked.
    public var optionId: String?
    /// The options a person's item ticked, where the input took several
    /// (`multiple`); its text is their labels.
    public var optionIds: [String]?
    /// What an agent's item shows under its words: pictures and recordings
    /// inline, links and files as rows that open in the app.
    public var attachments: [OnboardingChatAttachment] = []
    /// The agent item a person's item answered; nil from a server that
    /// doesn't say yet.
    public var replyTo: String?
    /// A person's item the chat wrote for them when a setup step finished
    /// or was skipped: its text is what the step came to.
    public var step: OnboardingStepResult?
    /// An agent's item that offered a setup step: the gate whose card
    /// stays with this message for good, and the plugin a `plugins` card
    /// connects.
    public var offersStep: String?
    public var offersFocus: String?
    /// That card's own words as the agent wrote them (`offers_copy`): each
    /// one left out is the app's own.
    public var offersCopy: StepCopy?
    /// A person's item an app sent for them (a step's answer): never a
    /// bubble; its card says it.
    public var hidden = false
    public var createdAt: String

    public init(id: String, role: Role, text: String, optionId: String? = nil, optionIds: [String]? = nil, replyTo: String? = nil, step: OnboardingStepResult? = nil,
                offersStep: String? = nil, offersFocus: String? = nil, offersCopy: StepCopy? = nil, attachments: [OnboardingChatAttachment] = [], createdAt: String = "") {
        self.id = id; self.role = role; self.text = text; self.optionId = optionId; self.optionIds = optionIds; self.replyTo = replyTo; self.createdAt = createdAt
        self.step = step; self.offersStep = offersStep; self.offersFocus = offersFocus; self.offersCopy = offersCopy; self.attachments = attachments
    }

    private enum CodingKeys: String, CodingKey {
        case id, role, text, optionId = "option_id", optionIds = "option_ids", replyTo = "reply_to", createdAt = "created_at", step,
             offersStep = "offers_step", offersFocus = "offers_focus", offersCopy = "offers_copy", attachments, hidden
    }

    /// A step this build can't read (an outcome it doesn't know) is left
    /// out, and the item reads as any other.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decode(String.self, forKey: .id)
        role = try c.decode(Role.self, forKey: .role)
        text = try c.decode(String.self, forKey: .text)
        optionId = try c.decodeIfPresent(String.self, forKey: .optionId)
        optionIds = (try? c.decodeIfPresent([String].self, forKey: .optionIds)) ?? nil
        replyTo = try c.decodeIfPresent(String.self, forKey: .replyTo)
        step = try? c.decodeIfPresent(OnboardingStepResult.self, forKey: .step)
        offersStep = (try? c.decodeIfPresent(String.self, forKey: .offersStep)).flatMap { $0.isEmpty ? nil : $0 }
        offersFocus = offersStep == nil ? nil : try? c.decodeIfPresent(String.self, forKey: .offersFocus)
        offersCopy = offersStep == nil ? nil : ((try? c.decodeIfPresent(StepCopy.self, forKey: .offersCopy)) ?? nil).flatMap { $0.isEmpty ? nil : $0 }
        hidden = ((try? c.decodeIfPresent(Bool.self, forKey: .hidden)) ?? nil) ?? false
        // Each one read on its own: one this build can't show is left out.
        let listed = ((try? c.decodeIfPresent([Lossy<OnboardingChatAttachment>].self, forKey: .attachments)) ?? nil) ?? []
        attachments = listed.compactMap(\.value)
        createdAt = try c.decode(String.self, forKey: .createdAt)
    }
}

/// A step card's words as the agent wrote them (`StepCopy`), every one
/// optional: the app's own string stands for each left out. `screenTitle`
/// and `screenBody` are the handoff screen's (the computer step on a
/// phone), `waitingTitle` and `waitingBody` the same screen's once the
/// computer is approved. Each body is plain text; its `Markdown` twin,
/// where the server sends one, is what is drawn. Never an amount: prices
/// and promotions stay the server's.
public struct StepCopy: Codable, Equatable, Sendable {
    public var title: String?
    public var body: String?
    public var primaryLabel: String?
    public var skipLabel: String?
    public var skippedText: String?
    public var doneText: String?
    public var screenTitle: String?
    public var screenBody: String?
    public var waitingTitle: String?
    public var waitingBody: String?
    public var bodyMarkdown: String?
    public var screenBodyMarkdown: String?
    public var waitingBodyMarkdown: String?

    public init(title: String? = nil, body: String? = nil, primaryLabel: String? = nil, skipLabel: String? = nil,
                skippedText: String? = nil, doneText: String? = nil, screenTitle: String? = nil, screenBody: String? = nil,
                waitingTitle: String? = nil, waitingBody: String? = nil,
                bodyMarkdown: String? = nil, screenBodyMarkdown: String? = nil, waitingBodyMarkdown: String? = nil) {
        self.title = title; self.body = body; self.primaryLabel = primaryLabel; self.skipLabel = skipLabel
        self.skippedText = skippedText; self.doneText = doneText; self.screenTitle = screenTitle; self.screenBody = screenBody
        self.waitingTitle = waitingTitle; self.waitingBody = waitingBody
        self.bodyMarkdown = bodyMarkdown; self.screenBodyMarkdown = screenBodyMarkdown; self.waitingBodyMarkdown = waitingBodyMarkdown
    }

    private enum CodingKeys: String, CodingKey {
        case title, body, primaryLabel = "primary_label", skipLabel = "skip_label", skippedText = "skipped_text",
             doneText = "done_text", screenTitle = "screen_title", screenBody = "screen_body",
             waitingTitle = "waiting_title", waitingBody = "waiting_body",
             bodyMarkdown = "body_markdown", screenBodyMarkdown = "screen_body_markdown", waitingBodyMarkdown = "waiting_body_markdown"
    }

    /// Each word read on its own; one blank or of another type is left out.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        func word(_ key: CodingKeys) -> String? {
            ((try? c.decodeIfPresent(String.self, forKey: key)) ?? nil).flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
        }
        title = word(.title); body = word(.body); primaryLabel = word(.primaryLabel); skipLabel = word(.skipLabel)
        skippedText = word(.skippedText); doneText = word(.doneText); screenTitle = word(.screenTitle); screenBody = word(.screenBody)
        waitingTitle = word(.waitingTitle); waitingBody = word(.waitingBody)
        bodyMarkdown = word(.bodyMarkdown); screenBodyMarkdown = word(.screenBodyMarkdown); waitingBodyMarkdown = word(.waitingBodyMarkdown)
    }

    public var isEmpty: Bool { self == StepCopy() }
}

/// A picture, wherever the chat shows one: under an agent's words, on an
/// option's tile, as the Chief of Staff's face. One kind of picture for all
/// of them (Steve, 2026-12-20: "no dedicated generated image since it is
/// just image"): its bytes are at an https address, or in the chat's own
/// media by their SHA-256, read with the chat's sign-in
/// (`OnboardingChatAPI.onboardingChatMedia`).
public struct OnboardingChatImage: Codable, Hashable, Sendable {
    public enum Source: Hashable, Sendable {
        case url(URL)
        /// The SHA-256 of the bytes, in lowercase hex.
        case media(String)
    }

    public var source: Source
    public var mime: String?
    /// Its pixels, where the server says them.
    public var width: Double?
    public var height: Double?

    public init(_ source: Source, mime: String? = nil, width: Double? = nil, height: Double? = nil) {
        self.source = source; self.mime = mime; self.width = width; self.height = height
    }

    private enum CodingKeys: String, CodingKey { case url, media, mime, width, height }

    /// `{media, mime, width?, height?}` or `{url}`; an address that isn't
    /// https, or longer than 2048 bytes, isn't one.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        if let digest = try c.decodeIfPresent(String.self, forKey: .media), Self.isDigest(digest) {
            source = .media(digest.lowercased())
        } else if let url = Self.web(try c.decodeIfPresent(String.self, forKey: .url)) {
            source = .url(url)
        } else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "an image is a url or media"))
        }
        mime = try? c.decodeIfPresent(String.self, forKey: .mime)
        width = (try? c.decodeIfPresent(Double.self, forKey: .width)).flatMap { $0 }.flatMap { $0 > 0 ? $0 : nil }
        height = (try? c.decodeIfPresent(Double.self, forKey: .height)).flatMap { $0 }.flatMap { $0 > 0 ? $0 : nil }
    }

    public func encode(to encoder: any Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        switch source {
        case .url(let url): try c.encode(url.absoluteString, forKey: .url)
        case .media(let digest): try c.encode(digest, forKey: .media)
        }
        try c.encodeIfPresent(mime, forKey: .mime)
        try c.encodeIfPresent(width, forKey: .width)
        try c.encodeIfPresent(height, forKey: .height)
    }

    static func isDigest(_ text: String) -> Bool {
        text.utf8.count == 64 && text.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) || (65...70).contains($0) }
    }

    /// An https address of at most 2048 bytes, as the chat allows any.
    static func web(_ text: String?) -> URL? {
        guard let text, text.utf8.count <= 2048, let url = URL(string: text), url.scheme?.lowercased() == "https", url.host?.isEmpty == false else { return nil }
        return url
    }
}

/// A YouTube video, recognised from a video's address by the app itself
/// (onboarding-chat-v2-spec.md §6; the server never names YouTube). Only
/// YouTube's own embedded player plays it (`embed`); its address never goes
/// to a player of ours.
public struct OnboardingYouTube: Hashable, Sendable {
    /// Its 11 characters of `[A-Za-z0-9_-]`.
    public let id: String
    /// Where it starts, in whole seconds.
    public let start: Int?

    public init?(id: String, start: Int? = nil) {
        guard Self.isID(id) else { return nil }
        self.id = id
        self.start = start.flatMap { $0 > 0 ? $0 : nil }
    }

    /// What an address is to YouTube.
    public enum Link: Equatable, Sendable {
        /// One of its videos.
        case video(OnboardingYouTube)
        /// One of its pages with no video (a channel, a playlist alone): shown as a link.
        case page
    }

    /// The one parser, with the same rules as the other apps': https on
    /// `youtube.com` (bare, `www.`, `m.`, `music.`), `youtu.be` (bare,
    /// `www.`) or `youtube-nocookie.com` (bare, `www.`), its host in any
    /// case and port 443 at most (what comes before an `@` is no host);
    /// the video at `/watch?v=ID`, `/shorts/ID`, `/embed/ID`, `/live/ID` or
    /// `youtu.be/ID`, a `/` after it allowed; its start from `t=` or
    /// `start=` in the query or the fragment. nil: not YouTube's.
    public static func link(_ url: URL) -> Link? {
        guard let parts = URLComponents(url: url, resolvingAgainstBaseURL: false), parts.scheme?.lowercased() == "https",
              let host = parts.host?.lowercased(), parts.port == nil || parts.port == 443 else { return nil }
        let short: Bool
        switch host {
        case "youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com": short = false
        case "youtu.be", "www.youtu.be": short = true
        default: return nil
        }
        var path = parts.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: false).dropFirst().map(String.init)
        if path.count > 1, path.last == "" { path.removeLast() }
        let query = parts.queryItems ?? []
        let fragment = parts.fragment.map { fragment -> [URLQueryItem] in
            var items = URLComponents()
            items.percentEncodedQuery = fragment
            return items.queryItems ?? []
        } ?? []
        let id: String? = if short {
            path.count == 1 ? path[0] : nil
        } else if path == ["watch"] {
            query.first { $0.name == "v" }?.value
        } else if path.count == 2, ["shorts", "embed", "live"].contains(path[0]) {
            path[1]
        } else {
            nil
        }
        let start = (query + fragment).lazy.filter { $0.name == "t" || $0.name == "start" }.compactMap { $0.value.flatMap(seconds) }.first
        guard let id, let video = OnboardingYouTube(id: id, start: start) else { return .page }
        return .video(video)
    }

    /// A start in whole seconds: `90`, `90s`, `1m30s`, `1h2m3s`. nil when
    /// it doesn't read, or is the beginning.
    static func seconds(_ text: String) -> Int? {
        if text.utf8.allSatisfy({ (48...57).contains($0) }) { return Int(text).flatMap { $0 > 0 ? $0 : nil } }
        let units: [(Character, Int)] = [("h", 3600), ("m", 60), ("s", 1)]
        var total = 0, number = "", last = -1
        for character in text {
            if ("0"..."9").contains(character) {
                number.append(character)
                continue
            }
            // Each unit once, hours before minutes before seconds, after a number of sensible length.
            guard let place = units.firstIndex(where: { $0.0 == character }), place > last, number.count <= 6, let value = Int(number) else { return nil }
            total += value * units[place].1
            last = place
            number = ""
        }
        guard number.isEmpty, last >= 0 else { return nil }
        return total > 0 ? total : nil
    }

    /// YouTube's embedded player, without related videos from other
    /// channels, its play going to the system's full-screen player.
    public var embed: URL {
        URL(string: "https://www.youtube-nocookie.com/embed/\(id)?rel=0&playsinline=0" + (start.map { "&start=\($0)" } ?? ""))!
    }

    /// What stands in the player's place until it has loaded (4:3, the
    /// video letterboxed in it: cropped to 16:9 it is the video's frame).
    public var thumbnail: URL { URL(string: "https://i.ytimg.com/vi/\(id)/hqdefault.jpg")! }

    static func isID(_ text: String) -> Bool {
        text.utf8.count == 11 && text.utf8.allSatisfy { (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95 }
    }
}

/// What an agent's message shows under its words.
public enum OnboardingChatAttachment: Codable, Equatable, Sendable {
    /// Inline, as the app's other chats show a picture; tapped, full screen.
    case image(OnboardingChatImage)
    /// Inline, its first frame under a play button; tapped, it plays.
    case video(URL, title: String?)
    /// A video on YouTube (a `video` whose address is one,
    /// `OnboardingYouTube.link`): YouTube's own player, inline, with its
    /// branding; `url` is only ever opened as a link is, never played.
    case youtube(OnboardingYouTube, url: URL, title: String?)
    /// A row that opens the page in the app, never outside it.
    case link(URL, title: String?)
    /// A row that opens the file in the app's preview.
    case file(URL, title: String?)

    private enum CodingKeys: String, CodingKey { case kind, url, title }

    /// A kind this build doesn't know, or one without an https address
    /// where it needs one, isn't read (and is left out of the message).
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let kind = try c.decode(String.self, forKey: .kind)
        if kind == "image" {
            self = .image(try OnboardingChatImage(from: decoder))
            return
        }
        guard let url = OnboardingChatImage.web(try c.decodeIfPresent(String.self, forKey: .url)) else {
            throw DecodingError.dataCorruptedError(forKey: .url, in: c, debugDescription: "an https url")
        }
        let title = (try? c.decodeIfPresent(String.self, forKey: .title)).flatMap { $0 }.flatMap { $0.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : $0 }
        switch kind {
        case "video": self = .recording(url, title: title)
        case "link": self = .link(url, title: title)
        case "file": self = .file(url, title: title)
        default: throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "unknown kind \(kind)")
        }
    }

    /// A `video` as its address says it is: YouTube's player for one of
    /// YouTube's videos, a link for a YouTube page without one (never
    /// played from its address), else a recording.
    public static func recording(_ url: URL, title: String?) -> OnboardingChatAttachment {
        switch OnboardingYouTube.link(url) {
        case .video(let video)?: .youtube(video, url: url, title: title)
        case .page?: .link(url, title: title)
        case nil: .video(url, title: title)
        }
    }

    public func encode(to encoder: any Encoder) throws {
        switch self {
        case .image(let image):
            try image.encode(to: encoder)
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode("image", forKey: .kind)
        case .video(let url, let title), .link(let url, let title), .file(let url, let title):
            var c = encoder.container(keyedBy: CodingKeys.self)
            let kind = if case .video = self { "video" } else if case .link = self { "link" } else { "file" }
            try c.encode(kind, forKey: .kind)
            try c.encode(url.absoluteString, forKey: .url)
            try c.encodeIfPresent(title, forKey: .title)
        case .youtube(_, let url, let title):
            var c = encoder.container(keyedBy: CodingKeys.self)
            try c.encode("video", forKey: .kind)
            try c.encode(url.absoluteString, forKey: .url)
            try c.encodeIfPresent(title, forKey: .title)
        }
    }

    /// A picture or a recording: shown inline.
    public var isVisual: Bool {
        switch self {
        case .image, .video, .youtube: true
        case .link, .file: false
        }
    }
}

/// What became of a setup step, as the chat's own item says it.
public struct OnboardingStepResult: Codable, Equatable, Sendable {
    public enum Outcome: String, Codable, Equatable, Sendable { case done, skipped }
    /// The gate's ID (`computer`, `inference`, `plugins`, `teammates`, …).
    public var id: String
    public var outcome: Outcome
    public init(id: String, outcome: Outcome) { self.id = id; self.outcome = outcome }
}

/// What the agent is doing.
public enum OnboardingChatStatus: String, Decodable, Equatable, Sendable {
    /// Writing: the typing indicator, no input.
    case working
    /// Waiting on the person: the input says how they answer.
    case waiting
    /// Done: Complete, under the last agent item.
    case completable
    /// Completed already (from another device, or a Complete whose answer
    /// was lost): Complete again answers the same server.
    case completed

    /// A status this build doesn't know reads as working: it shows the
    /// indicator and offers nothing to send.
    public init(from decoder: any Decoder) throws {
        self = Self(rawValue: try decoder.singleValueContainer().decode(String.self)) ?? .working
    }
}

/// How the person answers, exactly as the server says.
public enum OnboardingChatInput: Decodable, Equatable, Sendable {
    public struct Option: Codable, Equatable, Sendable, Identifiable {
        public var id: String
        public var label: String
        /// Shown as a tile with its label under it (the Chief of Staff's
        /// face to pick, say); nil: a pill.
        public var image: OnboardingChatImage?
        public init(id: String, label: String, image: OnboardingChatImage? = nil) { self.id = id; self.label = label; self.image = image }

        private enum CodingKeys: String, CodingKey { case id, label, image }

        /// A picture this build can't read leaves the option a pill.
        public init(from decoder: any Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            label = try c.decode(String.self, forKey: .label)
            image = (try? c.decodeIfPresent(OnboardingChatImage.self, forKey: .image)) ?? nil
        }
    }

    /// No input at all: hidden, not disabled.
    case none
    case text(placeholder: String?)
    /// Options to tap. Where the server also takes words for them
    /// (`text_open`, the input's `text`), `placeholder` is the text bar's.
    /// `multiple`: one or more are ticked, then Continue sends them.
    case options([Option], placeholder: String? = nil, multiple: Bool = false)
    /// One setup step's card, under the agent's words; `focus` narrows a
    /// `plugins` card to one plugin.
    case step(id: String, focus: String?)
    /// The app's look, tried live and then picked: answered like an option,
    /// by the look's ID.
    case theme([Look])

    /// One look the theme picker offers, by the server's ID for it. The
    /// app shows and keeps it as its own appearance setting (`choice`);
    /// a look the app has no setting for is not offered.
    public struct Look: Equatable, Sendable, Identifiable {
        public var id: String
        public var label: String
        public init(id: String, label: String) { self.id = id; self.label = label }

        /// The app's setting for a look: the IDs the account's synced
        /// theme setting (`ui.theme`) takes.
        public static func choice(_ id: String) -> ThemeChoice? {
            switch id {
            case "system": .system
            case "light": .light
            case "dark": .dark
            default: nil
            }
        }
        public var choice: ThemeChoice { Self.choice(id) ?? .system }
        /// The look as the option it is answered with: its id, and the words
        /// the server writes for the pick, so the bubble on its way is the
        /// one that stays.
        public var option: Option { Option(id: id, label: "Picked the \(label) theme") }

        /// What a server that lists none offers.
        public static let standard = [Look(id: "system", label: "System"), Look(id: "light", label: "Light"), Look(id: "dark", label: "Dark")]
    }

    private enum CodingKeys: String, CodingKey { case kind, placeholder, options, step, focus, themes, text, multiple }
    private struct Words: Decodable { var placeholder: String? }

    public init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        switch try container.decode(String.self, forKey: .kind) {
        case "text": self = .text(placeholder: try container.decodeIfPresent(String.self, forKey: .placeholder))
        case "options":
            let words = (try? container.decodeIfPresent(Words.self, forKey: .text)) ?? nil
            let multiple = ((try? container.decodeIfPresent(Bool.self, forKey: .multiple)) ?? nil) ?? false
            self = .options(try container.decode([Option].self, forKey: .options), placeholder: words?.placeholder, multiple: multiple)
        case "step":
            guard let id = try? container.decodeIfPresent(String.self, forKey: .step), !id.isEmpty else {
                // A step this build can't read: the person can still answer in words.
                self = .text(placeholder: nil); return
            }
            self = .step(id: id, focus: try? container.decodeIfPresent(String.self, forKey: .focus))
        case "theme":
            // Each one read on its own: a look this build can't show is left out.
            let listed = ((try? container.decodeIfPresent([JSONValue].self, forKey: .themes)) ?? nil) ?? []
            let looks = listed.compactMap { value -> Look? in
                guard let id = value["id"]?.stringValue, Look.choice(id) != nil, let label = value["label"]?.stringValue, !label.isEmpty else { return nil }
                return Look(id: id, label: label)
            }
            self = .theme(looks.isEmpty ? Look.standard : looks)
        case "none": self = .none
        // A kind this build doesn't know: the person can still answer in words.
        default: self = .text(placeholder: nil)
        }
    }
}

/// What became of an answer (`POST …/messages`).
public struct OnboardingChatAnswer: Decodable, Equatable, Sendable {
    public enum Outcome: String, Decodable, Equatable, Sendable {
        /// Taken: `item` is the person's message as the transcript has it.
        case accepted
        /// The agent moved past the message it answered: dropped.
        case superseded
    }

    public var replyTo: String
    public var outcome: Outcome
    public var item: OnboardingChatItem?

    public init(replyTo: String, outcome: Outcome, item: OnboardingChatItem? = nil) {
        self.replyTo = replyTo; self.outcome = outcome; self.item = item
    }

    private enum CodingKeys: String, CodingKey { case replyTo = "reply_to", outcome, item }

    /// `reply_to` is null for words taken before the agent's first.
    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        replyTo = (try? c.decodeIfPresent(String.self, forKey: .replyTo)) ?? ""
        outcome = try c.decode(Outcome.self, forKey: .outcome)
        item = try c.decodeIfPresent(OnboardingChatItem.self, forKey: .item)
    }
}

/// Whose face the agent has: the account service assigns it once. Only an
/// explicit `happy` is the app's own mark; anything else is the founder's.
public enum InterviewAvatar: String, CaseIterable, Decodable, Sendable {
    case founder, happy

    public init(from decoder: Decoder) throws {
        self = (try? decoder.singleValueContainer().decode(String.self)) == "happy" ? .happy : .founder
    }
}

/// One read of the chat (`GET …/onboarding-chat`), and the answer to a
/// message sent, which also says what became of it (`answer`).
public struct OnboardingChatRead: Decodable, Equatable, Sendable {
    public var status: OnboardingChatStatus
    public var continueOnDesktop = false
    /// Those after the cursor read after; all of them without one.
    public var items: [OnboardingChatItem]
    /// Matters only while `waiting`; otherwise `none`.
    public var input: OnboardingChatInput
    /// The question's fixed subject (`input.topic`), as the server names
    /// it, for analytics alone; nil from a server that says none.
    public var topic: String?
    /// The agent item the input answers: an answer's `reply_to`.
    public var awaiting: String?
    public var server: CloudServer
    public var cursor: String
    public var answer: OnboardingChatAnswer?
    /// The agent's input takes words too, beside what it offers
    /// (`text_open`); nil from a server that doesn't say.
    public var textOpen: Bool?
    /// The agent is at work (`typing`): while `working`, and while
    /// `waiting` with its turn open on what the person never sees (a step
    /// that changed: consent given, a device present), its card still
    /// live. nil from a server that doesn't say.
    public var typing: Bool?
    /// nil from a server that doesn't say: no face is shown.
    public var avatar: InterviewAvatar?

    private enum CodingKeys: String, CodingKey { case continueOnDesktop = "continue_on_desktop", status, items, input, awaiting, server, cursor, answer, textOpen = "text_open", typing, avatar }

    public init(status: OnboardingChatStatus, items: [OnboardingChatItem], input: OnboardingChatInput, awaiting: String?, server: CloudServer,
                cursor: String, answer: OnboardingChatAnswer? = nil, textOpen: Bool? = nil, typing: Bool? = nil, avatar: InterviewAvatar? = nil,
                topic: String? = nil) {
        self.topic = topic
        self.status = status; self.items = items; self.input = input; self.awaiting = awaiting; self.server = server; self.cursor = cursor
        self.answer = answer
        self.textOpen = textOpen
        self.typing = typing
        self.avatar = avatar
    }

    private struct Subject: Decodable { var topic: String? }

    public init(from decoder: any Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        status = try c.decode(OnboardingChatStatus.self, forKey: .status)
        continueOnDesktop = try c.decodeIfPresent(Bool.self, forKey: .continueOnDesktop) ?? false
        items = try c.decode([OnboardingChatItem].self, forKey: .items)
        input = try c.decode(OnboardingChatInput.self, forKey: .input)
        // Beside the input's kind; one that doesn't read is as if it weren't there.
        topic = (try? c.decode(Subject.self, forKey: .input))?.topic
        awaiting = try c.decodeIfPresent(String.self, forKey: .awaiting)
        server = try c.decode(CloudServer.self, forKey: .server)
        cursor = try c.decode(String.self, forKey: .cursor)
        answer = try c.decodeIfPresent(OnboardingChatAnswer.self, forKey: .answer)
        textOpen = try c.decodeIfPresent(Bool.self, forKey: .textOpen)
        typing = try c.decodeIfPresent(Bool.self, forKey: .typing)
        avatar = try c.decodeIfPresent(InterviewAvatar.self, forKey: .avatar)
    }
}

/// What the person sends: their words, an option picked, or the options
/// ticked where the input takes several (in the options' order).
public enum OnboardingChatReply: Codable, Equatable, Sendable {
    case text(String)
    case option(OnboardingChatInput.Option)
    case options([OnboardingChatInput.Option])

    /// The person finished a gate. Only the chat's hidden answer advances its card.
    case installed(String)

    public var hidden: Bool {
        if case .installed = self { return true }
        return self == .skipStep
    }

    /// Whether the person's `item` says this answer, rather than another
    /// device's to the same message. `exactly`: typed words must be the same.
    func isSaid(by item: OnboardingChatItem, exactly: Bool) -> Bool {
        switch self {
        case .text(let words):
            item.optionId == nil && item.optionIds == nil && item.step == nil
                && (!exactly || item.text.trimmingCharacters(in: .whitespacesAndNewlines) == words)
        case .installed(let step): item.step.map { $0.id == step && $0.outcome == .done } ?? false
        case .option(let option):
            if self == .skipStep, let step = item.step { step.outcome == .skipped } else { item.optionId.map { $0 == option.id } ?? (item.text == option.label) }
        case .options(let options): item.optionIds.map { Set($0) == Set(options.map(\.id)) } ?? (item.text == text)
        }
    }

    /// A setup step's card skipped (`option_id: "skip"` answering the card's
    /// item): the chat records the gate's skip where it may, and answers the
    /// card as skipped. The card says so; it is never a bubble of its own.
    public static let skipStep = OnboardingChatReply.option(.init(id: "skip", label: "Skip"))

    /// As the server writes the person's item: a pick's label, the ticks' joined.
    public var text: String {
        switch self {
        case .text(let text): text
        case .option(let option): option.label
        case .installed: ""
        case .options(let options): options.map(\.label).joined(separator: ", ")
        }
    }
}

/// Why the chat's API said no, beyond `CloudAccountError`'s. Each is final:
/// sending the same again gets the same answer.
public enum OnboardingChatError: Error, Equatable, Sendable {
    /// `409 unavailable`: the chat is off; make a server by name instead.
    case unavailable
    /// `409 limit`: the waitlist's one server per account.
    case limit
    /// `404 unknown_message`: the message answered isn't the chat's.
    case unknownMessage
    /// `422 invalid_answer`: not an answer the input takes.
    case invalidAnswer(String?)
    /// `413`: longer than a message may be (4 KB).
    case tooLong
    /// `429`: past the limits (200 messages).
    case tooMany
    /// `409` on complete: the chat isn't completable.
    case notCompletable
}

/// The account API's additions for the chat. `CloudAccount` is the real
/// one; `OnboardingChatFake` stands in for previews and screenshots.
public protocol OnboardingChatAPI: Sendable {
    /// `POST /v1/servers {onboarding_chat: true, idempotency_key}`: a new
    /// temporary server; the same `idempotencyKey` again answers the one it made.
    func createOnboardingChat(idempotencyKey: String) async throws -> CloudServer
    /// `GET /v1/servers/{id}/onboarding-chat?after&wait`: long-polls up to
    /// `wait` seconds (0…25). The first read starts the chat.
    func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead
    /// `POST …/messages`: the answer to the agent item `replyTo`, which is
    /// also its idempotency key, so it is taken once however often it is sent.
    func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead
    /// `POST …/complete`: the server under its real name; the same again
    /// when repeated.
    func completeOnboardingChat(_ server: String) async throws -> CloudServer
    /// `GET …/media/{sha256}`: the bytes of a picture the chat shows by its
    /// digest (`OnboardingChatImage.Source.media`), only the chat's own.
    func onboardingChatMedia(_ server: String, digest: String) async throws -> Data
}

extension CloudAccount: OnboardingChatAPI {
    private struct ServerAnswer: Decodable { let server: CloudServer }

    private struct ChatCreate: Encodable {
        let onboardingChat = true
        let idempotencyKey: String
        enum CodingKeys: String, CodingKey { case onboardingChat = "onboarding_chat", idempotencyKey = "idempotency_key" }
    }

    public func createOnboardingChat(idempotencyKey: String) async throws -> CloudServer {
        try await chatCall("POST", "/v1/servers", body: try JSONEncoder().encode(ChatCreate(idempotencyKey: idempotencyKey)), as: ServerAnswer.self).server
    }

    public func onboardingChat(_ server: String, after cursor: String?, wait: Int) async throws -> OnboardingChatRead {
        // The cursor is opaque: every character but the unreserved ones is
        // percent-encoded, `+` included, which a query would otherwise read as a space.
        let after = cursor.map { "after=" + ($0.addingPercentEncoding(withAllowedCharacters: Self.unreserved) ?? $0) + "&" } ?? ""
        return try await chatCall("GET", Self.chatPath(server) + "?" + after + "wait=\(min(max(wait, 0), 25))",
                                  headers: Self.onboardingContextHeaders, as: OnboardingChatRead.self)
    }

    public func sendOnboardingChat(_ server: String, replyTo: String, reply: OnboardingChatReply) async throws -> OnboardingChatRead {
        try await chatCall("POST", Self.chatPath(server) + "/messages", body: try JSONEncoder().encode(OnboardingChatAnswerBody(replyTo: replyTo, reply: reply)), as: OnboardingChatRead.self)
    }

    public func onboardingChatMedia(_ server: String, digest: String) async throws -> Data {
        let path = Self.chatPath(server) + "/media/" + (digest.addingPercentEncoding(withAllowedCharacters: Self.unreserved) ?? digest)
        return try await send("GET", url: URL(string: HappyCloud.api + path)!, accept: "*/*", refuse: { Self.chatRefusal($0) }).body
    }

    public func completeOnboardingChat(_ server: String) async throws -> CloudServer {
        try await chatCall("POST", Self.chatPath(server) + "/complete", body: Data("{}".utf8), as: ServerAnswer.self).server
    }

    private static let unreserved = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~")

    private static func chatPath(_ server: String) -> String {
        "/v1/servers/" + (server.addingPercentEncoding(withAllowedCharacters: unreserved) ?? server) + "/onboarding-chat"
    }

    private func chatCall<T: Decodable>(_ method: String, _ path: String, body: Data? = nil, headers: [String: String] = [:], as: T.Type) async throws -> T {
        let response = try await send(method, url: URL(string: HappyCloud.api + path)!, body: body, headers: headers, refuse: { Self.chatRefusal($0) })
        guard let value = try? JSONDecoder().decode(T.self, from: response.body) else { throw CloudAccountError.invalidResponse }
        return value
    }

    /// The chat's refusals name themselves in `error` (or `code`); any
    /// other is the account's as usual, a 401 the session's.
    private static func chatRefusal(_ response: HTTPResponse) -> any Error {
        struct Failure: Decodable { let code: String?; let error: String?; let message: String? }
        let failure = try? JSONDecoder().decode(Failure.self, from: response.body)
        let names = [failure?.error, failure?.code].compactMap { $0 }
        switch response.status {
        case 404 where names.contains("unknown_message"): return OnboardingChatError.unknownMessage
        case 409 where names.contains("unavailable"): return OnboardingChatError.unavailable
        case 409 where names.contains("limit"): return OnboardingChatError.limit
        case 409 where names.contains("not_completable"): return OnboardingChatError.notCompletable
        case 413: return OnboardingChatError.tooLong
        case 422: return OnboardingChatError.invalidAnswer(failure?.message)
        case 429: return OnboardingChatError.tooMany
        default: return refusal(response)
        }
    }
}

/// `POST …/messages`'s body: exactly one of `text`, `option_id`, `option_ids` or `step`.
struct OnboardingChatAnswerBody: Encodable, Equatable {
    var replyTo: String
    var text: String?
    var optionId: String?
    var optionIds: [String]?
    var step: [String: String]?

    init(replyTo: String, reply: OnboardingChatReply) {
        self.replyTo = replyTo
        switch reply {
        case .installed(let id): step = ["id": id, "outcome": "installed"]
        case .text(let text): self.text = text
        case .option(let option): optionId = option.id
        case .options(let options): optionIds = options.map(\.id)
        }
    }

    private enum CodingKeys: String, CodingKey { case replyTo = "reply_to", step, text, optionId = "option_id", optionIds = "option_ids" }
}

/// The answer on its way, kept on the phone until the server has said what
/// became of it, so it is sent again after the app was killed. One per
/// server at most. `standard` keeps it in UserDefaults; `memory` only for
/// the process (previews).
public struct OnboardingChatPendingStore: Sendable {
    public struct Pending: Codable, Equatable, Sendable {
        public var replyTo: String
        public var reply: OnboardingChatReply
        public init(replyTo: String, reply: OnboardingChatReply) { self.replyTo = replyTo; self.reply = reply }
    }

    public var load: @Sendable (String) -> Pending?
    public var save: @Sendable (String, Pending?) -> Void

    public init(load: @escaping @Sendable (String) -> Pending?, save: @escaping @Sendable (String, Pending?) -> Void) {
        self.load = load
        self.save = save
    }

    public static let standard: OnboardingChatPendingStore = {
        let key: @Sendable (String) -> String = { "happy-ios:onboarding-chat-pending:" + $0 }
        return OnboardingChatPendingStore(
            load: { server in UserDefaults.standard.data(forKey: key(server)).flatMap { try? JSONDecoder().decode(Pending.self, from: $0) } },
            save: { server, pending in
                if let pending, let data = try? JSONEncoder().encode(pending) {
                    UserDefaults.standard.set(data, forKey: key(server))
                } else {
                    UserDefaults.standard.removeObject(forKey: key(server))
                }
            })
    }()

    public static func memory() -> OnboardingChatPendingStore {
        final class Box: @unchecked Sendable {
            let lock = NSLock()
            var kept: [String: Pending] = [:]
        }
        let box = Box()
        return OnboardingChatPendingStore(
            load: { server in box.lock.withLock { box.kept[server] } },
            save: { server, pending in box.lock.withLock { box.kept[server] = pending } })
    }
}

/// Why something didn't go through, by its type and status alone: the
/// shared `Problem`, which the chat's own `Problem` hides in its state.
public typealias OnboardingChatCause = Problem

/// What the chat's screen draws: the transcript, what the agent is doing,
/// and the answer on its way, if any.
public struct OnboardingChatState: Equatable, Sendable {
    /// Why something didn't go through, for the screen to say.
    public enum Reason: Equatable, Sendable {
        /// The message answered isn't the chat's (`404`).
        case unknownMessage
        /// Not an answer the input takes (`422`), with the server's words.
        case invalidAnswer(String?)
        /// Longer than a message may be (`413`).
        case tooLong
        /// Past the chat's limits (`429`).
        case tooMany
        /// Complete before the chat was finished.
        case notCompletable
        /// An answer the phone couldn't read, or a request it couldn't make.
        case unreadable
        /// Another refusal, with the API's sentence if it gave one.
        case refused(String?)

        init(_ error: any Error) {
            switch error {
            case OnboardingChatError.unknownMessage: self = .unknownMessage
            case OnboardingChatError.invalidAnswer(let message): self = .invalidAnswer(message)
            case OnboardingChatError.tooLong: self = .tooLong
            case OnboardingChatError.tooMany: self = .tooMany
            case OnboardingChatError.notCompletable: self = .notCompletable
            case CloudAccountError.refused(_, _, let message): self = .refused(message.flatMap { $0.isEmpty ? nil : $0 })
            case CloudAccountError.invalidResponse, is DecodingError, is EncodingError: self = .unreadable
            default: self = .refused(nil)
            }
        }
    }

    /// What went wrong for good: said inline. A read and Complete offer Try
    /// again; a send gives its input back.
    public enum Problem: Equatable, Sendable {
        case read(Reason)
        case send(Reason)
        case complete(Reason)
    }

    public var items: [OnboardingChatItem] = []
    /// nil until the first read answers.
    public var status: OnboardingChatStatus?
    public private(set) var continueOnDesktop = false
    public var input: OnboardingChatInput = .none
    /// The agent item the input answers.
    public var awaiting: String?
    /// What the agent waits for takes words too, beside the options or the
    /// card it offers (`text_open`): the text bar shows with them.
    public private(set) var textOpen = false
    /// The agent works on something the person never sees while the chat
    /// waits (`typing` while `waiting`): a step that changed woke it.
    public private(set) var wokenByStep = false
    /// The server is one with setup steps (it says `text_open`, or whose
    /// face the agent has): under the transcript is one steady lane, where
    /// an input coming or going moves nothing. One before them keeps the
    /// chat as it was.
    public private(set) var steady = false
    /// Whose face the agent has; nil until a read says.
    public var avatar: InterviewAvatar?
    public var server: CloudServer?
    /// The answer on its way: shown as sending, the input hidden, until the
    /// server says it was accepted or superseded.
    public var sending: OnboardingChatPendingStore.Pending?
    /// Several tries in a row haven't reached the server: a quiet hint.
    public var reconnecting = false
    public var problem: Problem?
    /// Complete is on its way.
    public var completing = false
    /// The account's session ended under the chat: nothing more is read.
    public var signedOut = false
    /// The words of a send refused for good, given back to the field.
    public var returned: String?
    /// The question's fixed subject (`OnboardingChatRead.topic`).
    public private(set) var topic: String?

    /// An answer sent from here that the server took: told apart from the
    /// one before by its number. Never one it superseded, or one another
    /// device gave to the same message.
    public struct Taken: Equatable, Sendable {
        public var number: Int
        public var answer: OnboardingChatPendingStore.Pending
    }
    /// The last one taken since the chat opened.
    public private(set) var taken: Taken?

    /// What of the chat the screen says isn't going through, and why.
    public struct Failure: Equatable, Sendable {
        public enum Action: Equatable, Sendable { case read, answer, complete }
        public var action: Action
        public var cause: OnboardingChatCause
    }
    /// The last failure said, or the tries' behind `reconnecting`.
    fileprivate var failed: Failure?

    /// The failure on screen now, if any: `problem`, or `reconnecting`
    /// while an answer or Complete waits on it (`hint`).
    public var failure: Failure? {
        if problem != nil { return failed }
        guard hint else { return nil }
        return Failure(action: sending != nil ? .answer : .complete, cause: failed?.cause ?? .unknown)
    }

    /// Reconnecting… shows.
    public var hint: Bool { reconnecting && (sending != nil || completing) }

    public init() {}

    /// The agent is writing: the typing indicator. Before the first read
    /// answers it is too, since the agent speaks first.
    public var typing: Bool {
        guard sending == nil, !signedOut else { return false }
        if case .read? = problem { return false }
        return status == nil || status == .working || (status == .waiting && wokenByStep)
    }

    /// What goes under the transcript: exactly what `input` says, only
    /// while the agent waits on an item and nothing is on its way.
    public var shownInput: OnboardingChatInput {
        guard status == .waiting, awaiting != nil, sending == nil else { return .none }
        if case .read? = problem { return .none }
        return input
    }

    /// The agent item words typed now would answer; nil: nothing can be
    /// typed. Words are taken only while the agent's input offers them: a
    /// text input, or any other the server opens to text (`text_open`); and
    /// for a step this app has no card for, so nobody is stuck on it.
    public var textReplyTo: String? {
        guard !signedOut, !completing else { return nil }
        switch shownInput {
        case .none: return nil
        case .text: return awaiting
        case .step(let id, let focus):
            if case .other = SetupStepCard(item: "", step: id, focus: focus).kind { return awaiting }
            return textOpen ? awaiting : nil
        default: return textOpen ? awaiting : nil
        }
    }

    /// The text bar shows: only while the agent's input offers it. Once
    /// the person has answered it is gone until the agent offers it again.
    public var textShown: Bool { textReplyTo != nil }

    /// The text bar's placeholder, as the input shown gives one.
    public var textPlaceholder: String? {
        switch shownInput {
        case .text(let placeholder), .options(_, let placeholder, _): placeholder
        default: nil
        }
    }

    /// Complete shows under the last agent item.
    public var completable: Bool { !continueOnDesktop && (status == .completable || status == .completed) }

    /// Whether `read` shows the answer on its way already landed: the
    /// person's item answering the same message, or the chat moved past it
    /// (it no longer waits on that message). Either way it is settled, so
    /// the answer sent and the transcript's item never show together.
    func settles(_ pending: OnboardingChatPendingStore.Pending, by read: OnboardingChatRead) -> Bool {
        // Where words go beside options or a card, the item they answer has
        // other items of the person's too (the step's own, words sent to it
        // before): only words of theirs to that item, the same or new with
        // this read, say this one landed.
        if steady || read.textOpen != nil, case .text(let words) = pending.reply {
            let own = { (item: OnboardingChatItem) in item.role == .user && item.replyTo == pending.replyTo && item.step == nil && !item.hidden }
            let known = Set(items.map(\.id))
            let came = read.items + [read.answer?.item].compactMap { $0 }
            return came.contains { own($0) && ($0.text == words || !known.contains($0.id)) } || items.contains { own($0) && $0.text == words }
        }
        // Words alongside a card don't acknowledge a hidden answer. A read
        // must show this step's result or that the card was superseded.
        if pending.reply.hidden {
            if read.status != .waiting || read.awaiting != pending.replyTo { return true }
            return read.items.contains { $0.role == .user && $0.replyTo == pending.replyTo && $0.step != nil }
        }
        let answered = { (item: OnboardingChatItem) in item.role == .user && item.replyTo == pending.replyTo }
        if read.items.contains(where: answered) || items.contains(where: answered) { return true }
        return read.status != .waiting || read.awaiting != pending.replyTo
    }

    /// `read` applied: its items added once each, the rest replaced.
    mutating func apply(_ read: OnboardingChatRead) {
        // Keep the cursor moving without exposing a card, reply target or automatic step action.
        continueOnDesktop = read.continueOnDesktop && read.status != .completed
        if continueOnDesktop {
            status = read.status
            items = []
            input = .none
            awaiting = nil
            textOpen = false
            return
        }
        var known = Set(items.map(\.id))
        for item in read.items where known.insert(item.id).inserted { items.append(item) }
        if let item = read.answer?.item, known.insert(item.id).inserted { items.append(item) }
        status = read.status
        textOpen = read.textOpen ?? false
        wokenByStep = read.status == .waiting && read.typing == true
        if read.textOpen != nil || read.avatar != nil { steady = true }
        if let face = read.avatar { avatar = face }
        input = read.status == .waiting ? read.input : .none
        let asking = read.status == .waiting ? read.awaiting : nil
        // A send refused for good is said until the agent asks something else.
        if case .send? = problem, asking != awaiting { problem = nil }
        awaiting = asking
        topic = asking == nil ? nil : read.topic
        server = read.server
    }

    /// The answer on its way settled by `read`: kept as `taken` where the
    /// server took this one.
    fileprivate mutating func take(_ read: OnboardingChatRead) {
        guard let answer = sending, Self.took(answer, read) else { return }
        taken = Taken(number: (taken?.number ?? 0) + 1, answer: answer)
    }

    private static func took(_ answer: OnboardingChatPendingStore.Pending, _ read: OnboardingChatRead) -> Bool {
        if let said = read.answer {
            guard said.outcome == .accepted else { return false }
            return said.item.map { answer.reply.isSaid(by: $0, exactly: false) } ?? true
        }
        // A read after a try whose answer was lost: only the person's item saying the same is this one.
        return read.items.contains { $0.role == .user && $0.replyTo == answer.replyTo && answer.reply.isSaid(by: $0, exactly: true) }
    }
}

/// One onboarding chat, while its screen is up: reads it, long-polling
/// while on screen (`resume`, `pause`), sends the person's answer until the
/// server says what became of it, and completes it. A try that doesn't
/// reach the server (offline, a timeout, a 5xx) is made again, the same,
/// for as long as the chat is on screen: after 1 s, doubling to 30 s, with
/// jitter; Complete only for `completeLimit`. Off the main thread; every
/// change goes to `changed`.
public actor OnboardingChat {
    public nonisolated let server: String
    private let api: any OnboardingChatAPI
    private let store: OnboardingChatPendingStore
    /// How long Complete is tried before it has failed.
    private let completeLimit: Duration
    private let changed: @Sendable (OnboardingChatState) -> Void
    private var completed: (@Sendable (CloudServer) -> Void)?
    private var state = OnboardingChatState() { didSet { if state != oldValue { changed(state) } } }
    private var cursor: String?
    /// Reading, sending or completing: one at a time, so an older read
    /// never lands after a send's answer.
    private var work: Task<Void, Never>?
    /// `work` is the reads, not an answer or Complete on its way.
    private var reading = false
    /// Which `work` is current: a cancelled one ending late leaves the next alone.
    private var generation = 0
    private var onScreen = false
    private var wantsComplete = false
    /// How long one read waits for something new.
    static let wait = 25
    /// Failed tries in a row before the hint shows.
    static let hintAfter = 3

    /// Seconds before try `n + 1` after `n + 1` failures: 1 s doubling to
    /// 30 s, then ±20%.
    public static func backoff(_ n: Int, jitter: Double = Double.random(in: 0.8...1.2)) -> Double {
        min(30, pow(2, Double(min(n, 5)))) * jitter
    }

    public init(server: String, api: any OnboardingChatAPI, store: OnboardingChatPendingStore = .standard, completeLimit: Duration = .seconds(30),
                changed: @escaping @Sendable (OnboardingChatState) -> Void) {
        self.server = server
        self.api = api
        self.store = store
        self.completeLimit = completeLimit
        self.changed = changed
    }

    /// Called with the named server once Complete went through.
    public func onCompleted(_ completed: @escaping @Sendable (CloudServer) -> Void) { self.completed = completed }

    /// On screen: send what is pending (kept from before a kill), complete
    /// if asked, else read; then long-poll until `pause`.
    public func resume() {
        onScreen = true
        next()
    }

    /// Off screen: nothing more is sent or read until `resume`.
    public func pause() {
        onScreen = false
        stop()
    }

    /// The person's words, or an option, answering the item the agent waits on.
    public func send(_ reply: OnboardingChatReply, replyingTo item: String? = nil) {
        guard state.sending == nil else { return }
        let target: String?
        switch reply {
        case .installed(let step):
            guard let item, item == state.awaiting, state.awaitedStep?.id == step,
                  state.problem == nil, !state.signedOut else { return }
            target = item
        case .text: target = state.textReplyTo
        // A look picked answers as an option does.
        case .option, .options: target = state.status == .waiting ? state.awaiting : nil
        }
        guard let awaiting = target, item == nil || item == awaiting else { return }
        let pending = OnboardingChatPendingStore.Pending(replyTo: awaiting, reply: reply)
        store.save(server, pending)
        if case .send? = state.problem { state.problem = nil }
        state.returned = nil
        state.sending = pending
        stop()
        next()
    }

    /// A setup gate changed, as the server the phone is connected to says
    /// (`SettledGates`): the read that waits is dropped and a new one
    /// starts at once, from the same cursor, so the chat's server works the
    /// steps out now. It does that on a send and on Complete by itself, so
    /// only a read is started again; off screen, the next `resume` reads.
    public func readAgain() {
        guard onScreen, reading, work != nil else { return }
        stop()
        next()
    }

    /// Try again after a read, or Complete, failed for good.
    public func retry() {
        if case .complete? = state.problem { return complete() }
        guard case .read? = state.problem else { return }
        state.problem = nil
        next()
    }

    /// Complete: tried until it goes through (`onCompleted`), is refused for good or `completeLimit` is up.
    public func complete() {
        guard state.completable, !wantsComplete else { return }
        wantsComplete = true
        state.completing = true
        if case .complete? = state.problem { state.problem = nil }
        stop()
        next()
    }

    private func stop() {
        generation += 1
        work?.cancel()
        work = nil
        reading = false
    }

    /// Whatever comes first: the answer pending, Complete, or reading.
    private func next() {
        guard onScreen, work == nil, !state.signedOut else { return }
        generation += 1
        let current = generation
        var readFailed = false
        if case .read? = state.problem { readFailed = true }
        reading = false
        if let pending = state.sending {
            work = Task { [weak self] in await self?.deliver(pending, current) }
        } else if wantsComplete {
            work = Task { [weak self] in await self?.completing(current) }
        } else if !readFailed, state.status != .completed {
            reading = true
            work = Task { [weak self] in await self?.reads(current) }
        }
    }

    private func finished(_ current: Int) {
        guard generation == current else { return }
        work = nil
        reading = false
        next()
    }

    /// Runs `call` until it answers or fails for good: a try that doesn't
    /// reach the server waits out the backoff and goes again. nil: cancelled.
    private func tried<T: Sendable>(_ current: Int, _ call: () async throws -> T) async -> Result<T, any Error>? {
        var failures = 0
        while generation == current, !Task.isCancelled {
            do {
                let value = try await call()
                guard generation == current else { return nil }
                state.reconnecting = false
                return .success(value)
            } catch {
                guard generation == current, !Task.isCancelled, !(error is CancellationError) else { return nil }
                // The hint goes as the caller says what failed, in one change.
                guard Self.transient(error) else { return .failure(error) }
                failures += 1
                if failures >= Self.hintAfter { reconnecting(after: error) }
                try? await Task.sleep(for: .seconds(Self.backoff(failures - 1)))
            }
        }
        return nil
    }

    /// Several tries in a row didn't reach the server: the hint, with why, said once.
    private func reconnecting(after error: any Error) {
        guard !state.reconnecting else { return }
        var next = state
        next.reconnecting = true
        next.failed = .init(action: .read, cause: Self.cause(error))
        state = next
    }

    /// Why a call of the chat's failed, by its error's type and status alone, never its words.
    public static func cause(_ error: any Error) -> Problem {
        switch error {
        case let error as OnboardingChatError:
            switch error {
            case .unknownMessage: .status(404)
            case .invalidAnswer: .status(422)
            case .tooLong: .status(413)
            case .tooMany: .status(429)
            case .unavailable, .limit, .notCompletable: .status(409)
            }
        case let error as CloudAccountError:
            switch error {
            case .signInRequired: .unauthorized
            case .refused(let status, _, _): .status(status)
            case .locked, .rateLimited: .status(429)
            case .invalidResponse: .invalidResponse
            }
        case let error as ServerSignInError:
            switch error {
            case .unreachable: .unreachable
            case .rejected: .unauthorized
            default: .invalidResponse
            }
        case OAuthError.network: .offline
        case is DecodingError, is EncodingError: .invalidResponse
        default: Problem(error) ?? .unknown
        }
    }

    /// A try that may go through if made again: the request didn't get an
    /// answer (the network, a timeout, the session's refresh not reached), or
    /// the server's own trouble (5xx, 408). Everything else is final: a
    /// refusal (4xx), the session ending, and anything the phone itself
    /// failed at, such as encoding a request or reading a 200, which would
    /// fail the same way forever.
    static func transient(_ error: any Error) -> Bool {
        switch error {
        case CloudAccountError.refused(let status, _, _): status >= 500 || status == 408
        case OAuthError.network: true
        case let error as URLError: ![.badURL, .unsupportedURL].contains(error.code)
        default: false
        }
    }

    private func reads(_ current: Int) async {
        // The first read answers at once, so the screen fills; then each waits.
        var wait = cursor == nil ? 0 : Self.wait
        while generation == current, onScreen {
            let after = cursor, seconds = wait
            switch await tried(current, { try await api.onboardingChat(server, after: after, wait: seconds) }) {
            case .success(let read)?:
                let first = cursor == nil
                take(read)
                // A reply saved before an upgrade may belong to a desktop-owned chat.
                if first, let pending = store.load(server) {
                    if state.continueOnDesktop || read.status == .completed || state.settles(pending, by: read) {
                        store.save(server, nil)
                    } else {
                        state.sending = pending
                        return finished(current)
                    }
                }
                // Completed chats always return immediately, even with a cursor.
                if read.status == .completed { return finished(current) }
                wait = Self.wait
            case .failure(let error)?:
                if case CloudAccountError.signInRequired = error { return ended() }
                fail(.read(.init(error)), .read, error)
                return finished(current)
            case nil: return
            }
        }
    }

    /// Sends the answer until it is settled. A try that didn't reach the
    /// server may still have landed (a commit answered 5xx), so between
    /// tries a read asks: if it shows the answer landed, that settles it,
    /// and it is never sent or shown twice.
    private func deliver(_ pending: OnboardingChatPendingStore.Pending, _ current: Int) async {
        var failures = 0
        while generation == current, !Task.isCancelled {
            do {
                let read = try await api.sendOnboardingChat(server, replyTo: pending.replyTo, reply: pending.reply)
                guard generation == current else { return }
                // Accepted or superseded, it is settled.
                settle(with: read)
                return finished(current)
            } catch {
                guard generation == current, !Task.isCancelled, !(error is CancellationError) else { return }
                if case CloudAccountError.signInRequired = error { return ended() }
                guard Self.transient(error) else {
                    store.save(server, nil)
                    var next = state
                    next.sending = nil
                    next.reconnecting = false
                    // A finished card has no input to give back. Offer Retry,
                    // which checks the transcript again before answering it.
                    if case .installed = pending.reply { next.problem = .read(.init(error)) }
                    else { next.problem = .send(.init(error)) }
                    next.failed = .init(action: .answer, cause: Self.cause(error))
                    if case .text(let words) = pending.reply { next.returned = words }
                    state = next
                    return finished(current)
                }
                failures += 1
                if failures >= Self.hintAfter { reconnecting(after: error) }
                if let read = try? await api.onboardingChat(server, after: cursor, wait: 0), generation == current,
                   read.continueOnDesktop || state.settles(pending, by: read) {
                    settle(with: read)
                    return finished(current)
                }
                try? await Task.sleep(for: .seconds(Self.backoff(failures - 1)))
            }
        }
    }

    /// The answer on its way is over: its saved copy gone, and what `read`
    /// says applied in the same change, so its bubble becomes the
    /// transcript's item (or goes) without a moment between.
    private func settle(with read: OnboardingChatRead) {
        store.save(server, nil)
        var next = state
        next.take(read)
        next.sending = nil
        next.reconnecting = false
        next.apply(read)
        cursor = read.cursor
        state = next
    }

    /// Complete's time is up: failed, as if refused, whatever it still waits on. Completed after all, it answers the same again.
    private func expire(_ current: Int) {
        guard generation == current, wantsComplete else { return }
        wantsComplete = false
        stop()
        let error = URLError(.timedOut)
        fail(.complete(.init(error)), .complete, error)
        next()
    }

    private func completing(_ current: Int) async {
        let limit = Task { [weak self, completeLimit] in
            guard (try? await Task.sleep(for: completeLimit)) != nil else { return }
            await self?.expire(current)
        }
        defer { limit.cancel() }
        guard let result = await tried(current, { try await api.completeOnboardingChat(server) }) else { return }
        wantsComplete = false
        switch result {
        case .success(let named):
            state.completing = false
            completed?(named)
            // The flow connects; nothing more to read here.
            onScreen = false
            work = nil
        case .failure(let error):
            if case CloudAccountError.signInRequired = error { return ended() }
            fail(.complete(.init(error)), .complete, error)
            finished(current)
        }
    }

    /// Said for good, with why, in one change.
    private func fail(_ problem: OnboardingChatState.Problem, _ action: OnboardingChatState.Failure.Action, _ error: any Error) {
        var next = state
        next.problem = problem
        next.reconnecting = false
        next.completing = false
        next.failed = .init(action: action, cause: Self.cause(error))
        state = next
    }

    private func take(_ read: OnboardingChatRead) {
        state.apply(read)
        cursor = read.cursor
    }

    private func ended() {
        var next = state
        next.signedOut = true
        next.reconnecting = false
        next.completing = false
        state = next
        onScreen = false
        stop()
    }
}
