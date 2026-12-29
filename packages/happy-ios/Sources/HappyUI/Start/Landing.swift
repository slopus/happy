#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyDrawing
import HappyLayout
import UIKit

/// Where someone with no server open goes: read first, decided once
/// (`OnboardingPlace`), then one move straight to the final screen, already
/// filled in. A launch, the end of a sign-in, a sign-out, the switcher's
/// Add and a link all come here.
///
/// Nothing moves while the lists are read: a sign-in's button spins, a
/// launch keeps its launch screen. An answer that comes later than that
/// updates Your servers where it is, and never changes the screen.
@MainActor
enum Landing {
    typealias Home = CloudFlowDriver.Model.Home

    /// What each account's `GET /v1/servers` said, or why it said nothing.
    struct Lists {
        var answers: [(entry: CloudDirectory.Entry, home: Result<Home, any Error>)] = []

        func answer(_ entry: CloudDirectory.Entry) -> Result<Home, any Error>? { answers.first { $0.entry.id == entry.id }?.home }

        /// Every server any account has.
        var servers: Set<String> { Set(answers.flatMap { (try? $0.home.get())?.servers.map(\.server.id) ?? [] }) }
    }

    /// How long a list may take where the button tapped spins: a sign-in's.
    static var spinning: Duration = .seconds(10)
    /// Where nothing does: a launch, Add, a link.
    static var still: Duration = .seconds(3)

    /// Every signed-in account's list, read at once.
    static func read(_ context: AppContext, within limit: Duration) async -> Lists {
        let reads = (context.account.cloudDirectory?.entries ?? []).map { entry in
            (entry, Task { () -> Result<Home, any Error> in
                guard let session = entry.session else { return .failure(CloudAccountError.signInRequired) }
                do {
                    let home = try await CloudAccountSection.load(session, for: entry, within: limit)
                    await pictures(home)
                    return .success(home)
                } catch { return .failure(error) }
            })
        }
        var lists = Lists()
        for (entry, read) in reads { lists.answers.append((entry, await read.value)) }
        return lists
    }

    /// Decodes the pictures the app has for `home`'s servers, so the screen
    /// comes in with them rather than a frame before them.
    private static func pictures(_ home: Home) async {
        let decoding = home.servers.filter { $0.server.image?.thumbhash == nil }.map { listed in
            Task { _ = await AvatarPlaceholderImages.image(seed: listed.server.name, side: CloudServerRowLayout.Metrics.picture) }
        }
        for each in decoding { await each.value }
    }

    static func place(_ context: AppContext, _ lists: Lists) -> OnboardingPlace {
        OnboardingPlace(servers: (context.account.cloudDirectory?.entries ?? []).map { entry in
            lists.answer(entry).flatMap { try? $0.get().servers.count }
        })
    }

    /// The screen of `place`. `adding`: beside a server open already, where
    /// the slides have nothing to introduce.
    static func screen(_ place: OnboardingPlace, context: AppContext, lists: Lists = Lists(), adding: Bool = false) -> UIViewController {
        switch place {
        case .servers: ServersViewController(context: context, lists: lists)
        case .computer: ConnectViewController(context: context)
        case .first:
            if context.welcome.kept == .loginFirst { CloudWelcomeViewController(context: context, isFirst: true) }
            else if adding { ConnectViewController(context: context) }
            else { StartViewController(context: context) }
        }
    }

    /// One of the screens before a server opens, which where they lead to
    /// takes the place of.
    static func isOnboarding(_ screen: UIViewController) -> Bool {
        isBase(screen) || screen is StartViewController || screen is CloudFlowScreen
    }

    /// One of the two signed-in screens a connect flow goes over.
    static func isBase(_ screen: UIViewController) -> Bool { screen is ServersViewController || screen is ConnectViewController }

    /// The place `lists` decide takes the place of `controller` and every
    /// onboarding screen in its stack, in one transition: it is the root,
    /// so nothing goes back to the slides or a sign-in. In a sheet it takes
    /// its Close. The one already there is kept, with what was read.
    /// `wanted` is asked as it moves: false, nothing does.
    static func go(from controller: UIViewController, context: AppContext, lists: Lists, onlyIf wanted: @escaping @MainActor () -> Bool = { true }) {
        guard let navigation = controller.navigationController else { return }
        CloudScreens.whenStill(navigation) {
            guard navigation.viewControllers.contains(controller), CloudScreens.isShown(controller), wanted() else { return }
            CloudScreens.driver(for: context).offScreen()
            navigation.view.window?.endEditing(true)
            let place = place(context, lists), old = navigation.viewControllers
            let kept = old.last {
                switch place {
                case .first: $0 is StartViewController || ($0 as? CloudWelcomeViewController)?.isFirst == true
                case .servers: $0 is ServersViewController
                case .computer: ($0 as? ConnectViewController)?.isSignedIn == true
                }
            }
            (kept as? ServersViewController)?.show(lists)
            let screen = kept ?? screen(place, context: context, lists: lists, adding: navigation is CloudNavigationController)
            let stack = old.prefix { !isOnboarding($0) } + [screen]
            guard Array(stack) != old else { return }
            screen.loadViewIfNeeded()
            CloudScreens.put(Array(stack), on: navigation)
        }
    }

    /// `go`, the lists read first, by a tap on `controller` or a link.
    /// Nobody waits for that read: whatever was opened over `controller`
    /// meanwhile stays, and a newer link is the one that moves.
    static func open(from controller: UIViewController, context: AppContext) async {
        superseded()
        guard let navigation = controller.navigationController else { return }
        // A menu it was chosen in may still be on its way out.
        let mine = latest, over = navigation.presentedViewController
        let lists = await read(context, within: still)
        let isLatest = { latest == mine && navigation.topViewController === controller }
        guard isLatest(), navigation.presentedViewController.map({ $0 === over || $0.isBeingDismissed }) ?? true else { return }
        go(from: controller, context: context, lists: lists, onlyIf: { isLatest() && navigation.presentedViewController == nil })
    }

    /// Something newer than a read under way in `open` or Add: another, or a link.
    static func superseded() { latest += 1 }
    private(set) static var latest = 0

    /// The sign-in in `controller`'s stack, over the first screen that leads
    /// to it: a link that needs an account, with nobody signed in.
    static func signIn(from controller: UIViewController, context: AppContext) {
        guard let navigation = controller.navigationController else { return }
        CloudScreens.whenStill(navigation) {
            guard navigation.viewControllers.contains(controller), CloudScreens.isShown(controller) else { return }
            CloudScreens.driver(for: context).offScreen()
            navigation.view.window?.endEditing(true)
            let old = navigation.viewControllers
            // Your servers or the computer stays under one more account's.
            let signedIn = context.account.isSignedInToCloud
            var stack = signedIn ? Array(old.prefix { !($0 is CloudFlowScreen) }) : old.prefix { !isOnboarding($0) }
                + [old.first { $0 is StartViewController || ($0 as? CloudWelcomeViewController)?.isFirst == true }
                    ?? screen(.first, context: context, adding: navigation is CloudNavigationController)]
            if signedIn, stack.last.map(isBase) != true { stack.append(ServersViewController(context: context)) }
            if (stack.last as? CloudWelcomeViewController)?.isFirst != true {
                if stack.last is StartViewController { stack.append(old.first { $0 is ConnectViewController } ?? ConnectViewController(context: context)) }
                stack.append(CloudWelcomeViewController(context: context))
            }
            guard stack != old else { return }
            CloudScreens.put(stack, on: navigation)
        }
    }
}
#endif
