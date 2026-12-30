import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import HappyWire

/// The ordinary API and event reader of one Cloud account. URLSession
/// can race HTTP/3 against TCP and negotiate HTTP/2 or HTTP/1.1.
/// Browser, upgrade and CONNECT callers still own a raw byte stream.
final class CloudHTTPPool: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    /// Only the silence probe opts in. A stalled HTTP/2 connection can
    /// otherwise hold both the existing stream and its challenger.
    @TaskLocal static var freshConnection = false

    private let origin: AgentOrigin
    private let configuration: URLSessionConfiguration
    private let lock = NSLock()
    private var session: URLSession?
    /// When `session` last brought anything, or was made.
    private var heard = ContinuousClock.now
    private let quiet: Duration
    private var closed = false
    // Task identifiers are local to a session. A category reset can leave
    // requests from a previous session draining beside the new one.
    private var active: [ObjectIdentifier: Exchange] = [:]

    /// A connection quiet for this long, longer than an open event
    /// stream's heartbeats, may have died with the app's suspension
    /// without a word. HTTP/2 would send every request after it the same
    /// way, each to its deadline.
    static let quiet = AgentClient.EventLiveness.cloud.probeAfter ?? .seconds(20)

    init(origin: AgentOrigin, configuration: URLSessionConfiguration = CloudHTTPPool.configuration(), quiet: Duration = CloudHTTPPool.quiet) {
        self.origin = origin
        self.quiet = quiet
        self.configuration = configuration
    }

    static func configuration() -> URLSessionConfiguration {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCredentialStorage = nil
        #if !canImport(FoundationNetworking)
        configuration.waitsForConnectivity = false
        if #available(iOS 26, macOS 26, *) { configuration.enablesEarlyData = false }
        #endif
        // The task's own deadline applies to a whole request or just the
        // stream head. Afterwards the event reader owns heartbeat expiry.
        configuration.timeoutIntervalForRequest = 24 * 60 * 60
        configuration.timeoutIntervalForResource = 365 * 24 * 60 * 60
        return configuration
    }

    /// Leave file transfers (uploads, recordings, anything with progress)
    /// alone. A picture is pooled: a screen of them is many small reads,
    /// and a connection each is a handshake each. Only pool writes that may
    /// be repeated: to the message route, with a stable message ID, and what
    /// a client tool answers, which an agent waits for and a connection of
    /// its own would hold up. Never retry a failed write here or fall back
    /// after starting it.
    static func eligible(method: String, path: String, category: RequestCategory, body: Data?, progress: Bool) -> Bool {
        guard category == .query || category == .picture, !progress, path.hasPrefix("/v0/") else { return false }
        let route = path.prefix { $0 != "?" }
        guard !route.split(separator: "/").contains("proxy"), route != "/v0/events/stream" else { return false }
        if method == "GET" { return body == nil }
        guard category == .query, body != nil else { return false }
        return HTTPTransportTiming.Route(method: method, path: path) == .send || (method == "POST" && route.hasPrefix("/v0/client-tools/calls/"))
    }

    /// How long a picture's read may bring nothing before it is given up
    /// on: it holds a place in the queue (`PictureQueue`).
    static let pictureSilence: TimeInterval = 30

    private static let allowedHeaders: Set<String> = ["content-type", "if-match", "if-none-match", "last-event-id", "range", "x-happy-image-refs", "x-happy-client-id"]

    func makeRequest(method: String, path: String, credential: String, body: Data?, headers: [String: String], stream: Bool) throws -> URLRequest {
        // Concatenate only origin-form targets. Never let relative URL
        // resolution replace the origin, normalize a path or drop a fragment.
        guard path.hasPrefix("/v0/"), !path.contains("#"), !path.contains("\\"),
              let url = URL(string: origin.value + path), url.absoluteString == origin.value + path,
              path.prefix(while: { $0 != "?" }).split(separator: "/").allSatisfy({
                  guard let part = $0.removingPercentEncoding else { return false }
                  return part != "." && part != ".."
              }),
              credential.utf8.allSatisfy({ $0 >= 32 && $0 < 127 }),
              Set(headers.keys.map { $0.lowercased() }).count == headers.count,
              headers.allSatisfy({ Self.allowedHeaders.contains($0.key.lowercased()) && $0.value.utf8.allSatisfy { $0 >= 32 && $0 < 127 } })
        else { throw PairingError.invalidResponse }
        var request = NetworkSession.request(for: url)
        request.cachePolicy = .reloadIgnoringLocalCacheData
        request.timeoutInterval = configuration.timeoutIntervalForRequest
        request.httpMethod = method
        request.httpShouldHandleCookies = false
        request.httpBody = body
        request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
        request.setValue(stream ? "text/event-stream" : "application/json", forHTTPHeaderField: "Accept")
        request.setValue(ContentCoding.accepted, forHTTPHeaderField: "Accept-Encoding")
        if body != nil { request.setValue("application/json", forHTTPHeaderField: "Content-Type") }
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        return request
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String],
                 metrics: ConnectionMetrics?, category: RequestCategory = .query, timeout: Duration = AgentHTTPTransport.deadline(.query)) async throws -> HTTP1Response {
        var request = try makeRequest(method: method, path: path, credential: credential, body: body, headers: headers, stream: false)
        #if !canImport(FoundationNetworking)
        if ChatReads.speculative {
            request.networkServiceType = .background
            request.allowsConstrainedNetworkAccess = false
            request.allowsExpensiveNetworkAccess = false
        }
        #endif
        if category == .picture { request.timeoutInterval = Self.pictureSilence }
        let route = HTTPTransportTiming.Route(method: method, path: path)
        guard case let .response(response) = try await run(request, route: route, category: category, metrics: metrics, timeout: timeout) else { throw PairingError.invalidResponse }
        return response
    }

    func stream(path: String, credential: String, headers: [String: String], metrics: ConnectionMetrics?,
                timeout: Duration = AgentHTTPTransport.deadline(.realtime)) async throws -> HTTP1Stream {
        let request = try makeRequest(method: "GET", path: path, credential: credential, body: nil, headers: headers, stream: true)
        guard case let .stream(stream) = try await run(request, route: .stream, category: .realtime, metrics: metrics, timeout: timeout) else { throw PairingError.invalidResponse }
        return stream
    }

    private enum Answer: Sendable {
        case response(HTTP1Response)
        case stream(HTTP1Stream)
    }

    private func run(_ request: URLRequest, route: HTTPTransportTiming.Route, category: RequestCategory, metrics: ConnectionMetrics?, timeout: Duration) async throws -> Answer {
        let before = lock.withLock { session }
        return try await withThrowingTaskGroup(of: Answer.self) { group in
            group.addTask { try await self.start(request, route: route, category: category, metrics: metrics) }
            group.addTask {
                try await Task.sleep(for: timeout)
                self.retire(before)
                throw PairingError.unavailable
            }
            defer { group.cancelAll() }
            guard let answer = try await group.next() else { throw CancellationError() }
            try Task.checkCancellation()
            return answer
        }
    }

    private func start(_ request: URLRequest, route: HTTPTransportTiming.Route, category: RequestCategory, metrics: ConnectionMetrics?) async throws -> Answer {
        let id = UUID()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                var retiring: URLSession?
                let task: URLSessionTask? = lock.withLock {
                    guard !closed, !Task.isCancelled else { return nil }
                    if category == .realtime && Self.freshConnection || heard.duration(to: .now) > quiet {
                        retiring = session
                        session = nil
                    }
                    if session == nil { heard = .now }
                    let current = session ?? URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
                    session = current
                    let task = current.dataTask(with: request)
                    #if !canImport(FoundationNetworking)
                    task.prefersIncrementalDelivery = category == .realtime
                    #endif
                    // Beside API answers and events on the same connection.
                    if category == .picture || ChatReads.speculative { task.priority = URLSessionTask.lowPriority }
                    active[ObjectIdentifier(task)] = Exchange(id, task, category, route, metrics, continuation)
                    return task
                }
                guard let task else { continuation.resume(throwing: CancellationError()); return }
                retiring?.finishTasksAndInvalidate()
                task.resume()
            }
        } onCancel: {
            let task = self.lock.withLock { self.active.values.first { $0.id == id }?.task }
            task?.cancel()
        }
    }

    /// A request that was never answered may have gone out on a connection
    /// that died with the app's suspension, where the next would wait as
    /// long: that one gets a new connection. What else is under way on the
    /// old one goes on. `old` is the session the request found, nil when it
    /// made its own.
    private func retire(_ old: URLSession?) {
        let retired: URLSession? = lock.withLock {
            guard !closed, let session, old == nil || session === old else { return nil }
            self.session = nil
            return session
        }
        retired?.finishTasksAndInvalidate()
    }

    /// Retire the pool so a new attempt cannot reuse a stalled connection.
    /// Unrelated tasks on the same multiplexed connection keep running.
    func reset(_ category: RequestCategory? = nil, close: Bool = false) {
        let (old, tasks) = lock.withLock {
            if close { closed = true }
            defer { session = nil }
            return (session, active.values.filter { category == nil || $0.category == category }.map(\.task))
        }
        tasks.forEach { $0.cancel() }
        old?.finishTasksAndInvalidate()
    }

    private func heard(from session: URLSession) {
        lock.withLock { if session === self.session { heard = .now } }
    }

    private func exchange(_ task: URLSessionTask) -> Exchange? { lock.withLock { active[ObjectIdentifier(task)] } }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didReceive challenge: URLAuthenticationChallenge,
                    completionHandler: @escaping @Sendable (URLSession.AuthChallengeDisposition, URLCredential?) -> Void) {
        // Trust stays with the platform. Return HTTP authentication failures
        // to SignedInTransport instead of supplying or looking up credentials.
        #if !canImport(FoundationNetworking)
        if challenge.protectionSpace.authenticationMethod == NSURLAuthenticationMethodServerTrust {
            completionHandler(.performDefaultHandling, nil)
            return
        }
        #endif
        completionHandler(.rejectProtectionSpace, nil)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void) {
        heard(from: session)
        guard let exchange = exchange(dataTask) else { completionHandler(.cancel); return }
        do {
            try exchange.receive(response)
            completionHandler(.allow)
        } catch {
            exchange.invalid = true
            completionHandler(.cancel)
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        heard(from: session)
        exchange(dataTask)?.receive(data)
    }

    #if !canImport(FoundationNetworking)
    func urlSession(_ session: URLSession, task: URLSessionTask, didFinishCollecting metrics: URLSessionTaskMetrics) {
        guard let exchange = exchange(task) else { return }
        let transactions = metrics.transactionMetrics.filter { $0.resourceFetchType == .networkLoad }
        for transaction in transactions where !transaction.isReusedConnection { exchange.metrics?.connectionOpened(exchange.channel) }
        guard let last = transactions.last else { return }
        exchange.timing.reused = last.isReusedConnection
        exchange.timing.networkProtocol = last.networkProtocolName
        if let start = last.secureConnectionStartDate, let end = last.secureConnectionEndDate {
            exchange.timing.tlsMs = max(0, Int(end.timeIntervalSince(start) * 1000))
        }
        if let firstByte = last.responseStartDate {
            exchange.timing.ttfbMs = max(0, Int(firstByte.timeIntervalSince(metrics.taskInterval.start) * 1000))
        }
    }
    #endif

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        let exchange = lock.withLock { active.removeValue(forKey: ObjectIdentifier(task)) }
        exchange?.finish(error)
    }

    /// Only the immutable id, task and category escape URLSession's serial
    /// delegate queue. One waiter receives either a complete API result or
    /// the stream head. After that, only the body continuation is retained.
    private final class Exchange {
        let id: UUID
        let task: URLSessionTask
        let category: RequestCategory
        let metrics: ConnectionMetrics?
        let channel = MetricsScope.channel ?? .http
        let observe = HTTPTransportTiming.observe
        let start = ContinuousClock.now
        var timing: HTTPTransportTiming
        var invalid = false
        private var headers: [String: String] = [:]
        private var data = Data()
        private var waiter: CheckedContinuation<Answer, Error>?
        private var stream: AsyncThrowingStream<Data, Error>.Continuation?

        init(_ id: UUID, _ task: URLSessionTask, _ category: RequestCategory, _ route: HTTPTransportTiming.Route,
             _ metrics: ConnectionMetrics?, _ waiter: CheckedContinuation<Answer, Error>) {
            self.id = id
            self.task = task
            self.category = category
            self.metrics = metrics
            self.waiter = waiter
            timing = HTTPTransportTiming(route: route)
            if let request = task.originalRequest, let url = request.url {
                let count = HTTPFraming.head(method: request.httpMethod ?? "GET", target: HTTPFraming.target(url), headers: request.allHTTPHeaderFields ?? [:])
                metrics?.sent(count + (request.httpBody?.count ?? 0), on: channel)
            }
        }

        func receive(_ response: URLResponse) throws {
            guard timing.status == nil, let http = response as? HTTPURLResponse, (200...599).contains(http.statusCode) else { throw PairingError.invalidResponse }
            timing.status = http.statusCode
            let elapsed = start.duration(to: .now).components
            timing.ttfbMs = Int(elapsed.seconds * 1000 + elapsed.attoseconds / 1_000_000_000_000_000)
            for (name, value) in http.allHeaderFields {
                guard let name = name as? String, let value = value as? String else { throw PairingError.invalidResponse }
                headers[name.lowercased()] = value
            }
            let count = HTTPFraming.responseHead(status: http.statusCode, headers: headers)
            guard count <= 32768 else { throw PairingError.invalidResponse }
            metrics?.received(count, on: channel)
            // URLSession already removes transfer framing and decompresses
            // the response incrementally. Never inflate the body twice.
            if try ContentCoding.coding(headers) != nil {
                headers["content-encoding"] = nil
                headers["content-length"] = nil
            }
            guard category == .realtime else { return }
            let (body, continuation) = AsyncThrowingStream<Data, Error>.makeStream()
            continuation.onTermination = { [weak task] termination in
                if case .cancelled = termination { task?.cancel() }
            }
            stream = continuation
            observe?(timing)
            waiter?.resume(returning: .stream(HTTP1Stream(status: http.statusCode, headers: headers, body: body)))
            waiter = nil
        }

        func receive(_ bytes: Data) {
            guard !bytes.isEmpty else { return }
            metrics?.received(bytes.count, on: channel)
            if let stream { stream.yield(bytes) } else { data.append(bytes) }
        }

        func finish(_ error: Error?) {
            timing.isFinal = true
            observe?(timing)
            let failure: Error?
            if invalid { failure = PairingError.invalidResponse }
            else if let error = error as? URLError, error.code == .cancelled { failure = CancellationError() }
            else if let error = error as? URLError, [.badServerResponse, .cannotParseResponse, .cannotDecodeContentData, .cannotDecodeRawData].contains(error.code) { failure = PairingError.invalidResponse }
            else if error != nil { failure = PairingError.unavailable }
            else { failure = nil }
            if let stream { stream.finish(throwing: failure) }
            else if let failure { waiter?.resume(throwing: failure) }
            else if let status = timing.status { waiter?.resume(returning: .response(HTTP1Response(status: status, headers: headers, body: data))) }
            else { waiter?.resume(throwing: PairingError.invalidResponse) }
        }
    }
}
