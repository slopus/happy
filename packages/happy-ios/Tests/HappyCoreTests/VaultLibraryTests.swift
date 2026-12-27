import HappyTestSupport
import Foundation
import XCTest
@testable import HappyCore
import HappyWire

/// A computer's vault routes as API.md has them: a version on every
/// change, `If-Match` checked, names unique per folder ignoring case,
/// uploads resumable from `received`. Every write is recorded, and each
/// change can be sent as the event the computer would emit.
actor FakeVaultServer: VaultRoutes {
    private(set) var entries: [String: VaultEntry] = [:]
    private(set) var uploads: [String: (upload: VaultUpload, bytes: Data)] = [:]
    private(set) var writes: [String] = []
    private(set) var listings = 0
    private(set) var settings: VaultSettings
    private(set) var versions: [String: [VaultVersion]] = [:]
    /// Appends that fail with a lost connection, once each, before any arrives.
    var dropAppends = 0
    private var counter = 0
    private var ids = 0
    let surfaceId: String
    /// A Happy Cluster server, whose vaults take no apps.
    let cluster: Bool

    init(surfaceId: String, cluster: Bool = false) {
        self.surfaceId = surfaceId
        self.cluster = cluster
        settings = VaultSettings(surfaceId: surfaceId, retention: .standard, updatedAt: 1, version: "v000000")
    }

    /// Unreachable: every read fails as a lost connection does.
    var away = false

    func dropping(_ count: Int) { dropAppends = count }
    func setAway(_ away: Bool) { self.away = away }

    private func version() -> String { counter += 1; return String(format: "v%06d", counter) }

    @discardableResult
    func seed(_ id: String, _ name: String, kind: VaultEntry.Kind = .file, parent: String? = nil, size: Int = 10) -> VaultEntry {
        let entry = VaultEntry(id: id, surfaceId: surfaceId, parentId: parent, name: name, kind: kind, latestVersion: kind == .folder ? nil : 1,
                               size: kind == .folder ? nil : size, createdAt: 1, updatedAt: 1, version: version())
        entries[id] = entry
        return entry
    }

    /// A change made elsewhere and the `vault.folder.updated` or
    /// `vault.file.updated` it emits.
    func elsewhere(_ id: String, _ change: (inout VaultEntry) -> Void) -> JSONValue {
        let before = entries[id]!
        var entry = before
        change(&entry)
        entry.version = version()
        entries[id] = entry
        var changes: [String: JSONValue] = [:]
        if before.name != entry.name { changes["name"] = .string(entry.name) }
        if before.parentId != entry.parentId { changes["parentId"] = entry.parentId.map(JSONValue.string) ?? .null }
        if before.deletedAt != entry.deletedAt { changes["deletedAt"] = entry.deletedAt.map { .number($0) } ?? .null }
        if before.latestVersion != entry.latestVersion { changes["latestVersion"] = entry.latestVersion.map { .number(Double($0)) } ?? .null }
        changes["updatedAt"] = .number(entry.updatedAt)
        let key = entry.isFolder ? "folder" : "file"
        return .object(["type": .string("vault.\(key).updated"), "payload": .object([
            "surfaceId": .string(surfaceId), "\(key)Id": .string(id), "previousVersion": .string(before.version),
            "version": .string(entry.version), "changes": .object(changes),
        ])])
    }

    func created(_ id: String, _ name: String, kind: VaultEntry.Kind = .file, parent: String? = nil) -> JSONValue {
        let entry = seed(id, name, kind: kind, parent: parent)
        let key = entry.isFolder ? "folder" : "file"
        return .object(["type": .string("vault.\(key).created"), "payload": .object([key: entry.json])])
    }

    private func live(_ entry: VaultEntry) -> Bool {
        var current: VaultEntry? = entry
        while let item = current {
            if item.deletedAt != nil { return false }
            current = item.parentId.flatMap { entries[$0] }
        }
        return true
    }

    private func check(_ id: String, _ ifMatch: String) throws -> VaultEntry {
        guard let entry = entries[id] else { throw AgentClientError.status(404, code: "not_found", message: nil) }
        guard entry.version == ifMatch else { throw AgentClientError.status(409, code: "conflict", message: "Stale version") }
        return entry
    }

    private func taken(_ name: String, in parent: String?, except id: String? = nil) -> Bool {
        entries.values.contains { $0.parentId == parent && $0.id != id && live($0) && $0.name.lowercased() == name.lowercased() }
    }

    func vaultEntries(_ surfaceId: String, parentId: String?, pageCursor: String?) async throws -> VaultPage<VaultEntry> {
        if away { throw URLError(.notConnectedToInternet) }
        listings += 1
        let all = entries.values.filter { $0.parentId == parentId && $0.deletedAt == nil }.sorted { $0.id < $1.id }
        // Two pages, so a listing follows its cursor.
        let start = pageCursor.flatMap(Int.init) ?? 0
        let page = Array(all.dropFirst(start).prefix(2))
        return VaultPage(items: page, next: start + 2 < all.count ? String(start + 2) : nil)
    }

    func vaultEntry(_ surfaceId: String, _ entryId: String, folder: Bool) async throws -> VaultLocation {
        guard let entry = entries[entryId], entry.isFolder == folder else { throw AgentClientError.status(404, code: "not_found", message: nil) }
        return VaultLocation(entry: entry, path: "/" + entry.name, ancestors: [], inTrash: !live(entry))
    }

    func vaultTrash(_ surfaceId: String, pageCursor: String?) async throws -> VaultPage<VaultTrashItem> {
        let items = entries.values.filter { $0.deletedAt != nil }.sorted { ($0.deletedAt ?? 0) > ($1.deletedAt ?? 0) }.map { VaultTrashItem(entry: $0, path: "/" + $0.name) }
        return VaultPage(items: items, next: nil)
    }

    func vaultVersions(_ surfaceId: String, _ entryId: String, pageCursor: String?) async throws -> VaultPage<VaultVersion> {
        VaultPage(items: (versions[entryId] ?? []).reversed(), next: nil)
    }

    func vaultVersion(_ surfaceId: String, _ entryId: String, number: Int?) async throws -> VaultVersion {
        guard let version = versions[entryId]?.first(where: { $0.number == number }) ?? (number == nil ? versions[entryId]?.last : nil) else {
            throw AgentClientError.status(404, code: "not_found", message: nil)
        }
        return version
    }

    func vaultActivity(_ surfaceId: String, _ entryId: String, folder: Bool, pageCursor: String?) async throws -> VaultPage<VaultActivity> { VaultPage(items: [], next: nil) }

    func createVaultEntry(_ surfaceId: String, id: String, parentId: String?, name: String, folder: Bool, uploadId: String?, mutationId: String) async throws -> VaultEntry {
        writes.append("create \(name)")
        let kind: VaultEntry.Kind = folder ? .folder : VaultEntry.kind(named: name)
        if cluster, kind == .artifact { throw AgentClientError.status(400, code: "invalid_request", message: "Vaults don't take apps.") }
        if let held = entries[id] { return held }
        guard !taken(name, in: parentId) else { throw AgentClientError.status(409, code: "name_taken", message: "Name taken") }
        var size: Int?
        if let uploadId {
            guard let staged = uploads.removeValue(forKey: uploadId) else { throw AgentClientError.status(404, code: "not_found", message: nil) }
            guard staged.upload.complete else { throw AgentClientError.status(409, code: "conflict", message: nil) }
            size = staged.bytes.count
        }
        let entry = VaultEntry(id: id, surfaceId: surfaceId, parentId: parentId, name: name, kind: kind, latestVersion: kind == .folder ? nil : 1, size: size,
                               createdAt: 2, updatedAt: 2, version: version())
        entries[id] = entry
        if kind != .folder { versions[id] = [VaultVersion(entryId: id, surfaceId: surfaceId, number: 1, size: size ?? 0, createdAt: 2)] }
        return entry
    }

    func updateVaultEntry(_ surfaceId: String, _ entryId: String, folder: Bool, name: String?, parent: VaultParent?, ifMatch: String, mutationId: String) async throws -> VaultEntry {
        writes.append("update \(entryId)")
        var entry = try check(entryId, ifMatch)
        let target = parent.map(\.id) ?? entry.parentId
        if let folder = parent?.id, entries[folder] == nil { throw AgentClientError.status(404, code: "not_found", message: nil) }
        guard !taken(name ?? entry.name, in: target, except: entryId) else { throw AgentClientError.status(409, code: "name_taken", message: "Name taken") }
        if let name { entry.name = name }
        entry.parentId = target
        entry.version = version()
        entries[entryId] = entry
        return entry
    }

    func deleteVaultEntry(_ surfaceId: String, _ entryId: String, folder: Bool, ifMatch: String, mutationId: String) async throws -> VaultEntry {
        writes.append("delete \(entryId)")
        var entry = try check(entryId, ifMatch)
        guard entry.deletedAt == nil else { return entry }
        entry.deletedAt = 9
        entry.version = version()
        entries[entryId] = entry
        return entry
    }

    func restoreVaultEntry(_ surfaceId: String, _ entryId: String, folder: Bool, parent: VaultParent?, name: String?, ifMatch: String, mutationId: String) async throws -> VaultEntry {
        writes.append("restore \(entryId)")
        var entry = try check(entryId, ifMatch)
        entry.deletedAt = nil
        if let parent { entry.parentId = parent.id }
        if let name { entry.name = name }
        entry.version = version()
        entries[entryId] = entry
        return entry
    }

    /// Answers made, by operation, replayed as the contract says.
    var operations: [String: (entry: VaultEntry, version: VaultVersion?)] = [:]
    /// The next new version is made but its answer never arrives.
    var losingAnswers = 0

    func losing(_ count: Int) { losingAnswers = count }
    /// Every new version holds what the newest already does, so none is made.
    var identical = false

    func unchanged() { identical = true }

    func createVaultVersion(_ surfaceId: String, _ entryId: String, uploadId: String?, fromVersion: Int?, operationId: String, ifMatch: String, mutationId: String) async throws -> (entry: VaultEntry, version: VaultVersion?) {
        writes.append("version \(entryId)")
        if let held = operations["\(entryId)/\(operationId)"], let entry = entries[entryId] { return (entry, held.version) }
        var entry = try check(entryId, ifMatch)
        if identical { return (entry, nil) }
        var size = entry.size ?? 0
        if let uploadId {
            guard let staged = uploads.removeValue(forKey: uploadId) else { throw AgentClientError.status(404, code: "not_found", message: nil) }
            size = staged.bytes.count
        }
        let number = (entry.latestVersion ?? 0) + 1
        let made = VaultVersion(entryId: entryId, surfaceId: surfaceId, number: number, size: size, restoredFrom: fromVersion, createdAt: 3)
        versions[entryId, default: []].append(made)
        entry.latestVersion = number
        entry.size = size
        entry.version = version()
        entries[entryId] = entry
        operations["\(entryId)/\(operationId)"] = (entry, made)
        if losingAnswers > 0 {
            losingAnswers -= 1
            throw URLError(.networkConnectionLost)
        }
        return (entry, made)
    }

    func pinVaultVersion(_ surfaceId: String, _ entryId: String, number: Int, pinned: Bool, mutationId: String) async throws -> VaultVersion {
        guard let index = versions[entryId]?.firstIndex(where: { $0.number == number }) else { throw AgentClientError.status(404, code: "not_found", message: nil) }
        versions[entryId]![index].pinned = pinned
        return versions[entryId]![index]
    }

    func vaultSettings(_ surfaceId: String) async throws -> VaultSettings { settings }

    func updateVaultSettings(_ surfaceId: String, retention: VaultRetention, mutationId: String) async throws -> VaultSettings {
        if retention.keepAllDays > 36_500 { throw AgentClientError.status(400, code: "invalid_request", message: "keepAllDays") }
        settings.retention = retention
        settings.version = version()
        return settings
    }

    func createVaultUpload(size: Int) async throws -> VaultUpload {
        ids += 1
        let upload = VaultUpload(id: "u\(ids)", size: size, received: 0, status: size == 0 ? "complete" : "receiving")
        uploads[upload.id] = (upload, Data())
        return upload
    }

    func vaultUpload(_ uploadId: String) async throws -> VaultUpload {
        guard let staged = uploads[uploadId] else { throw AgentClientError.status(404, code: "not_found", message: nil) }
        return staged.upload
    }

    func appendVaultUpload(_ uploadId: String, bytes: Data, start: Int, total: Int, sent: @escaping @Sendable (Int) -> Void) async throws -> VaultUpload {
        guard var staged = uploads[uploadId] else { throw AgentClientError.status(404, code: "not_found", message: nil) }
        guard start == staged.upload.received else { throw AgentClientError.status(409, code: "conflict", message: nil) }
        if dropAppends > 0 {
            dropAppends -= 1
            // Half arrived before the connection broke.
            staged.bytes.append(bytes.prefix(bytes.count / 2))
            staged.upload.received = staged.bytes.count
            uploads[uploadId] = staged
            throw URLError(.networkConnectionLost)
        }
        staged.bytes.append(bytes)
        staged.upload.received = staged.bytes.count
        staged.upload.status = staged.upload.received == staged.upload.size ? "complete" : "receiving"
        uploads[uploadId] = staged
        sent(bytes.count)
        return staged.upload
    }

    func discardVaultUpload(_ uploadId: String) async throws { uploads[uploadId] = nil }

    func teamUsers(_ ids: [String]) async throws -> [TeamUser] { ids.map { TeamUser(id: $0, name: "Person \($0)") } }
}

actor MemoryVaultKeep: VaultKeep {
    private(set) var values: [String: JSONValue] = [:]
    func read(_ key: String) async -> JSONValue? { values[key] }
    func write(_ key: String, _ value: JSONValue) async { values[key] = value }
}

final class VaultLibraryTests: XCTestCase {
    private let surfaceId = "s0000000000000000000000v"

    private final class Events: @unchecked Sendable {
        let stream: AsyncStream<Store.ConversationEvent>
        let continuation: AsyncStream<Store.ConversationEvent>.Continuation
        init() { (stream, continuation) = AsyncStream.makeStream(of: Store.ConversationEvent.self) }
        func send(_ event: JSONValue) { continuation.yield(.event(event)) }
    }

    private func library(_ server: FakeVaultServer, keep: MemoryVaultKeep = MemoryVaultKeep(), events: Events = Events()) -> VaultLibrary {
        VaultLibrary(routes: server, keep: keep, events: { events.stream }, now: { 5 })
    }

    private final class Watcher: @unchecked Sendable {
        private let lock = NSLock()
        private var latest = VaultFolderState()
        private(set) var count = 0
        var state: VaultFolderState { lock.withLock { latest } }
        func set(_ state: VaultFolderState) { lock.withLock { latest = state; count += 1 } }
        var names: [String] { state.entries.map(\.name).sorted() }
    }

    private func watch(_ library: VaultLibrary, folder: String? = nil) async -> Watcher {
        let watcher = Watcher()
        let stream = await library.states(surfaceId, folder: folder)
        Task { for await state in stream { watcher.set(state) } }
        return watcher
    }

    private func eventually(_ seconds: Double = 3, _ condition: @escaping () async -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + .seconds(seconds)
        while !(await condition()) {
            guard ContinuousClock.now < deadline else { return XCTFail("timed out", file: file, line: line) }
            try await Task.sleep(for: .milliseconds(10))
        }
    }

    func testAFolderIsReadAcrossItsPagesThenKeptForTheNextLaunch() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId)
        for (id, name) in [("e1", "a.txt"), ("e2", "b.txt"), ("e3", "c.txt"), ("e4", "Docs")] { await server.seed(id, name, kind: name == "Docs" ? .folder : .file) }
        await server.seed("e5", "inner.txt", parent: "e4")
        let keep = MemoryVaultKeep()
        let first = library(server, keep: keep)
        let watcher = await watch(first)
        try await eventually { watcher.state.status == .ready && !watcher.state.kept && watcher.names == ["Docs", "a.txt", "b.txt", "c.txt"] }
        try await eventually { await keep.values[VaultLibrary.resource(self.surfaceId, folder: nil)] != nil }

        // The next launch shows the kept folder while the computer can't be reached.
        await server.setAway(true)
        let next = await watch(library(server, keep: keep))
        try await eventually { next.state.status == .ready && next.state.kept && next.names == ["Docs", "a.txt", "b.txt", "c.txt"] }
    }

    func testEventsAlongTheVersionChainChangeOnlyWhatTheyName() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId)
        await server.seed("e1", "a.txt")
        await server.seed("f1", "Docs", kind: .folder)
        let events = Events()
        let library = library(server, events: events)
        let root = await watch(library)
        let docs = await watch(library, folder: "f1")
        try await eventually { root.names == ["Docs", "a.txt"] && !docs.state.kept }
        let listings = await server.listings

        events.send(await server.elsewhere("e1") { $0.name = "renamed.txt" })
        try await eventually { root.names == ["Docs", "renamed.txt"] }
        events.send(await server.elsewhere("e1") { $0.parentId = "f1" })
        try await eventually { root.names == ["Docs"] && docs.names == ["renamed.txt"] }
        events.send(await server.created("e2", "new.md", parent: "f1"))
        try await eventually { docs.names == ["new.md", "renamed.txt"] }
        let read = await server.listings
        XCTAssertEqual(read, listings, "events in the chain need no read")

        // A gap in the chain reads the entry, not the folder.
        _ = await server.elsewhere("e2") { $0.name = "skipped.md" }
        events.send(await server.elsewhere("e2") { $0.name = "final.md" })
        try await eventually { docs.names == ["final.md", "renamed.txt"] }

        // Trashing a folder hides it and marks what is inside it.
        events.send(await server.elsewhere("f1") { $0.deletedAt = 9 })
        try await eventually { root.names.isEmpty && docs.state.inTrash }
        events.send(.object(["type": .string("vault.folder.removed"), "payload": .object(["surfaceId": .string(surfaceId), "folderId": .string("f1")])]))
        try await eventually { docs.names.isEmpty }
    }

    func testAnEntryRestoredIntoAnOpenFolderIsReadAndShown() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId)
        await server.seed("e1", "gone.txt")
        _ = await server.elsewhere("e1") { $0.deletedAt = 9 }
        let events = Events()
        let library = library(server, events: events)
        let root = await watch(library)
        try await eventually { root.state.status == .ready && !root.state.kept }
        XCTAssertEqual(root.names, [])
        events.send(await server.elsewhere("e1") { $0.deletedAt = nil })
        try await eventually { root.names == ["gone.txt"] }
    }

    func testChangesReachTheComputerAndARefusalIsUndone() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId)
        await server.seed("e1", "a.txt")
        await server.seed("e2", "b.txt")
        let library = library(server)
        let root = await watch(library)
        try await eventually { root.names == ["a.txt", "b.txt"] && !root.state.kept }

        try await library.rename(surfaceId, "e1", to: "c.txt")
        try await eventually { root.names == ["b.txt", "c.txt"] }
        let renamed = await server.entries["e1"]?.name
        XCTAssertEqual(renamed, "c.txt")

        do {
            try await library.rename(surfaceId, "e1", to: "B.TXT")
            XCTFail("a taken name is refused")
        } catch AgentClientError.status(409, "name_taken", _) {}
        try await eventually { root.names == ["b.txt", "c.txt"] && root.state.waiting.isEmpty }

        try await library.delete(surfaceId, "e2")
        try await eventually { root.names == ["c.txt"] }
        let made = try await library.createFolder(surfaceId, parentId: nil, name: "Reports")
        try await eventually { root.names == ["Reports", "c.txt"] }
        try await library.move(surfaceId, "e1", to: .folder(made.id))
        try await eventually { root.names == ["Reports"] }
        let moved = await server.entries["e1"]?.parentId
        XCTAssertEqual(moved, made.id)
    }

    func testAStaleVersionIsReadAndTheChangeAppliedAgain() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId)
        await server.seed("e1", "a.txt")
        let library = library(server)
        let root = await watch(library)
        try await eventually { root.names == ["a.txt"] && !root.state.kept }
        // Someone else changes it, and no event reaches this phone.
        _ = await server.elsewhere("e1") { $0.updatedAt = 4 }
        try await library.rename(surfaceId, "e1", to: "mine.txt")
        let name = await server.entries["e1"]?.name
        XCTAssertEqual(name, "mine.txt")
    }

    func testAnUploadResumesFromWhatTheComputerHasAndMakesTheFile() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId)
        await server.dropping(1)
        let library = library(server)
        let root = await watch(library)
        try await eventually { root.state.status == .ready && !root.state.kept }
        let bytes = rangedFileBytes(count: VaultLibrary.chunk + 1000)
        let file = TestScratch.directory.appendingPathComponent("vault-upload-\(UUID().uuidString)")
        try bytes.write(to: file)
        await library.upload(surfaceId, parentId: nil, file: file, name: "big.bin")
        try await eventually { root.state.uploads.first?.name == "big.bin" || root.names == ["big.bin"] }
        try await eventually(10) { root.names == ["big.bin"] && root.state.uploads.isEmpty }
        let size = await server.entries.values.first { $0.name == "big.bin" }?.size
        XCTAssertEqual(size, bytes.count)
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path), "the library removes the file once the entry is made")
    }

    func testAFileHomesSearchOpensInAVaultNeverOpenedCanBeChanged() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId)
        await server.seed("f1", "Docs", kind: .folder)
        await server.seed("e1", "plan.md", parent: "f1")
        let library = library(server)
        // As Home opens a found file: read where it is, then its preview follows it.
        let place = try await library.location(surfaceId, "e1", folder: false)
        let events = await library.entryEvents(surfaceId, "e1", known: place.entry)
        defer { _ = events }
        try await library.rename(surfaceId, "e1", to: "roadmap.md")
        let name = await server.entries["e1"]?.name
        XCTAssertEqual(name, "roadmap.md")
    }

    /// Kept by a version that opened it as an app, or told by an event, a cluster's is a file.
    func testAClustersArtifactIsAFileFromWhatWasKeptAndFromEvents() async throws {
        for cluster in [true, false] {
            let expected: VaultEntry.Kind = cluster ? .bundle : .artifact
            let keep = MemoryVaultKeep()
            let kept = VaultEntry(id: "e1", surfaceId: surfaceId, parentId: nil, name: "launch.artifact", kind: .artifact, latestVersion: 1, version: "v000001")
            await keep.write(VaultLibrary.resource(surfaceId, folder: nil), .object(["entries": .array([kept.json])]))
            let away = FakeVaultServer(surfaceId: surfaceId, cluster: cluster)
            await away.setAway(true)
            let offline = await watch(library(away, keep: keep))
            try await eventually { offline.state.entries.map(\.kind) == [expected] }

            let server = FakeVaultServer(surfaceId: surfaceId, cluster: cluster)
            let events = Events()
            let live = library(server, events: events)
            defer { _ = live }
            let watcher = await watch(live)
            try await eventually { watcher.state.status == .ready && !watcher.state.kept }
            events.send(await server.created("e2", "site.artifact", kind: .artifact))
            try await eventually { watcher.state.entries.map(\.kind) == [expected] }
            events.send(await server.elsewhere("e2") { $0.name = "shop.artifact" })
            try await eventually { watcher.names == ["shop.artifact"] }
            XCTAssertEqual(watcher.state.entries.map(\.kind), [expected])
        }
    }

    /// The server's refusal of an app is a failed upload, not sent again until the person asks.
    func testARefusedArtifactUploadFailsAndIsNotRetried() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId, cluster: true)
        let library = library(server)
        let root = await watch(library)
        try await eventually { root.state.status == .ready && !root.state.kept }
        let file = TestScratch.directory.appendingPathComponent("vault-upload-\(UUID().uuidString)")
        try Data("zip".utf8).write(to: file)
        let id = await library.upload(surfaceId, parentId: nil, file: file, name: "launch.artifact")
        try await eventually { root.state.uploads.first?.phase == .failed("Vaults don't take apps.") }
        XCTAssertEqual(root.state.uploads.first?.shownName, "launch.artifact")
        try await Task.sleep(for: .milliseconds(300))
        let writes = await server.writes
        XCTAssertEqual(writes, ["create launch.artifact"])
        await library.cancelUpload(surfaceId, id)
        try await eventually { root.state.uploads.isEmpty }
        XCTAssertFalse(FileManager.default.fileExists(atPath: file.path))
    }

    func testAnUploadOverAFileMakesANewVersionOfIt() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId)
        await server.seed("e1", "notes.txt")
        let library = library(server)
        let root = await watch(library)
        try await eventually { root.names == ["notes.txt"] && !root.state.kept }
        let file = TestScratch.directory.appendingPathComponent("vault-upload-\(UUID().uuidString)")
        try Data("new words".utf8).write(to: file)
        await library.upload(surfaceId, parentId: nil, file: file, name: "notes.txt", replacing: "e1")
        try await eventually { root.state.uploads.isEmpty && root.state.entries.first?.latestVersion == 2 }
        XCTAssertEqual(root.names, ["notes.txt"])
        let writes = await server.writes
        XCTAssertEqual(writes, ["version e1"])
    }

    func testAVersionWhoseAnswerWasLostIsAskedForAgainAndMadeOnce() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId)
        await server.seed("e1", "notes.txt")
        await server.losing(1)
        let library = library(server)
        let root = await watch(library)
        try await eventually { root.names == ["notes.txt"] && !root.state.kept }
        let file = TestScratch.directory.appendingPathComponent("vault-upload-\(UUID().uuidString)")
        try Data("new words".utf8).write(to: file)
        let id = await library.upload(surfaceId, parentId: nil, file: file, name: "notes.txt", replacing: "e1")
        try await eventually { if case .failed = root.state.uploads.first?.phase { true } else { false } }
        await library.retryUpload(surfaceId, id)
        try await eventually { root.state.uploads.isEmpty && root.state.entries.first?.latestVersion == 2 }
        let (writes, made, operations) = (await server.writes, await server.versions["e1"]?.count, await server.operations.count)
        XCTAssertEqual(writes, ["version e1", "version e1"])
        XCTAssertEqual(made, 1, "the retry is the same operation, so no second version")
        XCTAssertEqual(operations, 1)
    }

    func testARestoreThatMakesNoVersionStillSucceeds() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId)
        await server.seed("e1", "notes.txt")
        await server.unchanged()
        let library = library(server)
        let root = await watch(library)
        try await eventually { root.names == ["notes.txt"] && !root.state.kept }
        let made = try await library.restoreVersion(surfaceId, "e1", number: 1)
        XCTAssertNil(made)
    }

    func testTheTrashListsItsItemsAndARestoreBringsOneBack() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId)
        await server.seed("e1", "a.txt")
        let library = library(server)
        let root = await watch(library)
        try await eventually { root.names == ["a.txt"] && !root.state.kept }
        try await library.delete(surfaceId, "e1")
        let trash = await library.trashStates(surfaceId)
        var iterator = trash.makeAsyncIterator()
        var state = await iterator.next()
        while state?.items.map(\.entry.name) != ["a.txt"] { state = await iterator.next() }
        let item = try XCTUnwrap(state?.items.first)
        try await library.restore(surfaceId, item)
        try await eventually { root.names == ["a.txt"] }
    }

    func testSettingsChangeAtOnceAndARefusedPolicyIsUndone() async throws {
        let server = FakeVaultServer(surfaceId: surfaceId)
        let library = library(server)
        let stream = await library.settingsStates(surfaceId)
        var iterator = stream.makeAsyncIterator()
        var state = await iterator.next()
        while state??.retention == nil { state = await iterator.next() }
        XCTAssertEqual(state??.retention.preset, .timeMachine)
        try await library.setRetention(surfaceId, VaultRetention.standard.applying(.lastTen))
        let kept = await server.settings.retention
        XCTAssertEqual(kept, VaultRetention(maxVersions: 10, keepAllDays: 0, thinning: [], trashDays: 30))
        var refused = kept
        refused.keepAllDays = 99_999
        do { try await library.setRetention(surfaceId, refused); XCTFail("refused") } catch {}
        let after = await server.settings.retention
        XCTAssertEqual(after.preset, .lastTen)
    }
}

final class VaultRulesTests: XCTestCase {
    private func entry(_ id: String, _ name: String, kind: VaultEntry.Kind = .file, size: Int = 0, updatedAt: Double = 0) -> VaultEntry {
        VaultEntry(id: id, surfaceId: "s", parentId: nil, name: name, kind: kind, size: size, updatedAt: updatedAt)
    }

    func testFoldersComeFirstInEverySort() {
        let entries = [entry("1", "b10.txt", size: 5, updatedAt: 3), entry("2", "B2.txt", size: 9, updatedAt: 1), entry("3", "Zeta", kind: .folder), entry("4", "alpha", kind: .folder, updatedAt: 9)]
        XCTAssertEqual(VaultSort(key: .name).sorted(entries).map(\.name), ["alpha", "Zeta", "B2.txt", "b10.txt"])
        XCTAssertEqual(VaultSort(key: .name, ascending: false).sorted(entries).map(\.name), ["Zeta", "alpha", "b10.txt", "B2.txt"])
        XCTAssertEqual(VaultSort(key: .updatedAt).sorted(entries).map(\.name), ["alpha", "Zeta", "b10.txt", "B2.txt"])
        XCTAssertEqual(VaultSort(key: .size).sorted(entries).map(\.name), ["alpha", "Zeta", "B2.txt", "b10.txt"])
    }

    func testAStoredPolicyShowsAsThePresetItMatches() {
        XCTAssertEqual(VaultRetention.standard.preset, .timeMachine)
        XCTAssertEqual(VaultRetention(keepAllDays: 0, thinning: [], trashDays: nil).preset, .keepEverything)
        XCTAssertEqual(VaultRetention(maxVersions: 10, keepAllDays: 0, thinning: [], trashDays: 7).preset, .lastTen)
        XCTAssertEqual(VaultRetention(maxVersions: 11, keepAllDays: 0, thinning: []).preset, .custom)
        let chosen = VaultRetention(maxVersions: 3, keepAllDays: 2, thinning: [], trashDays: 90).applying(.keepEverything)
        XCTAssertEqual(chosen, VaultRetention(keepAllDays: 0, thinning: [], trashDays: 90))
    }

    func testAPolicyIsSentWholeWithItsNulls() throws {
        let json = String(decoding: try JSONEncoder.sorted.encode(VaultRetention(keepAllDays: 0, thinning: [], trashDays: nil)), as: UTF8.self)
        XCTAssertEqual(json, #"{"keepAllDays":0,"maxAgeDays":null,"maxVersions":null,"thinning":[],"trashDays":null}"#)
    }

    func testACustomPolicyIsBroughtInsideTheLimits() {
        let edited = VaultRetention(maxVersions: 0, maxAgeDays: 0, keepAllDays: -3, thinning: [.init(afterDays: 30, everyDays: 0), .init(afterDays: 7, everyDays: 1), .init(afterDays: 30, everyDays: 9)], trashDays: 9_999)
        XCTAssertEqual(edited.normalized(), VaultRetention(maxVersions: 1, maxAgeDays: 1, keepAllDays: 0, thinning: [.init(afterDays: 7, everyDays: 1), .init(afterDays: 30, everyDays: 1)], trashDays: 3_650))
    }

    func testAVaultPageReachesOnlyItsVersionsFiles() throws {
        let files = BrowserFiles.vault(.daemon, surfaceId: "s1", entryId: "e1", version: 3)
        XCTAssertEqual(try BrowserPolicy.path(target: "/img/hero.png?x=1", files: files), "/v0/surfaces/vault/s1/files/e1/versions/3/artifact/img/hero.png?x=1")
        // No data bridge: `/api/…` is a file like any other.
        XCTAssertEqual(try BrowserPolicy.path(target: "/api/v1/kv", files: files), "/v0/surfaces/vault/s1/files/e1/versions/3/artifact/api/v1/kv")
        for target in ["/", "/../secret", "/a/%2e%2e/b", "//evil", "/a#b"] {
            XCTAssertThrowsError(try BrowserPolicy.path(target: target, files: files), target)
        }
        XCTAssertThrowsError(try BrowserPolicy.path(target: "/index.html", files: .vault(.daemon, surfaceId: "S!", entryId: "e1", version: 1)))
        let head = BrowserHTTPHead(line: "GET /index.html HTTP/1.1", fields: [("Host", "a.happy-artifact.invalid"), ("Authorization", "Bearer page")])
        let request = try head.filesRequest(files, credential: "device")
        XCTAssertEqual(request.line, "GET /v0/surfaces/vault/s1/files/e1/versions/3/artifact/index.html HTTP/1.1")
        XCTAssertEqual(request.value("Authorization"), "Bearer device")
    }

    func testAFileIsPreviewedByWhatItHolds() {
        XCTAssertEqual(VaultPreviewKind(mediaType: "image/png", name: "a.png", size: 9), .image)
        XCTAssertEqual(VaultPreviewKind(mediaType: "image/svg+xml", name: "a.svg", size: 9), .text(language: "xml"))
        XCTAssertEqual(VaultPreviewKind(mediaType: "video/mp4", name: "a.mp4", size: 9), .video)
        XCTAssertEqual(VaultPreviewKind(mediaType: "application/pdf", name: "a.pdf", size: 9), .pdf)
        XCTAssertEqual(VaultPreviewKind(mediaType: "text/markdown", name: "README.md", size: 9), .markdown)
        XCTAssertEqual(VaultPreviewKind(mediaType: "application/octet-stream", name: "main.swift", size: 9), .text(language: "swift"))
        XCTAssertEqual(VaultPreviewKind(mediaType: "text/plain", name: "notes.txt", size: 9), .text(language: "plaintext"))
        XCTAssertEqual(VaultPreviewKind(mediaType: "text/plain", name: "huge.log", size: VaultPreviewKind.textLimit + 1), .other)
        XCTAssertEqual(VaultPreviewKind(mediaType: "application/zip", name: "a.zip", size: 9), .other)
        XCTAssertEqual(VaultPreviewKind(VaultEntry(id: "e", surfaceId: "s", parentId: nil, name: "launch.artifact", kind: .artifact)), .app)
    }

    func testAFreeNameNumbersBeforeTheExtension() {
        XCTAssertEqual(VaultReducer.free("Report.pdf", among: ["report.PDF", "Report 2.pdf"]), "Report 3.pdf")
        XCTAssertEqual(VaultReducer.free("Notes", among: ["Other"]), "Notes")
        XCTAssertEqual(VaultReducer.free("Notes", among: ["notes"]), "Notes 2")
    }

    func testAFileNamedArtifactUploadsAsAnApp() {
        XCTAssertEqual(VaultEntry.kind(named: "launch.artifact"), .artifact)
        XCTAssertEqual(VaultEntry.kind(named: "Launch.ARTIFACT"), .artifact)
        XCTAssertEqual(VaultEntry.kind(named: "launch.zip"), .file)
        XCTAssertEqual(VaultEntry.kind(named: ".artifact"), .file)
    }

    func testAnAppShowsWithoutItsSuffixAndKeepsIt() {
        XCTAssertEqual(VaultEntry(id: "e", surfaceId: "s", parentId: nil, name: "launch.artifact", kind: .artifact).shownName, "launch")
        XCTAssertEqual(VaultEntry.shownName("Launch.ARTIFACT"), "Launch")
        XCTAssertEqual(VaultEntry.shownName("notes.txt"), "notes.txt")
        XCTAssertEqual(VaultEntry.shownName(".artifact"), ".artifact")
        XCTAssertEqual(VaultEntry.appName("launch again"), "launch again.artifact")
        XCTAssertEqual(VaultEntry.appName("launch.artifact"), "launch.artifact")
        XCTAssertEqual(VaultReducer.free("launch.artifact", among: ["launch.artifact"]), "launch 2.artifact")
    }

    /// A cluster's `.artifact` made before is a file: never the app, its
    /// whole name, its zip to save and no new version. A Happy Agent's stays an app.
    func testAClustersArtifactIsAFile() {
        let app = VaultEntry(id: "e", surfaceId: "s", parentId: nil, name: "launch.artifact", kind: .artifact)
        let file = app.onCluster
        XCTAssertEqual(VaultPreviewKind(file), .other)
        XCTAssertEqual(file.shownName, "launch.artifact")
        XCTAssertEqual(file.fileName, "launch.artifact.zip")
        XCTAssertFalse(file.takesVersions)
        XCTAssertTrue(app.takesVersions)
        XCTAssertEqual(app.fileName, "launch.artifact")
        let note = VaultEntry(id: "n", surfaceId: "s", parentId: nil, name: "a.txt", kind: .file)
        XCTAssertEqual(note.onCluster, note)
    }

    func testAVaultSurfaceWearsItsOwnGlyph() {
        XCTAssertEqual(Rows.surfaceGlyph("vault"), "vault")
    }

    func testAnEntryDecodesFromTheContractsExample() throws {
        let json = #"{"id":"e4k8m2q9w1e5r7y3u6i0o2p4","surfaceId":"s4k8m2q9w1e5r7y3u6i0o2p4","parentId":"f7k2m9q4w1e5t8y3u6i0o2p5","name":"summary.pdf","kind":"file","latestVersion":3,"size":48213,"sha256":"2c26","mediaType":"application/pdf","artifact":null,"createdAt":1755300000000,"createdBy":{"userId":"u1","agentId":null},"updatedAt":1755400000000,"updatedBy":{"userId":null,"agentId":"a9"},"deletedAt":null,"version":"01991f3a-5c1e-7000-8000-2f9a1b3c4d5e"}"#
        let entry = try JSONDecoder().decode(VaultEntry.self, from: Data(json.utf8))
        XCTAssertEqual(entry.kind, .file)
        XCTAssertEqual(entry.latestVersion, 3)
        XCTAssertEqual(entry.updatedBy, VaultActor(userId: nil, agentId: "a9"))
        let activity = try JSONDecoder().decode(VaultActivity.self, from: Data(#"{"id":"x","itemId":"e","kind":"moved","fromParentId":null,"toParentId":"f","fromName":"draft.pdf","toName":"summary.pdf","at":1,"actor":{"userId":"u","agentId":null},"source":"api"}"#.utf8))
        XCTAssertEqual(activity.kind, .moved(fromParentId: nil, toParentId: "f", fromName: "draft.pdf", toName: "summary.pdf"))
        let unknown = try JSONDecoder().decode(VaultActivity.self, from: Data(#"{"id":"x","itemId":"e","kind":"tagged","at":1,"actor":{"userId":null,"agentId":null},"source":"tool"}"#.utf8))
        XCTAssertEqual(unknown.kind, .other("tagged"))
        let version = try JSONDecoder().decode(VaultVersion.self, from: Data(#"{"fileId":"e","surfaceId":"s","number":3,"size":48213,"sha256":"2c26","artifact":null,"pinned":false,"restoredFrom":null,"createdAt":1,"actor":{"userId":null,"agentId":"a9"},"source":"tool"}"#.utf8))
        XCTAssertEqual(version.entryId, "e")
        let trash = try JSONDecoder().decode(VaultTrashItem.self, from: Data(#"{"item":\#(json),"path":"/Reports"}"#.utf8))
        XCTAssertEqual(trash.entry.name, "summary.pdf")
        let folder = try JSONDecoder().decode(VaultEntry.self, from: Data(#"{"id":"f","surfaceId":"s","parentId":null,"name":"Reports","kind":"folder","createdAt":1,"createdBy":{"userId":"u","agentId":null},"updatedAt":1,"updatedBy":{"userId":"u","agentId":null},"deletedAt":null,"version":"v"}"#.utf8))
        XCTAssertTrue(folder.isFolder)
    }
}

private extension JSONEncoder {
    static var sorted: JSONEncoder {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return encoder
    }
}
