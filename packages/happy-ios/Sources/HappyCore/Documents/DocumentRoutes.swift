import Foundation
import HappyWire

/// Who made a change, as the daemon names them.
public struct DocumentActor: Equatable, Sendable, Codable {
    public var userId: String?
    public var agentId: String?

    public init(userId: String?, agentId: String?) {
        self.userId = userId
        self.agentId = agentId
    }
}

/// One entry of a document's permanent change log, without its bytes.
public struct DocumentChange: Equatable, Sendable, Codable {
    public var seq: Int
    public var actor: DocumentActor
    /// `api` (a person's editor), `tool` (an agent) or `conversion`.
    public var source: String
    public var mutationId: String?
    public var createdAt: Double
    public var size: Int
}

/// `GET /state`: the document, or what a state vector lacks, as one update.
public struct DocumentState: Equatable, Sendable {
    public var seq: Int
    public var update: [UInt8]
    public var stateVector: [Int: Int]
}

/// Whose live frame it is: an artifact's, or a server's document's.
private struct DocumentFrameName: Decodable {
    var artifactId: String?
    var documentId: String?

    static func read(_ decoder: Decoder) throws -> String {
        let name = try DocumentFrameName(from: decoder)
        guard let id = name.documentId.map({ ServerDocument.Ref(.document, $0).key }) ?? name.artifactId else {
            throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath, debugDescription: "No document named"))
        }
        return id
    }
}

/// A live `document.update` frame.
public struct DocumentUpdateFrame: Equatable, Sendable, Decodable {
    public var artifactId: String
    public var seq: Int
    public var update: String
    public var mutationId: String?
    public var actor: DocumentActor
    public var source: String

    private enum CodingKeys: String, CodingKey { case seq, update, mutationId, actor, source }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        artifactId = try DocumentFrameName.read(decoder)
        seq = try c.decode(Int.self, forKey: .seq)
        update = try c.decode(String.self, forKey: .update)
        mutationId = try c.decodeIfPresent(String.self, forKey: .mutationId)
        actor = try c.decode(DocumentActor.self, forKey: .actor)
        source = try c.decode(String.self, forKey: .source)
    }
}

/// A live `document.presence` frame: one other editor's awareness, or its leaving.
public struct DocumentPresenceFrame: Equatable, Sendable, Decodable {
    public var artifactId: String
    public var clientKey: String
    public var revision: Int
    public var active: Bool
    public var awarenessClientId: Int?
    public var update: String?

    private enum CodingKeys: String, CodingKey { case clientKey, revision, active, awarenessClientId, update }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        artifactId = try DocumentFrameName.read(decoder)
        clientKey = try c.decode(String.self, forKey: .clientKey)
        revision = try c.decode(Int.self, forKey: .revision)
        active = try c.decode(Bool.self, forKey: .active)
        awarenessClientId = try c.decodeIfPresent(Int.self, forKey: .awarenessClientId)
        update = try c.decodeIfPresent(String.self, forKey: .update)
    }
}

/// A `rich_document` artifact's routes (happy-agent API.md, "Rich
/// documents"), under `/v0/artifacts/:artifactId/document`; a server's
/// document, named by its `ServerDocument.Ref` in the artifact's place, has
/// the same ones under `/v0/documents/:documentId`.
extension AgentClient {
    private static func documentPath(_ artifactId: String, _ route: String? = nil) -> String {
        if let path = ServerDocument.Ref(artifactId)?.path { return path + "/" + (route ?? "content") }
        return "/v0/artifacts/\(escape(artifactId))/document" + (route.map { "/" + $0 } ?? "")
    }

    /// Whether the computer keeps documents as shared Yjs state
    /// (`capabilities.collaborativeDocuments`); older ones only serve Markdown.
    public func collaborativeDocuments() async throws -> Bool {
        try await served()["capabilities"]?["collaborativeDocuments"]?.boolValue == true
    }

    /// The document as of now, of `seq`, or only what `stateVector` lacks.
    public func documentState(_ artifactId: String, stateVector: [Int: Int]? = nil, seq: Int? = nil) async throws -> DocumentState {
        struct Response: Decodable { let seq: Int; let update: String; let stateVector: String }
        var query: [String] = []
        if let stateVector { query.append("stateVector=" + Self.escape(Data(YDoc.encodeStateVector(stateVector)).base64EncodedString())) }
        if let seq { query.append("seq=\(seq)") }
        let path = Self.documentPath(artifactId, "state") + (query.isEmpty ? "" : "?" + query.joined(separator: "&"))
        let response = try await send("GET", path, category: .file)
        guard let body = try? JSONDecoder().decode(Response.self, from: response.body),
              let update = Data(base64Encoded: body.update), let vector = Data(base64Encoded: body.stateVector),
              let decoded = try? YDoc.decodeStateVector(Array(vector)) else { throw AgentClientError.invalidResponse }
        return DocumentState(seq: body.seq, update: Array(update), stateVector: decoded)
    }

    /// Stores one change; the same `mutationId` again returns its first `seq`.
    public func sendDocumentUpdate(_ artifactId: String, mutationId: String, update: [UInt8]) async throws -> Int {
        struct Response: Decodable { let seq: Int }
        let json: JSONValue = .object(["mutationId": .string(mutationId), "update": .string(Data(update).base64EncodedString())])
        return try await decode(Response.self, "POST", Self.documentPath(artifactId, "updates"), json: json).seq
    }

    /// The change log, oldest first, after `afterSeq`.
    public func documentChanges(_ artifactId: String, afterSeq: Int = 0, limit: Int = 200) async throws -> (changes: [DocumentChange], next: Int?) {
        struct Response: Decodable { let updates: [Lossy<DocumentChange>]; let nextAfterSeq: Int? }
        let response = try await decode(Response.self, "GET", Self.documentPath(artifactId, "updates") + "?afterSeq=\(afterSeq)&limit=\(limit)")
        return (response.updates.compactMap(\.value), response.nextAfterSeq)
    }

    /// The Markdown projection, now or as of `seq`.
    public func documentMarkdown(_ artifactId: String, seq: Int? = nil) async throws -> (text: String, seq: Int?) {
        let path = Self.documentPath(artifactId) + (seq.map { "?seq=\($0)" } ?? "")
        let document = try await decode(JSONValue.self, "GET", path)["document"]
        guard let text = document?["text"]?.stringValue else { throw AgentClientError.invalidResponse }
        return (text, document?["seq"]?.numberValue.map { Int($0) })
    }

    /// Sends this document's live frames to the stream named `streamId`; answers its head `seq`.
    @discardableResult
    public func subscribeDocument(_ artifactId: String, streamId: String) async throws -> Int {
        struct Response: Decodable { let seq: Int }
        return try await decode(Response.self, "POST", Self.documentPath(artifactId, "subscribe"), json: .object(["streamId": .string(streamId)])).seq
    }

    public func unsubscribeDocument(_ artifactId: String, streamId: String) async throws {
        _ = try await send("POST", Self.documentPath(artifactId, "unsubscribe"), json: .object(["streamId": .string(streamId)]))
    }

    /// Relays an awareness update to the document's other editors; never stored.
    public func sendDocumentPresence(_ artifactId: String, streamId: String, awarenessClientId: Int, update: [UInt8]) async throws {
        let json: JSONValue = .object([
            "streamId": .string(streamId),
            "awarenessClientId": .number(Double(awarenessClientId)),
            "update": .string(Data(update).base64EncodedString()),
        ])
        _ = try await send("POST", Self.documentPath(artifactId, "presence"), json: json, category: .realtime)
    }
}
