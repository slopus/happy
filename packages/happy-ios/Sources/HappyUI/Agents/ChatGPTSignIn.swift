#if canImport(UIKit)
import AuthenticationServices
import HappyCore
import UIKit

/// ChatGPT's sign-in on Happy Cloud, as both screens that run it share it:
/// one tap binds a listener on 127.0.0.1, starts the server's browser
/// sign-in with the port it got, and opens OpenAI's page over the app in
/// an `ASWebAuthenticationSession`. OpenAI redirects to the listener, whose
/// callback goes to the server once, and the sign-in is followed to its
/// end. No device code on a phone: where the browser can't run, it fails.
@MainActor
final class ChatGPTSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    /// Why a sign-in didn't end signed in.
    enum Failure: Error, Equatable {
        /// The server doesn't run the browser sign-in.
        case unavailable
        /// None of the server's ports could be bound on this phone.
        case noPort
        /// The person closed ChatGPT's page.
        case cancelled
        case expired
        /// The server said it failed.
        case failed(CloudSignIn)
    }

    private enum Event {
        case reading(CloudSignIn)
        case forwarded(Result<CloudSignIn, any Error>)
        case closedByPerson
        case expired
        case failed(any Error)
    }

    private let client: AgentClient
    private let forwarder: CloudSignInCallbackForwarder
    private let sleep: @Sendable (Double) async throws -> Void
    private weak var anchor: UIView?
    private(set) var listener: LoopbackCallbackListener?
    private var browser: ASWebAuthenticationSession?
    /// OpenAI's page was opened for this run: once.
    private var opened = false
    private var foreground: (any NSObjectProtocol)?
    private var events: AsyncStream<Event>.Continuation?
    private var follow: Task<Void, Never>?
    private var expiry: Task<Void, Never>?

    init(client: AgentClient, anchor: UIView, sleep: @escaping @Sendable (Double) async throws -> Void = CloudSignInCallbackForwarder.taskSleep) {
        self.client = client
        self.anchor = anchor
        self.sleep = sleep
        forwarder = CloudSignInCallbackForwarder(client: client, cli: .codex)
        super.init()
    }

    /// Runs the sign-in into `container` to its end: the sign-in when it
    /// succeeded, else a `Failure` or the server's error. Cancelling the
    /// task (leaving the screen) cancels it on the server too.
    func run(container: String) async throws -> CloudSignIn {
        close()
        guard let loopback = await client.cloudSignInLoopback(.codex) else { throw Failure.unavailable }
        guard let listener = await LoopbackCallbackListener.bind(loopback, heard: { [weak self] url in
            Task { @MainActor in self?.heard(url) }
        }) else { throw Failure.noPort }
        self.listener = listener
        defer { close() }
        guard !Task.isCancelled else { throw CancellationError() }
        let (stream, events) = AsyncStream<Event>.makeStream()
        self.events = events
        watchForeground()
        let started = try await client.startCloudSignIn(.codex, container: container, loopbackPort: listener.port)
        follow = Task { [client, sleep] in
            do {
                let end = try await client.waitForCloudSignIn(started, sleep: sleep, tick: { events.yield(.reading($0)) })
                events.yield(.reading(end))
            } catch {
                events.yield(.failed(error))
            }
        }
        do {
            return try await withTaskCancellationHandler {
                try await follow(started, stream)
            } onCancel: {
                events.finish()
            }
        } catch {
            // Ended here, not by the server: let the server's go too.
            if (error as? Failure).map({ if case .failed = $0 { false } else { true } }) ?? true {
                let client = client
                Task { await client.cancelCloudSignIn(.codex) }
            }
            throw error
        }
    }

    private func follow(_ started: CloudSignIn, _ stream: AsyncStream<Event>) async throws -> CloudSignIn {
        if let end = try reading(started) { return end }
        for await event in stream {
            switch event {
            case .reading(let signIn), .forwarded(.success(let signIn)):
                if let end = try reading(signIn) { return end }
            case .forwarded(.failure(let error)), .failed(let error):
                throw error
            case .closedByPerson:
                throw Failure.cancelled
            case .expired:
                throw Failure.expired
            }
        }
        throw CancellationError()
    }

    /// A reading: its end, or the listener told its `state` and the page
    /// opened once its address is known.
    private func reading(_ signIn: CloudSignIn) throws -> CloudSignIn? {
        switch signIn.status {
        case .succeeded: return signIn
        case .failed: throw signIn.errorCode == "expired" ? Failure.expired : Failure.failed(signIn)
        case .cancelled: throw Failure.cancelled
        case .running, .waiting: break
        }
        guard let url = signIn.url else { return nil }
        // A sign-in the server runs some other way (one already running,
        // joined) can't finish on a phone.
        guard signIn.browser else { throw Failure.unavailable }
        listener?.expect(state: signIn.state)
        if expiry == nil, let expires = signIn.expiresAt {
            expiry = Task { @MainActor [weak self] in
                try? await Task.sleep(for: .seconds(max(0, expires.timeIntervalSinceNow)))
                guard !Task.isCancelled else { return }
                self?.events?.yield(.expired)
            }
        }
        if !opened, listener != nil {
            opened = true
            open(url)
        }
        return nil
    }

    /// Tests show the page here instead: the address, and a way to close
    /// it as the person would.
    static var pageForTests: (@MainActor (URL, _ closedByPerson: @escaping @MainActor () -> Void) -> Void)?

    /// OpenAI's page over the app. Its redirect to 127.0.0.1 is the
    /// listener's while the sheet is in front.
    private func open(_ url: URL) {
        if let page = Self.pageForTests {
            let events = events
            return page(url) { events?.yield(.closedByPerson) }
        }
        // No scheme: the session never finishes by itself. It ends when the
        // person closes it, or when we cancel it once the callback came.
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: nil) { [weak self] _, error in
            Task { @MainActor [weak self] in
                guard let self, self.browser != nil else { return }
                self.browser = nil
                if let error = error as? ASWebAuthenticationSessionError, error.code == .canceledLogin { self.events?.yield(.closedByPerson) }
            }
        }
        session.prefersEphemeralWebBrowserSession = false
        session.presentationContextProvider = self
        browser = session
        session.start()
    }

    /// Lets everything go: on its end, or leaving the screen.
    func close() {
        listener?.close()
        listener = nil
        opened = false
        // Set aside first: its cancel is ours, not the person's.
        let browser = browser
        self.browser = nil
        browser?.cancel()
        follow?.cancel()
        follow = nil
        expiry?.cancel()
        expiry = nil
        events?.finish()
        events = nil
        if let foreground { NotificationCenter.default.removeObserver(foreground) }
        foreground = nil
    }

    private func heard(_ url: String) {
        // The callback came: the sheet goes, as expected, not as a cancel.
        let browser = browser
        self.browser = nil
        browser?.cancel()
        listener = nil
        Task { @MainActor [weak self, forwarder] in
            let result: Result<CloudSignIn, any Error>
            do { result = .success(try await forwarder.forward(url)) } catch { result = .failure(error) }
            self?.events?.yield(.forwarded(result))
        }
    }

    /// Suspended in the background (the person went to Mail for a code),
    /// the listener may have been taken away: bind the same port again.
    /// Where it can't be, the callback has nowhere to come: it fails.
    private func watchForeground() {
        foreground = NotificationCenter.default.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let listener = self?.listener else { return }
                Task { @MainActor [weak self] in
                    guard await !listener.resume(), let self, self.listener === listener, listener.lost else { return }
                    self.events?.yield(.failed(Failure.noPort))
                }
            }
        }
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        anchor?.window ?? UIApplication.shared.connectedScenes.compactMap { ($0 as? UIWindowScene)?.keyWindow }.first!
    }

    /// The short words for a sign-in that didn't end signed in.
    static func words(_ error: any Error) -> String {
        typealias Text = Strings.ChatGPTSignIn
        switch error {
        case Failure.unavailable: return Strings.Providers.notAvailable
        case Failure.noPort: return Text.noPort
        case Failure.cancelled: return ""
        case Failure.expired: return Text.expired
        case Failure.failed(let signIn): return signIn.failureText
        case AgentClientError.status(400, _, _), AgentClientError.status(409, _, _): return Text.notMatched
        default:
            return AgentClient.unavailable(error) ? Strings.Providers.notAvailable : ProviderFlows.words(error)
        }
    }

    /// The system alert for a sign-in that didn't finish; nil when the
    /// person closed ChatGPT's page, which says nothing.
    static func alert(_ error: any Error) -> UIAlertController? {
        if case Failure.cancelled = error { return nil }
        let alert = UIAlertController(title: Strings.ChatGPTSignIn.failed, message: words(error), preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default))
        return alert
    }

    /// `row` as its sheet should open: ChatGPT's plan only where the
    /// server runs the browser sign-in (`signIn.loopback`), asked before
    /// the sheet shows, so nothing in it changes once it is open.
    static func offered(_ row: ProviderRow, client: AgentClient) async -> ProviderRow {
        guard row.provider == .chatGPT, row.ways.contains(.plan), await client.cloudSignInLoopback(.codex) == nil else { return row }
        var row = row
        row.ways.removeAll { $0 == .plan }
        return row
    }

    /// Whether `error` says the server has no such sign-in: hide it.
    static func unavailable(_ error: any Error) -> Bool {
        (error as? Failure) == .unavailable || AgentClient.unavailable(error)
    }
}
#endif
