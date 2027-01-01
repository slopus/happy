#if canImport(UIKit)
import Foundation
import HappyCore
import HappyWire

/// What an `@` or `#` offers besides people, for every composer alike:
/// the home's bots, tasks, projects' conversations and automata, the
/// artifact catalog, the Spaces the person joined, their Surfaces, the
/// server's computers and repositories and the
/// channels (`Mentions.Places`). Followed only while a palette is open:
/// what arrives then (the home's first read after a launch, the catalog,
/// the Spaces, the public channels) shows at once, and anything not yet
/// read is read the way its own screen reads it.
@MainActor
final class MentionPlacesFeed {
    private let session: Session
    /// The conversation the draft is written in, never offered to itself.
    var current: String?
    private var watches: [Watch] = []
    private var reading: Task<Void, Never>?
    private var artifacts: [ArtifactSummary] = []
    private var channels: [MessagingWire.Channel] = []
    /// The places changed.
    var onChange: ((Mentions.Places) -> Void)?

    init(session: Session) {
        self.session = session
    }

    /// An `@` or `#` started: follow what the places are made of, and read
    /// what isn't there yet.
    func start() {
        guard watches.isEmpty else { return }
        watches = [
            session.watch { [weak self] _ in self?.changed() },
            session.watchHome { [weak self] _ in self?.changed() },
        ]
        let (engine, client, store, cloud) = (session.engine, session.client, session.store, session.isCloud)
        let spaces = session.mentionSpaces
        let compute = session.snapshot.references.writesComputeLinks
        reading = Task { [weak self] in
            await withTaskGroup(of: Void.self) { group in
                group.addTask {
                    // The Artifacts screen's read, when the engine hasn't made one.
                    if await !engine.artifacts.current.loaded { await engine.artifacts.refresh() }
                    let items = await engine.artifacts.current.items
                    await MainActor.run { self?.artifacts = items; self?.changed() }
                }
                group.addTask {
                    // Home's Spaces search: the ones joined, read again after a minute.
                    guard spaces.map({ Date().timeIntervalSince($0.read) > 60 }) ?? true,
                          let page = try? await client.spaceApps(query: "", joined: true) else { return }
                    await MainActor.run {
                        self?.session.mentionSpaces = (Date(), page.spaces.filter { HappyLink.isInstanceID($0.id) })
                        self?.changed()
                    }
                }
                if compute {
                    // They come with the references (`session.watch`).
                    group.addTask { await store.read(Set(ServerList.allCases), olderThan: .seconds(60)) }
                }
                if cloud {
                    group.addTask {
                        await engine.messaging.readPublic()
                        let channels = MessagingRules.mentionable(await engine.messaging.current)
                        await MainActor.run { self?.channels = channels; self?.changed() }
                    }
                }
            }
        }
        changed()
    }

    /// The palette closed: nothing is followed until the next `@` or `#`.
    func stop() {
        watches.forEach { $0.invalidate() }
        watches = []
        reading?.cancel()
        reading = nil
    }

    private func changed() {
        guard !watches.isEmpty else { return }
        let home = session.home
        // The account's home and the computer's sidebar: whichever holds the rows.
        let rows = home.allRows + session.snapshot.allRows
        let automata = home.automataListed ?? Array(home.automata.values)
        onChange?(Mentions.Places(rows: rows, references: session.snapshot.references, automata: automata, artifacts: artifacts,
                                  spaces: session.mentionSpaces?.spaces ?? [], channels: channels, current: current))
    }
}
#endif
