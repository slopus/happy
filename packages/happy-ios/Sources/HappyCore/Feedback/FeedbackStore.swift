import Foundation

/// The feedback being written, one for the app: closing its sheet, or
/// opening it from elsewhere or on another server, loses nothing. It is
/// kept in memory only, and its words are never logged.
@MainActor
public final class FeedbackStore {
    public enum Phase: Equatable, Sendable { case writing, sending, sent }

    public struct State: Equatable, Sendable {
        public var text = ""
        public var phase = Phase.writing
        /// Set while the text is the one that failed to send; an edit clears it.
        public var failure: FeedbackFailure?
        /// More text than a report may hold.
        public var tooLong = false
        /// Whether `submit` would send now.
        public var sendable = false
        /// What goes along with the report on its way, or with the same
        /// text sent again: taken at its first send and kept. Nil for a
        /// report not sent yet, which takes it as it is sent.
        public var context: FeedbackContext?
    }

    /// Sends a report; nil says it was stored.
    public typealias Post = @Sendable (FeedbackReport) async -> FeedbackFailure?

    public let appVersion: String?
    public let os: String?
    public private(set) var state = State()
    private let post: Post
    private var observers: [UUID: (State) -> Void] = [:]
    /// The last report that went out without being stored. The same text
    /// sent again is that report, whole. Another text is another report:
    /// were the first stored with its answer lost, the edit under the old
    /// ID would be taken for it and dropped.
    private var attempt: FeedbackReport?
    private var failure: FeedbackFailure?

    public init(appVersion: String?, os: String?, post: @escaping Post) {
        self.appVersion = appVersion.flatMap(Feedback.version)
        self.os = os.flatMap(Feedback.version)
        self.post = post
    }

    public convenience init(appVersion: String?, os: String?, http: any HTTPTransport = URLSessionTransport()) {
        self.init(appVersion: appVersion, os: os) { await Feedback.post($0, over: http) }
    }

    /// Calls `changed` with the state now and after every change, until
    /// `stop` with what this returns.
    public func watch(_ changed: @escaping (State) -> Void) -> UUID {
        let id = UUID()
        observers[id] = changed
        changed(state)
        return id
    }

    public func stop(_ id: UUID) { observers[id] = nil }

    /// Changes the text; not while it is being sent.
    public func write(_ text: String) {
        guard state.phase == .writing, text != state.text else { return }
        show(text: text, phase: .writing)
    }

    /// Sends what is written, with where the person is now.
    public func submit(_ context: FeedbackContext) {
        guard state.sendable else { return }
        let text = Feedback.text(state.text)
        let report = attempt.flatMap { $0.text == text ? $0 : nil }
            ?? FeedbackReport(id: UUID(), text: text, appVersion: appVersion, os: os, context: context)
        attempt = report
        failure = nil
        show(text: state.text, phase: .sending)
        Task {
            failure = await post(report)
            if failure == nil {
                attempt = nil
                show(text: "", phase: .sent)
            } else {
                show(text: state.text, phase: .writing)
            }
        }
    }

    /// After one was sent, makes room for another.
    public func restart() {
        guard state.phase == .sent else { return }
        show(text: "", phase: .writing)
    }

    private func show(text: String, phase: Phase) {
        let trimmed = Feedback.text(text)
        let same = attempt?.text == trimmed
        let failure = same ? failure : nil
        let tooLong = trimmed.unicodeScalars.count > Feedback.textLimit || failure == .tooLong
        let next = State(text: text, phase: phase, failure: tooLong ? nil : failure, tooLong: tooLong,
                         sendable: phase == .writing && !trimmed.isEmpty && !tooLong, context: same ? attempt?.context : nil)
        guard next != state else { return }
        state = next
        for observer in Array(observers.values) { observer(next) }
    }
}
