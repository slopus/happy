import Foundation
import HappyCore

// `screen_viewed` and `account_switched`. A screen calls these from its
// `viewDidAppear`, so a screen is counted as it arrives on top, never as
// it redraws, and not on a return from the background.

extension Analytics {
    /// The same screen again within this long is the same arrival.
    static let screenRepeat: TimeInterval = 5

    /// One of the catalog's screens came on top.
    public func screenViewed(_ screen: AnalyticsEvent.Screen) {
        viewed(.screenViewed(screen))
    }

    /// A Happy Agent conversation came on top: the Chief of Staff's,
    /// another bot's, or work's (a task).
    public func conversationViewed(_ agentId: String, in snapshot: Snapshot) {
        let kind: AnalyticsEvent.ConversationKind = switch AnalyticsEvent.MessageTarget(agentId, in: snapshot) {
        case .chiefOfStaff: .chiefOfStaff
        case .bot: .bot
        case .session: .task
        }
        viewed(.screenViewed(.conversation, conversationKind: kind))
    }

    /// The account switcher's menu opened: each time, as it is no screen
    /// one stays on.
    public func accountSwitcherOpened() {
        viewed(.screenViewed(.accountSwitcher))
    }

    /// A Happy CLI session came on top.
    public func sessionViewed() {
        viewed(.screenViewed(.conversation, conversationKind: .session))
    }

    /// An artifact came on top, by its type as the computer names it.
    public func artifactViewed(type: String) {
        viewed(.screenViewed(.artifact, artifactType: .init(type: type)))
    }

    /// A core screen counts once in `screenRepeat`; every other place each
    /// time it arrives. Either is the next arrival's `previous_screen`.
    private func viewed(_ event: AnalyticsEvent) {
        guard isRecording, case .screenViewed(let screen, let conversationKind, let artifactType, _) = event else { return }
        let previous = arrive(.screen(screen))
        if screen.isCore {
            let at = now()
            if let last = screensShown[screen], at.timeIntervalSince(last) < Self.screenRepeat, at >= last { return }
            screensShown[screen] = at
        }
        log(.screenViewed(screen, conversationKind: conversationKind, artifactType: artifactType, previous: previous), in: screenAccount)
    }

    /// The attempt belongs to the original account. Only an actual switch
    /// also sends account_switched as the newly shown account.
    public func accountSwitch(on place: AnalyticsEvent.Place, perform: () async throws -> Void) async rethrows {
        let from = identity(.shown).kind, before = shownAccount()
        let attempt = configStarted(.accountSwitch, on: place)
        do { try await perform() }
        catch { attempt.ended(error); throw error }
        guard shownAccount() != before else { return attempt.cancelled() }
        attempt.succeeded()
        log(.accountSwitched(from: from, to: identity(.shown).kind))
    }
}

extension AnalyticsEvent.ArtifactType {
    /// An artifact's type as the computer names it; nil for one the catalog
    /// doesn't list (a todo list, a calendar).
    init?(type: String) {
        switch type {
        case "markdown": self = .markdown
        case "html": self = .html
        case "gen_ui": self = .genUI
        case "image", "image_series": self = .image
        case "video": self = .video
        case "rich_document", "document": self = .document
        default: return nil
        }
    }
}
