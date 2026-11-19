#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyUI
import HappyWire
import HappyGuest
import HappyGuestUI
import UIKit

/// The app's entry point. It lives in a library target because xtool builds
/// the app from the `HappyApp` product; the XcodeGen app target compiles
/// this same directory.
@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        // The open computer's tunnel first, beside everything else; not for a launch into the background (a push).
        if application.applicationState != .background { CompositionRoot.startLink() }
        LegacyFonts.registerBundledFonts()
        HappyCloud.keepStandIns()
        PushNotifications.shared.install()
        MessageSound.shared.start()
        HappyCallKit.shared.resolve = { target in await CompositionRoot.callsStore(for: target) }
        HappyCallsApp.launch()
        Analytics.shared.reportCrashes()
        // The store's transactions are listened for from the first moment: renewals, approvals, refunds.
        Offers.launch()
        return true
    }

    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        PushNotifications.shared.didRegister(deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: any Error) {
        PushNotifications.shared.didFail(error)
    }

    /// The `remote-notification` background mode delivers pushes here too.
    /// happy-app runs no background task for them, so there is no data. A
    /// server's clear, a silent push, comes only here: its chat's delivered
    /// notifications go before the app is suspended again.
    func application(_ application: UIApplication, didReceiveRemoteNotification userInfo: [AnyHashable: Any]) async -> UIBackgroundFetchResult {
        if let clear = PushNotifications.clear(in: userInfo) { await PushNotifications.remove(clear) }
        return .noData
    }

    func application(
        _ application: UIApplication,
        configurationForConnecting connectingSceneSession: UISceneSession,
        options: UIScene.ConnectionOptions
    ) -> UISceneConfiguration {
        let configuration = UISceneConfiguration(name: "Default", sessionRole: connectingSceneSession.role)
        configuration.delegateClass = SceneDelegate.self
        return configuration
    }
}

final class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var coordinator: AppCoordinator?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }
        let window = UIWindow(windowScene: windowScene)
        let coordinator = AppCoordinator(window: window, context: CompositionRoot.sceneContext())
        self.window = window
        self.coordinator = coordinator
        // Each computer that takes it is told this phone's time zone and language.
        let installation = PushNotifications.installationID
        let kind: UserEnvironment.DeviceKind = UIDevice.current.userInterfaceIdiom == .pad ? .tablet : .phone
        let environment = UserEnvironmentSource(deviceId: { (try? installation.read())?.lowercased() }, current: { .current(kind: kind) })
        coordinator.context.account.agentConnections.environment = environment
        // Where it is, only for the servers the person turned that on for.
        coordinator.context.account.agentConnections.location = DeviceLocationSharing(provider: DeviceLocation(), environment: environment)
        coordinator.start()
        // New work's pictures, read now off the main thread, are on screen in its first frame.
        // New work's art and the New Tab page's cards, pre-rendered.
        AnimatedSceneView.preloadNewWork()
        #if DEBUG || HAPPY_FIXTURES
        GymFrameMeter.installIfAsked(in: window)
        ScreenFilm.startIfAsked()
        #endif
        #if DEBUG
        DictationTrial.startIfAsked()
        HappyCallsApp.trialIfAsked()
        #endif
        PushNotifications.shared.attach(context: coordinator.context, coordinator: coordinator)
        if let response = connectionOptions.notificationResponse {
            PushNotifications.shared.handle(response)
        }
        for context in connectionOptions.urlContexts {
            open(context.url)
        }
        for activity in connectionOptions.userActivities { open(activity) }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts {
            open(context.url)
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) { open(userActivity) }

    /// A universal link (the entitlements): a bot invitation on
    /// app.happy.engineering, a Happy Cloud invite (`/join` on a server host or the web
    /// host or join.happy.engineering, every variant), a Happy Cloud
    /// server's web link (`https://<name>.happybases.com/…`), which opens
    /// on that server alone, a link.happy.page share link, which opens
    /// as the instance link it carries, or Happy Desktop's pairing link
    /// (`#1/direct?`), which pairs like its `happy://direct?` code. Its
    /// phone sign-in link (`#1/phone?`, `PhonePairingLink`) signs in to its
    /// Happy Cloud account and server; its request to be signed in
    /// (`#1/sign-in?`, `SignInRequestLink`) is approved for the server open
    /// here; and its retired sign-in approval link (`#1/signin?`) still opens the app,
    /// only to say it is no longer used (`HappyCode.retiredDesktopSignInPrefix`). The web host's other pages aren't
    /// the app's (its site association lists `/join` only); one that
    /// arrives anyway opens nothing.
    private func open(_ activity: NSUserActivity) {
        guard activity.activityType == NSUserActivityTypeBrowsingWeb, let url = activity.webpageURL,
              GuestInvitation(url: url) != nil || CloudInviteLink(url: url) != nil || HappyShareLink.parse(url.absoluteString) != nil
                || CloudWebLink.parse(url.absoluteString) != nil
                || PairingLink.isAgentConnection(url.absoluteString) || PhonePairingLink(url.absoluteString) != nil
                || SignInRequestLink(url.absoluteString) != nil
                || HappyCode(url.absoluteString) == .invalid(.retiredDesktopSignIn) else { return }
        open(url)
    }

    private func open(_ url: URL) {
        // Back from Stripe's page: it closes by itself.
        if StripePageWatch.returned(url) { return }
        guard GuestInvitation(url: url) != nil, let root = window?.rootViewController else {
            coordinator?.open(url)
            return
        }
        let chat: GuestChatViewController
        var presenter = root
        while let presented = presenter.presentedViewController { presenter = presented }
        if let existing = presenter as? GuestChatViewController { chat = existing }
        else {
            chat = GuestChatViewController()
            presenter.present(chat, animated: true)
        }
        chat.open(url)
    }

    func sceneDidBecomeActive(_ scene: UIScene) {
        Analytics.shared.appBecameActive()
        coordinator?.appStateChanged(active: true)
        coordinator?.context.account.agentConnections.location?.setActive(true)
        activeGuest?.setActive(true)
        PushNotifications.shared.appBecameActive()
        // Siri learns the agents' names for the phrases that take one.
        HappyShortcuts.updateAppShortcutParameters()
    }

    func sceneDidEnterBackground(_ scene: UIScene) {
        // The last flush gets the time a background task gives it.
        let task = UIApplication.shared.beginBackgroundTask(withName: "happy.analytics")
        Analytics.shared.appEnteredBackground {
            if task != .invalid { UIApplication.shared.endBackgroundTask(task) }
        }
        coordinator?.appStateChanged(active: false)
        coordinator?.context.account.agentConnections.location?.setActive(false)
        activeGuest?.setActive(false)
    }

    private var activeGuest: GuestChatViewController? {
        var controller = window?.rootViewController
        while let current = controller {
            if let guest = current as? GuestChatViewController { return guest }
            controller = current.presentedViewController
        }
        return nil
    }
}
#endif
