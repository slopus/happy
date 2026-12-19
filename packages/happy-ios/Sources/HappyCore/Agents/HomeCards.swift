import Foundation
import HappyWire
#if canImport(OSLog)
import OSLog
#endif

/// A suggestion the server offers over new work's composer (happy-cluster
/// `GET /v0/home-cards`): a title, a line, an icon and the label of its
/// action. What the action asks and the context it carries stay on the
/// server; starting one is `AgentClient.startHomeCard`.
public struct HomeCard: Equatable, Sendable, Identifiable {
    /// An emoji, or a picture the server keeps (uploaded by an agent),
    /// fetched from its own `/v0/` path with its ThumbHash to stand in.
    public enum Icon: Equatable, Sendable {
        case emoji(String)
        case image(Image)

        /// The picture first, then the emoji, else none.
        static func read(emoji: JSONValue?, image: JSONValue?) -> Icon? {
            if let image = image.flatMap(Image.read) { return .image(image) }
            guard let text = emoji?.stringValue?.trimmingCharacters(in: .whitespacesAndNewlines), !text.isEmpty else { return nil }
            return .emoji(text)
        }
    }

    /// A card's picture as the server serves it: its path (under `/v0/`,
    /// asked with the connection's own credentials), a digest that changes
    /// with it, its pixel size and a ThumbHash that keeps its transparency.
    public struct Image: Equatable, Sendable {
        public var path: String
        public var digest: String
        public var width: Int
        public var height: Int
        public var thumbhash: String?

        public init(path: String, digest: String, width: Int, height: Int, thumbhash: String?) {
            self.path = path
            self.digest = digest
            self.width = width
            self.height = height
            self.thumbhash = thumbhash
        }

        /// Only a server path: an address elsewhere is never fetched.
        static func read(_ value: JSONValue) -> Image? {
            guard let path = value["url"]?.stringValue, path.hasPrefix("/v0/") else { return nil }
            return Image(path: path, digest: value["digest"]?.stringValue ?? "",
                         width: Int(value["width"]?.numberValue ?? 0), height: Int(value["height"]?.numberValue ?? 0),
                         thumbhash: value["thumbhash"]?.stringValue.flatMap { $0.isEmpty ? nil : $0 })
        }
    }

    public var id: String
    public var title: String
    public var text: String
    public var icon: Icon?
    public var actionLabel: String

    public init(id: String, title: String, text: String, icon: Icon? = nil, actionLabel: String) {
        self.id = id
        self.title = title
        self.text = text
        self.icon = icon
        self.actionLabel = actionLabel
    }

    /// A card it can't read (no id, no title, no action) is left out,
    /// never the list.
    static func read(_ value: JSONValue) -> HomeCard? {
        guard let id = value["id"]?.stringValue, !id.isEmpty,
              let title = value["title"]?.stringValue, !title.isEmpty,
              let label = value["action"]?["label"]?.stringValue, !label.isEmpty else { return nil }
        return HomeCard(id: id, title: title, text: value["text"]?.stringValue ?? "", icon: Icon.read(emoji: value["emoji"], image: value["image"]), actionLabel: label)
    }
}

extension AgentClient {
    /// Whether the server offers home cards (`capabilities.homeCards`).
    public func servesHomeCards() async -> Bool {
        (try? await served())?["capabilities"]?["homeCards"]?.boolValue == true
    }

    /// `GET /v0/home-cards`: the server's cards, in its order.
    public func homeCards() async throws -> [HomeCard] {
        let answer = try await decode(JSONValue.self, "GET", "/v0/home-cards")
        guard case .array(let cards)? = answer["cards"] else { throw AgentClientError.invalidResponse }
        return cards.compactMap(HomeCard.read)
    }

    /// `POST /v0/home-cards/:id/start`: a new task from the card, its
    /// context and prompt delivered as hidden input, so its first row is
    /// the agent's reply. `mode` is what the composer's first message would
    /// go with. The same `taskId` again answers the same task and delivers
    /// nothing twice. Answers the task's conversation.
    public func startHomeCard(_ cardId: String, mode: AgentWire.Mode, taskId: String, mutationId: String) async throws -> String {
        var body: [String: JSONValue] = [
            "mode": try JSONDecoder().decode(JSONValue.self, from: JSONEncoder().encode(mode)),
            "id": .string(taskId),
            "mutationId": .string(mutationId),
        ]
        if let deviceId = environment.sendingDeviceId { body["deviceId"] = .string(deviceId) }
        let answer = try await decode(JSONValue.self, "POST", "/v0/home-cards/\(Self.escape(cardId))/start", json: .object(body))
        guard let agentId = answer["agentId"]?.stringValue ?? answer["task"]?["agent"]?["id"]?.stringValue else { throw AgentClientError.invalidResponse }
        return agentId
    }
}

/// One server's home cards, kept in memory only: read when home opens (each
/// launch, each switch to the server) and again when the server says they
/// changed (`refreshEvents`). A server without them, or a read that fails,
/// shows none; a failure is logged and never shown.
@MainActor
public final class HomeCards {
    /// What says the cards changed: read them again.
    public static let refreshEvents = ["home_cards.updated"]

    public private(set) var cards: [HomeCard] = []
    private let read: @Sendable () async throws -> [HomeCard]
    private var watchers: [UUID: ([HomeCard]) -> Void] = [:]
    private var reading = false
    private var readAgain = false

    /// `read` answers the cards, none where the server has no such thing.
    public init(read: @escaping @Sendable () async throws -> [HomeCard]) {
        self.read = read
    }

    public convenience init(client: AgentClient) {
        self.init { [client] in
            guard await client.servesHomeCards() else { return [] }
            return try await client.homeCards()
        }
    }

    /// Reads the cards. One read at a time; asked again meanwhile, it reads
    /// once more when that lands.
    public func load() {
        guard !reading else { readAgain = true; return }
        reading = true
        let read = read
        Task.detached(priority: .utility) { [weak self] in
            let cards: [HomeCard]
            do { cards = try await read() } catch {
                Self.failed(error)
                cards = []
            }
            await self?.landed(cards)
        }
    }

    private func landed(_ cards: [HomeCard]) {
        reading = false
        if cards != self.cards {
            self.cards = cards
            for watcher in watchers.values { watcher(cards) }
        }
        if readAgain {
            readAgain = false
            load()
        }
    }

    /// Calls `watch` with every change from now on, starting with what is
    /// known; the returned cancel stops it.
    public func watch(_ watch: @escaping ([HomeCard]) -> Void) -> @MainActor () -> Void {
        let id = UUID()
        watchers[id] = watch
        watch(cards)
        return { [weak self] in self?.watchers.removeValue(forKey: id) }
    }

    private nonisolated static func failed(_ error: any Error) {
        #if canImport(OSLog)
        logger.error("Home cards were not read: \(String(describing: error), privacy: .public)")
        #else
        print("Home cards were not read: \(error)")
        #endif
    }

    #if canImport(OSLog)
    private nonisolated static let logger = Logger(subsystem: "app.happy", category: "HomeCards")
    #endif
}
