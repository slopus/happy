#if canImport(UIKit)
import SafariServices
import UIKit

/// Stripe's page in the app's own browser (adding a card, paying a
/// top-up) closes by itself once it is done, wherever it was opened: the
/// onboarding chat's cards and the gate screens (Steve, 2026-12-21). Two
/// things say so, whichever comes first:
/// - Stripe sends the person back to the app (`happy://payments/…`, the
///   page `returnTo: mobile` ends on): `returned(_:)`, from the app's URL handler.
/// - The server says so: while the page shows, Stripe is asked again and
///   the step read every few seconds (`check`), and the step's own code
///   puts the page away once its gate is done.
@MainActor
public enum StripePageWatch {
    /// How Stripe's page sent the person back: finished
    /// (`happy://payments/done`), which only the server can confirm, or
    /// canceled (`happy://payments/canceled`).
    enum Return: Sendable { case done, canceled }

    static let returnedNote = Notification.Name("HappyStripePageReturned")
    /// How often the server is asked while the page shows.
    static var every: Duration = .seconds(3)

    /// The app's return link from Stripe's page; true where it was one.
    @discardableResult
    public static func returned(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "happy", url.host?.lowercased() == "payments" else { return false }
        NotificationCenter.default.post(name: returnedNote, object: url.path == "/canceled" ? Return.canceled : Return.done)
        return true
    }

    /// Follows `page` while it shows: `check` every `every`, and
    /// `back` once Stripe sent the person back to the app. The watch ends
    /// with the page.
    static func watch(_ page: SFSafariViewController, check: @escaping @MainActor () async -> Void, back: @escaping @MainActor (Return) -> Void) {
        let observer = NotificationCenter.default.addObserver(forName: returnedNote, object: nil, queue: .main) { [weak page] note in
            let how = note.object as? Return ?? .done
            MainActor.assumeIsolated { if page?.presentingViewController != nil { back(how) } }
        }
        Task { [weak page] in
            defer { NotificationCenter.default.removeObserver(observer) }
            // Until it is on screen, then for as long as it is.
            try? await Task.sleep(for: every)
            while let shown = page, shown.presentingViewController != nil, !shown.isBeingDismissed {
                await check()
                try? await Task.sleep(for: every)
            }
        }
    }
}
#endif
