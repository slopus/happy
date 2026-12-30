import Foundation
import HappyWire

// The artifact catalog's pages, what a person makes and changes of an
// artifact, and a System Monitor's snapshot (happy-agent API.md,
// "Artifacts" and "Surfaces").
extension AgentClient {
    /// One page of the catalog, newest created first, at most `limit` long.
    public func artifacts(pageCursor: String?, limit: Int) async throws -> JSONValue {
        var query = ["limit=\(limit)", "includeDeleted=true"]
        if let pageCursor { query.append("pageCursor=\(Self.escape(pageCursor))") }
        return try await decode(JSONValue.self, "GET", "/v0/artifacts?" + query.joined(separator: "&"))
    }

    /// A new todo list, rich document or calendar, empty, made by the
    /// person (`POST /v0/artifacts`, "Collaborative artifacts"). `id` is
    /// the retry key: a repeat answers the one made the first time.
    public func createArtifact(type: String, title: String, id: String = TodoID.make(), mutationId: String = ClientID.make()) async throws -> ArtifactSummary {
        let body: JSONValue = .object(["id": .string(id), "type": .string(type), "title": .string(title), "mutationId": .string(mutationId)])
        return try artifactAnswer(try await send("POST", "/v0/artifacts", json: body))
    }

    /// Renames an artifact, which makes its next version. The latest name
    /// wins, so a version changed meanwhile is read again and named once more.
    @discardableResult
    public func renameArtifact(_ artifactId: String, title: String, mutationId: String = ClientID.make()) async throws -> ArtifactSummary {
        try await withCurrentVersion(artifactId) { version in
            try await self.send("PATCH", "/v0/artifacts/\(Self.escape(artifactId))", json: .object(["title": .string(title), "mutationId": .string(mutationId)]), headers: ["If-Match": version])
        }
    }

    /// Sets the artifact's picture (PNG, JPEG or WebP, at most 8 MiB),
    /// which makes no version (`PUT /v0/artifacts/:id/image`).
    @discardableResult
    public func setArtifactImage(_ artifactId: String, data: Data, mutationId: String = ClientID.make()) async throws -> ArtifactSummary {
        try await withCurrentVersion(artifactId) { version in
            try await self.send("PUT", "/v0/artifacts/\(Self.escape(artifactId))/image", json: .object(["data": .string(data.base64EncodedString()), "mutationId": .string(mutationId)]), headers: ["If-Match": version], category: .file)
        }
    }

    /// Takes the artifact's picture away; it shows its type's glyph again.
    @discardableResult
    public func removeArtifactImage(_ artifactId: String, mutationId: String = ClientID.make()) async throws -> ArtifactSummary {
        try await withCurrentVersion(artifactId) { version in
            try await self.send("DELETE", "/v0/artifacts/\(Self.escape(artifactId))/image", json: .object(["mutationId": .string(mutationId)]), headers: ["If-Match": version])
        }
    }

    /// `change` against the artifact's version as read now; once more,
    /// read again, when another change came between (`409`).
    private func withCurrentVersion(_ artifactId: String, _ change: @Sendable (String) async throws -> HTTP1Response) async throws -> ArtifactSummary {
        func current() async throws -> String {
            guard let version = try await artifact(.catalog(artifactId))["version"]?.stringValue else { throw AgentClientError.invalidResponse }
            return version
        }
        do {
            return try artifactAnswer(try await change(try await current()))
        } catch AgentClientError.status(409, _, _) {
            return try artifactAnswer(try await change(try await current()))
        }
    }

    private func artifactAnswer(_ response: HTTP1Response) throws -> ArtifactSummary {
        guard let json = try? JSONDecoder().decode(JSONValue.self, from: response.body), let artifact = json["artifact"].flatMap(ArtifactSummary.init(json:)) else {
            throw AgentClientError.invalidResponse
        }
        return artifact
    }

    /// The computer's own System Monitor snapshot, where health says
    /// `hostSystemMonitor` (`GET /v0/system-monitor`), sent bare.
    public func hostSystemMonitor() async throws -> SystemMonitorSample {
        try await decode(SystemMonitorSample.self, "GET", "/v0/system-monitor")
    }

    /// A System Monitor Surface's snapshot, sent bare.
    public func systemMonitor(_ surfaceId: String) async throws -> SystemMonitorSample {
        try await decode(SystemMonitorSample.self, "GET", "/v0/surfaces/system-monitor/\(Self.escape(surfaceId))")
    }
}
