import Foundation
import HappyWire

/// This phone, as a registration names it.
public struct ClientToolDevice: Equatable, Sendable {
    /// The one `PUT /v0/environment` and sends name.
    public var id: String
    public var kind: UserEnvironment.DeviceKind
    public var name: String?
    public var appVersion: String?

    public init(id: String, kind: UserEnvironment.DeviceKind, name: String? = nil, appVersion: String? = nil) {
        self.id = id
        self.kind = kind
        self.name = name
        self.appVersion = appVersion
    }
}

/// One server's client tools: tells it what this app offers over its event
/// stream, and answers the calls it routes here. `SyncEngine` says when the
/// stream opens, closes and brings a frame, whether the server has the
/// capability, and when the app goes to the back; the app attaches the
/// screens that act (`ClientToolHost`) to the server on screen.
///
/// Nothing is offered without all of them, so a server just switched away
/// from, whose stream lingers, and a phone in the background, whose stream
/// is held a few seconds, have an empty list. One PUT at a time, so the
/// server applies them in order.
public actor ClientToolsStore {
    /// This process, as every server knows it: made at launch, never kept.
    public static let processClientId = UUID().uuidString

    /// What was last said on this stream.
    private enum Said: Equatable { case nothing, unknown, registered(ClientToolRegistration) }

    /// A call this process has heard of. Its ID is remembered for the life
    /// of the process, so none ever acts twice.
    private enum Call {
        case open(Task<Void, Never>)
        /// Answered, and kept to be said again if the answer was lost.
        case answered(ClientToolOutcome, sending: Bool)
        /// Cancelled, expired or long answered.
        case over
    }

    private enum Reply { case taken, over, lost }

    static let mostKeptAnswers = 64

    private let routes: any ClientToolRoutes
    private let clientId: String
    private let connection: String
    private let permissions: ClientToolPermissions
    private let refresh: Duration
    private let retry: Duration
    /// How long an answer is tried for before it waits to be asked for.
    private let patience: Duration
    /// A call its stream brings later than this waited unread, as in an app
    /// that was suspended: it may be long over, so the server is asked.
    private let fresh: Duration

    private weak var host: (any ClientToolHost)?
    private var device: (@Sendable () -> ClientToolDevice?)?
    private var scope = ClientToolScope()
    private var served = false
    private var foreground = true
    private var streamId: String?
    /// The server's clock, in milliseconds, at a moment here.
    private var serverTime: (at: Double, since: ContinuousClock.Instant)?

    private var said = Said.nothing
    private var lastSaid: ContinuousClock.Instant?
    /// The list this stream's server would not have: not said again before
    /// the next tick, though a changed one is.
    private var refused: ClientToolRegistration?
    private var retryAt: ContinuousClock.Instant?
    private var failures = 0
    /// The next registration is for the calls it is answered with, though
    /// the server holds the list already.
    private var asksForCalls = false
    /// The last answer took long enough to have waited unread, as a frame can.
    private var answeredLate = false
    private var pump: Task<Void, Never>?
    private var pumpID: UUID?
    private var nap: Task<Void, Never>?

    private var calls: [String: Call] = [:]
    /// Oldest first, the calls whose answers are kept.
    private var answered: [String] = []

    public init(routes: any ClientToolRoutes, connection: String, clientId: String = ClientToolsStore.processClientId, permissions: ClientToolPermissions = .shared,
                refresh: Duration = .seconds(60), retry: Duration = .seconds(2), patience: Duration = .seconds(10), fresh: Duration = .seconds(3)) {
        self.routes = routes
        self.connection = connection
        self.clientId = clientId
        self.permissions = permissions
        self.refresh = refresh
        self.retry = retry
        self.patience = patience
        self.fresh = fresh
    }

    // MARK: The app

    /// The screens showing this server can act now. `device` is read off
    /// the main thread, at each registration.
    public func attach(_ host: any ClientToolHost, scope: ClientToolScope, device: @escaping @Sendable () -> ClientToolDevice?) {
        self.host = host
        self.scope = scope
        self.device = device
        wake()
    }

    /// `host`'s screens are gone; another's, attached meanwhile, stay.
    public func detach(_ host: any ClientToolHost) {
        guard self.host === host || self.host == nil else { return }
        self.host = nil
        wake()
    }

    /// The app can do other things than before.
    public func update(_ scope: ClientToolScope, for host: any ClientToolHost) {
        guard self.host === host, scope != self.scope else { return }
        self.scope = scope
        wake()
    }

    // MARK: The engine

    /// Whether the server's health has the capability.
    public func serve(_ served: Bool) {
        guard served != self.served else { return }
        self.served = served
        wake()
    }

    /// The `hello` frame.
    public func opened(_ hello: JSONValue) {
        guard let id = hello["streamId"]?.stringValue, id != streamId else { return }
        retire()
        streamId = id
        serverTime = nil
        if let time = hello["connectedAt"]?.numberValue { heardTime(time) }
        forgetSaid()
        wake()
    }

    /// The stream ended, and its registration with it. The calls go on:
    /// they are answered over requests of their own, and those still open
    /// are listed to the next stream.
    public func closed() {
        retire()
        streamId = nil
        forgetSaid()
    }

    /// The app came to the front or went away. A held stream can come back
    /// without another `hello`: its tools are registered again, and what
    /// was asked of it meanwhile is heard from the server.
    public func setForeground(_ active: Bool) {
        guard foreground != active else { return }
        foreground = active
        asksForCalls = active
        wake()
    }

    public func stop() {
        closed()
        host = nil
        for (id, call) in calls { if case .open(let task) = call { task.cancel(); calls[id] = .over } }
    }

    /// A frame for this client. It returns at once; the call runs beside the stream.
    public func frame(_ event: String, data: String) {
        guard let json = try? JSONValue.decode(Data(data.utf8)) else { return }
        switch event {
        case ClientToolWire.callEvent:
            guard let body = json["call"], let call = ClientToolCall(body) else { return }
            if age(body["createdAt"]?.numberValue) > fresh { askForCalls() } else { take(call) }
        case ClientToolWire.cancelEvent:
            if let id = json["callId"]?.stringValue { end(id) }
        default: break
        }
    }

    // MARK: Registering

    private var canAct: Bool { foreground && host != nil }
    /// Whether the screens a call began on are still the ones in front.
    private func acts(_ host: any ClientToolHost) -> Bool { foreground && self.host === host }

    private func forgetSaid() {
        said = .nothing
        lastSaid = nil
        refused = nil
        retryAt = nil
        failures = 0
    }

    private func retire() {
        pump?.cancel(); pump = nil; pumpID = nil
        nap?.cancel(); nap = nil
    }

    private func wake() {
        nap?.cancel()
        guard pump == nil, streamId != nil, served else { return }
        let id = UUID()
        pumpID = id
        pump = Task { await self.run(id) }
    }

    /// What the server should hold now; nil when it holds nothing and
    /// should go on holding nothing.
    private func wanted() -> ClientToolRegistration? {
        guard let device = device?() else { return nil }
        if !canAct {
            switch said {
            case .nothing: return nil
            case .registered(let held) where held.tools.isEmpty: return nil
            default: break
            }
        }
        return ClientToolRegistration(clientId: clientId, deviceId: device.id, deviceKind: device.kind.rawValue,
                                      name: device.name.flatMap(UserEnvironment.name), appVersion: device.appVersion.flatMap(UserEnvironment.name),
                                      active: canAct, tools: canAct ? ClientTools.offered(scope).map { $0.json(scope) } : [])
    }

    private func run(_ id: UUID) async {
        defer { if pumpID == id { pump = nil; pumpID = nil } }
        while pumpID == id, served, let stream = streamId, let wanted = wanted() {
            let now = ContinuousClock.now
            let due = said == .registered(wanted) && !asksForCalls ? (lastSaid ?? now) + refresh : now
            if refused != nil, refused != wanted { refused = nil; retryAt = nil }
            let next = max(due, retryAt ?? due)
            if next > now {
                await rest(until: next)
                continue
            }
            let before = said, listed = Set(calls.keys)
            // It may be applied though its answer never comes.
            said = .unknown
            asksForCalls = false
            let asked = ContinuousClock.now
            do {
                let open = try await routes.registerClientTools(streamId: stream, wanted)
                guard pumpID == id else { return }
                said = .registered(wanted)
                lastSaid = .now
                refused = nil
                retryAt = nil
                failures = 0
                // A cancel can be lost with its stream: one that was open
                // before this was asked, and is not listed, is over.
                let ids = Set(open.map(\.id))
                for id in listed where !ids.contains(id) && isOpen(id) { end(id) }
                let waited = asked.duration(to: .now)
                // Late once, it is asked again; always late, that is how
                // slow the server is, and the calls have that much less left.
                answeredLate = waited > fresh && !answeredLate
                if answeredLate, !open.isEmpty { asksForCalls = true } else { open.forEach { take($0.after(waited)) } }
            } catch let error as AgentClientError where (400..<500).contains(error.status ?? 0) {
                // A stream it doesn't know, too many clients, a list it
                // won't have: asking again soon changes nothing.
                guard pumpID == id else { return }
                said = error.status == 404 ? .nothing : before
                refused = wanted
                retryAt = .now + refresh
                failures = 0
            } catch {
                guard pumpID == id else { return }
                retryAt = .now + min(refresh, retry * (1 << min(failures, 5)))
                failures += 1
            }
        }
    }

    /// Until `instant`, or until something changes (`wake`).
    private func rest(until instant: ContinuousClock.Instant) async {
        let nap = Task<Void, Never> { try? await Task.sleep(until: instant, clock: .continuous) }
        self.nap = nap
        await withTaskCancellationHandler { await nap.value } onCancel: { nap.cancel() }
        if self.nap == nap { self.nap = nil }
    }

    // MARK: Calls

    /// A call from a frame or a registration's answer, begun at once. One
    /// heard before is left alone, but for its answer: listed again, that
    /// was lost.
    private func take(_ call: ClientToolCall) {
        switch calls[call.id] {
        case nil:
            guard (call.confirm ? call.confirmTime : call.timeout) > .zero else { return calls[call.id] = .over }
            calls[call.id] = .open(Task(priority: .userInitiated) { await self.perform(call) })
        case .answered(let outcome, sending: false):
            calls[call.id] = .answered(outcome, sending: true)
            Task { await self.send(outcome, for: call.id) }
        case .answered, .open, .over: break
        }
    }

    /// The server is done with it, whatever was going on: a prompt goes
    /// away, an act stops where it can. One not heard of yet never starts.
    private func end(_ id: String) {
        if case .open(let task) = calls[id] { task.cancel() }
        calls[id] = .over
        answered.removeAll { $0 == id }
    }

    private func isOpen(_ id: String) -> Bool {
        if case .open = calls[id] { return !Task.isCancelled }
        return false
    }

    /// How long ago the server made a call its stream brings now. Told by
    /// the server's clock alone, read off the `hello` and every call: the
    /// phone's says only how much time went by since.
    private func age(_ createdAt: Double?) -> Duration {
        guard let createdAt else { return .zero }
        heardTime(createdAt)
        guard let serverTime else { return .zero }
        return .milliseconds(max(0, serverTime.at + serverTime.since.duration(to: .now).milliseconds - createdAt))
    }

    /// The server's clock said `time` before this moment: the latest
    /// reading it allows is the closest to the truth.
    private func heardTime(_ time: Double) {
        if let known = serverTime, known.at + known.since.duration(to: .now).milliseconds >= time { return }
        serverTime = (time, .now)
    }

    /// Asks the server for the calls still open, with the next registration.
    private func askForCalls() {
        asksForCalls = true
        wake()
    }

    private func perform(_ call: ClientToolCall) async {
        // The time it was given runs from its arrival: the person's to
        // answer, or the act's own.
        var expiry = expire(call.id, after: call.confirm ? call.confirmTime : call.timeout)
        defer { expiry.cancel() }
        guard let tool = ClientTools.offered(scope).first(where: { $0.name == call.tool }) else {
            return await answer(.failed("This app does not offer \(call.tool) now."), call.id)
        }
        let details: [ClientToolDetail]
        do { details = try tool.details(call.arguments) } catch { return await answer(.failed(Self.words(error)), call.id) }
        guard canAct, let host else { return await answer(.failed(ClientToolError.away.message), call.id) }

        if call.confirm {
            if !(call.attended && permissions.allows(tool.name, on: connection)) {
                let prompt = ClientToolPrompt(callId: call.id, connection: connection, tool: tool.name, question: tool.question(), note: tool.note?(),
                                              agentId: call.agentId, attended: call.attended, details: details)
                let choice = await host.confirm(prompt)
                guard isOpen(call.id) else { return }
                switch choice {
                case .allowOnce: break
                case .alwaysAllow: if call.attended { permissions.allow(tool.name, on: connection) }
                case .deny: return await answer(.denied, call.id)
                case nil: return await answer(.failed(ClientToolError.away.message), call.id)
                }
                guard acts(host) else { return await answer(.failed(ClientToolError.away.message), call.id) }
            }
            expiry.cancel()
            expiry = expire(call.id, after: call.timeout)
            sayRunning(call.id)
        }

        guard isOpen(call.id) else { return }
        let outcome: ClientToolOutcome
        do { outcome = .completed(try await tool.run(call.arguments, host)) } catch { outcome = .failed(Self.words(error)) }
        guard isOpen(call.id) else { return }
        await answer(outcome, call.id)
    }

    private static func words(_ error: any Error) -> String { (error as? ClientToolError)?.message ?? "It failed in the app." }

    /// The server's own time runs too and says so; this is for one whose
    /// `client_tool.cancel` never came.
    private func expire(_ id: String, after time: Duration) -> Task<Void, Never> {
        Task { [weak self] in
            guard (try? await Task.sleep(for: time)) != nil else { return }
            await self?.stopped(id)
        }
    }

    /// Tells the server the person allowed it, once, beside the act and
    /// never before it: lost, the server only waits less long.
    private func sayRunning(_ id: String) {
        Task.detached(priority: .userInitiated) { [routes, clientId, weak self] in
            do { try await routes.reportClientTool(id, clientId: clientId, status: .running) } catch let error as AgentClientError where error.status == 409 {
                // Stopped or timed out meanwhile: as its cancel.
                await self?.stopped(id)
            } catch {}
        }
    }

    private func stopped(_ id: String) {
        if case .open = calls[id] { end(id) }
    }

    private func answer(_ outcome: ClientToolOutcome, _ id: String) async {
        calls[id] = .answered(outcome, sending: true)
        answered.append(id)
        if answered.count > Self.mostKeptAnswers { calls[answered.removeFirst()] = .over }
        await send(outcome, for: id)
    }

    private func send(_ outcome: ClientToolOutcome, for id: String) async {
        let reply = await persist { [routes, clientId] in try await routes.finishClientTool(id, clientId: clientId, outcome: outcome) }
        // Kept even when taken: it is said again only if the server lists the call again.
        guard case .answered = calls[id] else { return }
        if case .over = reply { end(id) } else { calls[id] = .answered(outcome, sending: false) }
    }

    /// Repeating a result is harmless, so a lost one goes again.
    private func persist(_ body: @Sendable () async throws -> Void) async -> Reply {
        let deadline = ContinuousClock.now + patience
        var wait = min(retry, .milliseconds(500))
        while !Task.isCancelled {
            do { try await body(); return .taken } catch let error as AgentClientError where (400..<500).contains(error.status ?? 0) && error.status != 429 {
                return .over
            } catch {
                guard ContinuousClock.now + wait < deadline, (try? await Task.sleep(for: wait)) != nil else { return .lost }
                wait = wait * 2
            }
        }
        return .lost
    }
}
