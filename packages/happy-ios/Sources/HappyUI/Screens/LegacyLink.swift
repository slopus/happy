#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import UIKit

/// A Happy account's link as its headers show it: one per signed-in
/// `AccountSession`, read by its home's title and its chats' subtitles
/// alike. It is the one reader of the session's socket status and catch-up
/// streams, and of the network path, and works the header's state out of
/// them (`headerState`), debounced by its `LinkIndicator`.
@MainActor
final class LegacyLink {
    private static var links: [ObjectIdentifier: LegacyLink] = [:]

    /// The account's link, made the first time a screen asks.
    static func link(for session: AccountSession) -> LegacyLink {
        // A session signed out or switched away from is let go of here.
        links = links.filter { $0.value.session != nil }
        let key = ObjectIdentifier(session)
        if let existing = links[key] { return existing }
        let link = LegacyLink(session: session)
        links[key] = link
        return link
    }

    private weak var session: AccountSession?
    let indicator: LinkIndicator
    private var networkWatch: NetworkPathWatch?
    private var following: [Task<Void, Never>] = []

    /// The socket's status, as it last said.
    private(set) var status: RealtimeStatus = HomeConnectionStatus.initial
    /// A connect's catch-up is still landing.
    private(set) var catchingUp = false
    /// Whether the phone has a way out at all (`NetworkPath`).
    private(set) var network = NetworkPath.shared.isSatisfied
    /// What the network check found while the socket is down
    /// (`Connectivity`); nil while it is up or nothing was found.
    private(set) var problem: ConnectivityProblem?
    private var diagnosing: Task<Void, Never>?
    /// When the socket last went down; nil while it is connected.
    private var awaySince: Date?

    private init(session: AccountSession) {
        self.session = session
        indicator = LinkIndicator(wanted: Self.headerState(status: status, catchingUp: catchingUp, network: network))
        networkWatch = NetworkPath.shared.watch { [weak self] satisfied in
            MainActor.assumeIsolated { self?.receive(network: satisfied) }
        }
        // Both streams end when the session stops.
        let statusUpdates = session.statusUpdates
        let catchUpUpdates = session.catchUpUpdates
        following = [
            Task { [weak self] in
                for await status in statusUpdates { self?.receive(status: status) }
            },
            Task { [weak self] in
                for await catchingUp in catchUpUpdates { self?.receive(catchingUp: catchingUp) }
            },
        ]
    }

    deinit {
        for task in following { task.cancel() }
        diagnosing?.cancel()
    }

    /// The socket retries for as long as the account is signed in, so a
    /// socket that is down is one on its way back: "connecting…".
    static func headerState(status: RealtimeStatus, catchingUp: Bool, network: Bool, problem: ConnectivityProblem? = nil) -> LinkState {
        if !network { return .waitingForNetwork }
        guard status == .connected else { return .away(problem) }
        return catchingUp ? .syncing : .online
    }

    var headerState: LinkState { Self.headerState(status: status, catchingUp: catchingUp, network: network, problem: problem) }

    /// The socket failed: once it has stayed down `Connectivity.checkAfter`,
    /// the network is checked, again on each failed try once the last check
    /// has aged (`Connectivity.freshFor`). An ordinary reconnect is back
    /// before then and says only "connecting…". What a check found stands
    /// through the next try, until the socket connects.
    private func diagnose() {
        switch status {
        case .connected:
            diagnosing?.cancel(); diagnosing = nil
            if problem != nil { problem = nil }
            awaySince = nil
            HappyCore.Connectivity.shared.connected()
        case .error, .disconnected:
            let since = awaySince ?? .now
            awaySince = since
            guard network, diagnosing == nil else { return }
            diagnosing = Task { [weak self] in
                let delay = HappyCore.Connectivity.checkDelay(awaySince: since, now: .now)
                if delay > 0 { try? await Task.sleep(for: .seconds(delay)) }
                guard !Task.isCancelled, let status = self?.status, status != .connected else { return }
                let found = await HappyCore.Connectivity.shared.diagnose()
                guard let self, !Task.isCancelled else { return }
                diagnosing = nil
                guard status != .connected, found != problem else { return }
                problem = found
                indicator.want(headerState)
            }
        case .connecting:
            break
        }
    }

    /// The socket down, or no network at all, is the relay out of reach.
    private func report() {
        guard let session else { return }
        Analytics.shared.relayLinkChanged(session, down: !network || status != .connected, network: network)
    }

    /// What headers show of the link, now and on every change.
    func watch(_ watch: @escaping (LinkState) -> Void) -> Watch {
        indicator.watch(watch)
    }

    // The sources, and the doors tests come in by.

    func receive(status: RealtimeStatus) {
        self.status = status
        diagnose()
        indicator.want(headerState)
        report()
    }

    func receive(catchingUp: Bool) {
        self.catchingUp = catchingUp
        indicator.want(headerState)
    }

    func receive(network: Bool) {
        self.network = network
        // Another way out is checked afresh on the next failed try.
        problem = nil
        diagnosing?.cancel(); diagnosing = nil
        indicator.want(headerState)
        report()
    }
}
#endif
