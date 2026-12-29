import Foundation
import HappyWire

public enum DeviceLocationPermission: Equatable, Sendable {
    /// iOS would still ask; also what "Allow Once" goes back to.
    case undetermined
    /// While the app is in use, the most it is ever asked for.
    case granted
    case denied
    /// Screen Time or a device profile forbids it.
    case restricted
}

/// The OS's location service, as little of it as this needs: a permission
/// and one approximate reading at a time.
@MainActor
public protocol DeviceLocating: AnyObject {
    /// The person changed the permission.
    var changed: (@MainActor () -> Void)? { get set }
    func permission() async -> DeviceLocationPermission
    /// Shows the OS's prompt, where it still would.
    func request() async -> DeviceLocationPermission
    func reading() async -> DeviceFix?
}

/// The servers a location can go to.
@MainActor
public protocol DeviceLocationServers: AnyObject {
    /// The ones on this phone; nil until they are read from disk.
    var locationServers: Set<String>? { get }
    func withLocationClient<T: Sendable>(for id: String, _ body: @Sendable (AgentClient) async throws -> T) async throws -> T
}

/// "Share device location", a switch per server on this device, off until
/// the person turns it on, which is the only time the OS's prompt shows.
/// One approximate reading is taken as it is turned on, and one as the app
/// comes to the front when a server's last is over 15 minutes old: nothing
/// follows the device, and nothing runs in the background.
///
/// Turned off, or once the permission is gone (every switch goes off then,
/// and stays off when it comes back), each server that had it is told to
/// forget it: kept on disk and said again until it answers. Coordinates are
/// never written to disk.
@MainActor
public final class DeviceLocationSharing {
    /// Posted on the main thread when a switch moves.
    public static let changed = Notification.Name("DeviceLocationSharing.changed")
    public static let staleAfter: TimeInterval = 15 * 60

    private struct Kept: Codable, Equatable {
        /// The servers it is on for.
        var on: Set<String> = []
        /// The servers still to be told to forget it.
        var forgetting: Set<String> = []
        /// When each was last given a reading it kept.
        var sentAt: [String: Date] = [:]
    }

    private static let key = "happy.deviceLocation.v1"
    private let provider: any DeviceLocating
    private let environment: UserEnvironmentSource
    private let defaults: UserDefaults
    private let retry: Duration
    private let now: () -> Date
    private var kept: Kept {
        didSet { if kept != oldValue { defaults.set(try? JSONEncoder().encode(kept), forKey: Self.key) } }
    }

    weak var servers: (any DeviceLocationServers)?
    private var active = false
    /// Readings on their way, by server; in memory only.
    private var outgoing: [String: DeviceFix] = [:]
    /// One request at a time per server, so a forget never passes a report.
    private var delivering: [String: Task<Void, Never>] = [:]
    private var naps: [String: Task<Void, Never>] = [:]
    private var sweeping = false
    private var sweepAgain = false

    public init(provider: any DeviceLocating, environment: UserEnvironmentSource, defaults: UserDefaults = .standard,
                retry: Duration = .seconds(2), now: @escaping () -> Date = { Date() }) {
        self.provider = provider
        self.environment = environment
        self.defaults = defaults
        self.retry = retry
        self.now = now
        kept = defaults.data(forKey: Self.key).flatMap { try? JSONDecoder().decode(Kept.self, from: $0) } ?? Kept()
        provider.changed = { [weak self] in self?.sweep() }
    }

    public func isOn(_ id: String) -> Bool { kept.on.contains(id) }

    /// Turns it on for `id`, asking the OS if it has to. Anything but
    /// `.granted` leaves it off.
    public func turnOn(_ id: String) async -> DeviceLocationPermission {
        var permission = await provider.permission()
        if permission == .undetermined { permission = await provider.request() }
        guard permission == .granted else { return permission }
        guard servers?.locationServers?.contains(id) != false else { return permission }
        var next = kept
        next.on.insert(id)
        next.forgetting.remove(id)
        next.sentAt[id] = nil
        kept = next
        said()
        Task { await locate([id]) }
        return permission
    }

    public func turnOff(_ id: String) {
        guard isOn(id) else { return }
        forget([id])
    }

    /// The app came to the front, or left it.
    public func setActive(_ active: Bool) {
        self.active = active
        if active { sweep() } else { naps.values.forEach { $0.cancel() } }
    }

    func serversLoaded() { sweep() }

    /// `id` is leaving this phone: nothing more is kept or sent for it.
    /// What takes back what it was given, if it was given any.
    func leave(_ id: String) -> (@Sendable (AgentClient) async -> Void)? {
        let given = kept.on.contains(id) || kept.forgetting.contains(id)
        drop(id)
        guard given else { return nil }
        return { [environment] client in
            guard let deviceId = environment.deviceId() else { return }
            try? await client.deleteLocation(deviceId: deviceId)
        }
    }

    private func drop(_ id: String) {
        var next = kept
        next.on.remove(id)
        next.forgetting.remove(id)
        next.sentAt[id] = nil
        kept = next
        outgoing[id] = nil
    }

    private func forget(_ ids: Set<String>) {
        var next = kept
        next.on.subtract(ids)
        next.forgetting.formUnion(ids)
        for id in ids {
            next.sentAt[id] = nil
            outgoing[id] = nil
        }
        kept = next
        said()
        ids.forEach(deliver)
    }

    private func said() { NotificationCenter.default.post(name: Self.changed, object: nil) }

    /// Checks the permission, finishes what waits, and takes a reading if
    /// one is due. Never prompts.
    private func sweep() {
        guard active, let known = servers?.locationServers else { return }
        for id in kept.on.union(kept.forgetting) where !known.contains(id) { drop(id) }
        kept.forgetting.forEach(deliver)
        guard !kept.on.isEmpty else { return }
        guard !sweeping else { sweepAgain = true; return }
        sweeping = true
        Task {
            defer {
                sweeping = false
                if sweepAgain { sweepAgain = false; sweep() }
            }
            guard await provider.permission() == .granted else { return forget(kept.on) }
            guard active else { return }
            outgoing.keys.forEach(deliver)
            let due = kept.on.filter { id in
                outgoing[id] == nil && kept.sentAt[id].map { abs(now().timeIntervalSince($0)) > Self.staleAfter } != false
            }
            if !due.isEmpty { await locate(due) }
        }
    }

    private func locate(_ ids: Set<String>) async {
        guard let fix = await provider.reading() else { return }
        // Turned off while the reading was taken: it goes nowhere.
        for id in ids where isOn(id) {
            outgoing[id] = fix
            deliver(id)
        }
    }

    // MARK: Telling a server

    private enum Answer { case done, later, wait }

    private func deliver(_ id: String) {
        naps[id]?.cancel()
        guard active, servers?.locationServers != nil, delivering[id] == nil else { return }
        delivering[id] = Task {
            var failures = 0
            while active {
                let answer: Answer
                if kept.forgetting.contains(id) { answer = await sendForget(id) }
                else if isOn(id), let fix = outgoing[id] { answer = await send(fix, to: id) }
                else { break }
                switch answer {
                case .done: failures = 0
                // Nothing would change by asking again soon: the next time in front does.
                case .wait:
                    delivering[id] = nil
                    return
                case .later:
                    let wait = min(retry * (1 << min(failures, 8)), .seconds(300))
                    failures += 1
                    let nap = Task<Void, Never> { try? await Task.sleep(for: wait) }
                    naps[id] = nap
                    await nap.value
                    naps[id] = nil
                }
            }
            delivering[id] = nil
        }
    }

    private func sendForget(_ id: String) async -> Answer {
        guard let servers else { return .wait }
        do {
            try await servers.withLocationClient(for: id) { [environment] client in
                guard let deviceId = environment.deviceId() else { throw AgentClientError.invalidResponse }
                do { try await client.deleteLocation(deviceId: deviceId) }
                // No such route: a server that keeps no locations holds none.
                catch AgentClientError.status(404, _, _) {}
            }
            kept.forgetting.remove(id)
            return .done
        } catch AgentClientError.revoked {
            return .wait
        } catch { return .later }
    }

    private func send(_ fix: DeviceFix, to id: String) async -> Answer {
        guard let servers else { return .wait }
        let settled: Bool
        do {
            settled = try await servers.withLocationClient(for: id) { [environment] client in
                guard try await client.servesUserLocation(), let deviceId = environment.deviceId() else { return false }
                let answer: UserLocation.Mine
                do { answer = try await client.putLocation(fix, deviceId: deviceId) }
                catch AgentClientError.status(404, _, _) {
                    // The device is unknown there until it reports itself.
                    try await client.reportEnvironment(environment.current(), deviceId: deviceId, again: true)
                    answer = try await client.putLocation(fix, deviceId: deviceId)
                }
                // One older than the last forget is taken and not kept.
                return answer.locatedDevices.contains(deviceId)
            }
        } catch AgentClientError.revoked {
            return .wait
        } catch AgentClientError.status(let status, _, _) where (400..<500).contains(status) && status != 408 && status != 429 {
            settled = false
        } catch { return .later }
        if outgoing[id] == fix { outgoing[id] = nil }
        if settled, isOn(id) { kept.sentAt[id] = now() }
        return .done
    }
}
