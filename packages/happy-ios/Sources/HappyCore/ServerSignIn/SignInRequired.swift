import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// The edge SSO contract's one rule for "sign in again". A team server can
/// sit behind a load balancer that enforces SSO itself; what it answers in
/// the daemon's place is never Happy's JSON.
public enum SignInRequired {
    /// `Content-Type: application/json` (any parameters) and a JSON object
    /// whose `error` and `code` are strings: every daemon error has it.
    public static func isHappyError(contentType: String?, body: Data) -> Bool {
        guard let type = contentType?.split(separator: ";").first?.trimmingCharacters(in: .whitespaces).lowercased(),
              type == "application/json",
              let object = try? JSONSerialization.jsonObject(with: body) as? [String: Any] else { return false }
        return object["error"] is String && object["code"] is String
    }

    /// Any redirect (a `3xx` other than `304`), any `401`, or a `403` that
    /// isn't Happy's JSON. A `403` with Happy's JSON is an ordinary
    /// permission error. Applies to WebSocket upgrades too.
    public static func check(status: Int, contentType: String?, body: Data) -> Bool {
        if ((300..<400).contains(status) && status != 304) || status == 401 { return true }
        return status == 403 && !isHappyError(contentType: contentType, body: body)
    }

    static func check(_ response: HTTP1Response) -> Bool {
        check(status: response.status, contentType: response.headers["content-type"], body: response.body)
    }
}

/// URLSession that never follows a redirect: the redirect itself comes back
/// as the response. Discovery and the token endpoint use it, so neither a
/// form with a refresh token nor a request is ever replayed to another URL.
public final class NoRedirectURLSessionTransport: NSObject, HTTPTransport, URLSessionTaskDelegate, @unchecked Sendable {
    private let configuration: URLSessionConfiguration
    private let quiet: Duration
    private let lock = NSLock()
    private var session: URLSession?
    /// When `session` last brought an answer, or was made.
    private var heard = ContinuousClock.now

    public override convenience init() { self.init(quiet: CloudHTTPPool.quiet) }

    /// `quiet`: a connection that brought nothing for this long isn't used
    /// again (`CloudHTTPPool.quiet`). `protocols` are a test's.
    init(quiet: Duration, protocols: [AnyClass]? = nil) {
        self.quiet = quiet
        configuration = .ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.timeoutIntervalForRequest = 35
        if let protocols { configuration.protocolClasses = protocols }
        super.init()
    }

    /// A task on the session kept, unless that may have died with the app's
    /// suspension. Made under the lock: a session let go of takes no more.
    private func task(_ request: URLRequest, _ done: @escaping @Sendable (Result<(Data, URLResponse), any Error>) -> Void) -> (URLSession, URLSessionTask) {
        let (session, old, task): (URLSession, URLSession?, URLSessionTask) = lock.withLock {
            var old: URLSession?
            if heard.duration(to: .now) > quiet { old = session; session = nil }
            if session == nil { heard = .now }
            // No delegate of its own, which it would hold on to: each task has one.
            let current = session ?? URLSession(configuration: configuration)
            session = current
            let task = current.dataTask(with: request) { data, response, error in
                if let response, error == nil { done(.success((data ?? Data(), response))) }
                else { done(.failure(error ?? URLError(.badServerResponse))) }
            }
            task.delegate = self
            return (current, old, task)
        }
        old?.finishTasksAndInvalidate()
        return (session, task)
    }

    private final class Running: @unchecked Sendable {
        private let lock = NSLock()
        private var task: URLSessionTask?
        private var cancelled = false
        func start(_ task: URLSessionTask) {
            let cancelled = lock.withLock { self.task = task; return self.cancelled }
            task.resume()
            if cancelled { task.cancel() }
        }
        func cancel() { lock.withLock { cancelled = true; return task }?.cancel() }
    }

    /// The next request gets a connection of its own after a failure:
    /// HTTP/2 would send it down the one that never answered.
    private func answer(_ request: URLRequest) async throws -> (Data, URLResponse) {
        let running = Running()
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                let used = Used()
                let (session, task) = task(request) { [self] result in
                    let failed = if case .failure(let error) = result { (error as? URLError)?.code != .cancelled } else { false }
                    let old: URLSession? = lock.withLock {
                        guard let session, ObjectIdentifier(session) == used.session else { return nil }
                        if failed { self.session = nil; return session }
                        if case .success = result { heard = .now }
                        return nil
                    }
                    old?.finishTasksAndInvalidate()
                    continuation.resume(with: result)
                }
                used.session = ObjectIdentifier(session)
                running.start(task)
            }
        } onCancel: { running.cancel() }
    }

    /// Which session a task went out on: set before it starts.
    private final class Used: @unchecked Sendable { var session: ObjectIdentifier? }

    /// The session kept, for tests.
    var kept: ObjectIdentifier? { lock.withLock { session.map(ObjectIdentifier.init) } }

    deinit { session?.finishTasksAndInvalidate() }

    public func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                           newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    public func send(_ request: HTTPRequest) async throws -> HTTPResponse {
        var urlRequest = NetworkSession.request(for: request.url)
        urlRequest.httpMethod = request.method
        urlRequest.httpBody = request.body
        for (name, value) in request.headers { urlRequest.setValue(value, forHTTPHeaderField: name) }
        let (data, response) = try await answer(urlRequest)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        var headers: [String: String] = [:]
        for (name, value) in http.allHeaderFields {
            if let name = name as? String, let value = value as? String { headers[name.lowercased()] = value }
        }
        return HTTPResponse(status: http.statusCode, body: data, headers: headers)
    }
}
