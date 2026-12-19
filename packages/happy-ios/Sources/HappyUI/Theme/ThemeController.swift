#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// Light, dark and the person's custom themes. happy-app applies
/// `themePreference` the way this still applies a built-in one: unistyles.ts
/// on launch and settings/appearance.tsx when the row changes it both call
/// `Appearance.setColorScheme`, which on iOS sets every window's
/// `overrideUserInterfaceStyle`, and paint the root view `groupped.background`.
///
/// Every `ColorToken` reaches UIKit as a dynamic `UIColor(token)`, and the
/// few colours that are baked into a layer re-resolve on
/// `UIView.appearanceTraits` changes, so the window's style and its
/// `ThemeTrait` are all there is to switch. A custom theme pins the style
/// to its base, so the status bar, keyboard and web views follow it.
///
/// Signed in to a server, its user settings decide (Happy Theme v1:
/// `ui.theme`, `ui.themes`, `ui.theme.overrides`), read live from the
/// active connection's engine (`follow`). The account's `LocalSettings`
/// keep the last answer, so launch and an offline start paint it at once,
/// and decide alone where no server does.
@MainActor
public enum ThemeController {
    /// What the windows show now.
    public struct Applied: Equatable, Sendable {
        public var preference: ThemePreference
        public var theme: CustomTheme?

        public init(preference: ThemePreference, theme: CustomTheme? = nil) {
            self.preference = preference
            self.theme = theme
        }

        public var style: UIUserInterfaceStyle {
            if let theme { return theme.base == .dark ? .dark : .light }
            return ThemeController.style(for: preference)
        }
    }

    private static var applied = Applied(preference: .adaptive)
    private static var watch: Task<Void, Never>?
    private static var watchedID: String?
    private static weak var followed: AppContext?

    /// The UIKit style for a preference: adaptive follows the system.
    public nonisolated static func style(for preference: ThemePreference) -> UIUserInterfaceStyle {
        switch preference {
        case .adaptive: .unspecified
        case .light: .light
        case .dark: .dark
        }
    }

    /// Pins `window` to `applied`, or lets it follow the system, and gives
    /// it RN's root view background.
    public static func apply(_ applied: Applied, to window: UIWindow) {
        window.overrideUserInterfaceStyle = applied.style
        window.traitOverrides[ThemeTrait.self] = applied.theme
        window.backgroundColor = UIColor(Palette.groupedBackground)
    }

    public static func apply(_ preference: ThemePreference, to window: UIWindow) {
        apply(Applied(preference: preference), to: window)
    }

    /// The active account's kept theme, applied to `window`. For launch and
    /// account switches; `follow` then reads the server's.
    public static func apply(from context: AppContext, to window: UIWindow) {
        let stored = cached(context)
        if stored != applied { show(stored) }
        apply(stored, to: window)
    }

    /// What appearance.tsx's Theme row does, where no server keeps the
    /// theme: stores `preference` for the active account and applies it to
    /// every window at once. With a server, it is written there
    /// (`choose`), which applies it the same way.
    public static func set(_ preference: ThemePreference, in context: AppContext) {
        if let engine = activeEngine(context) {
            choose(ThemeChoice(preference), onlyThisDevice: nil, engine: engine, in: context)
            return
        }
        context.account.localSettings.themePreference = preference
        context.account.localSettings.customTheme = nil
        show(cached(context))
    }

    /// A look tried in the onboarding chat's picker, before any server
    /// keeps the theme: kept on the phone for the active account and shown
    /// at once, every window crossing over to it together. The server
    /// takes it once the phone has signed in to it (`choose`).
    public static func show(_ preference: ThemePreference, in context: AppContext, animated: Bool) {
        let local = context.account.localSettings
        local.customTheme = nil
        local.themePreference = preference
        let next = cached(context)
        guard next != applied else { return }
        guard animated, !UIAccessibility.isReduceMotionEnabled else { return show(next) }
        // One snapshot of each window fades over the new look: every view
        // crosses together, where a per-view change would ripple.
        let covers: [UIView] = allWindows.filter { type(of: $0) == UIWindow.self && !$0.isHidden }.compactMap { window in
            guard let cover = window.snapshotView(afterScreenUpdates: false) else { return nil }
            cover.isUserInteractionEnabled = false
            window.addSubview(cover)
            return cover
        }
        show(next)
        UIView.animate(withDuration: 0.45, delay: 0, options: [.curveEaseInOut, .allowUserInteraction]) {
            covers.forEach { $0.alpha = 0 }
        } completion: { _ in
            covers.forEach { $0.removeFromSuperview() }
        }
    }

    /// What the active account shows now, as a choice.
    public static func current(in context: AppContext) -> ThemeChoice {
        let local = context.account.localSettings
        return local.customTheme.map { .custom($0.id) } ?? ThemeChoice(local.themePreference)
    }

    /// Picks `choice` on `engine`'s server, at the level that decides this
    /// device now, or this device's own entry with `onlyThisDevice`
    /// (`ThemeSettings.choosing`). Shown at once: the engine's settings
    /// take the write before it is sent.
    public static func choose(_ choice: ThemeChoice, onlyThisDevice: Bool?, engine: SyncEngine, in context: AppContext) {
        Task {
            let settings = ThemeSettings(await engine.userSettings())
            let device = ThemeSettings.deviceKey
            let write = settings.choosing(choice, device: device, onlyThisDevice: onlyThisDevice ?? false)
            try? await engine.setSetting(write.key, value: write.value)
        }
    }

    /// The "Only on this device" switch on `engine`'s server.
    public static func onlyThisDevice(_ on: Bool, engine: SyncEngine) {
        guard let device = ThemeSettings.deviceKey else { return }
        Task {
            let write = ThemeSettings(await engine.userSettings()).onlyThisDevice(on, device: device)
            try? await engine.setSetting(write.key, value: write.value)
        }
    }

    /// Follows the active connection's theme settings, from now until the
    /// next call: `AppCoordinator` calls it whenever the account or the
    /// open connection changes. Settings are read and resolved off the main
    /// thread; the windows hear only of a theme that differs.
    public static func follow(_ context: AppContext) {
        followed = context
        let id = context.account.agentConnections.activeID
        guard id != watchedID || watch == nil else { return }
        watch?.cancel()
        watch = nil
        watchedID = id
        guard let engine = activeEngine(context) else { return }
        let device = ThemeSettings.deviceKey
        watch = Task.detached(priority: .userInitiated) {
            var last: [String: JSONValue]?
            var resolved: ThemeSettings.Resolution?
            for await snapshot in await engine.snapshots() {
                if Task.isCancelled { return }
                if let last, !ThemeSettings.changed(last, snapshot.settings) { continue }
                last = snapshot.settings
                // Nothing kept on this server yet: the phone's own choice stands.
                guard ThemeSettings.keys.contains(where: { snapshot.settings[$0] != nil }) else { continue }
                let resolution = ThemeSettings(snapshot.settings).resolve(device: device)
                guard resolution != resolved else { continue }
                resolved = resolution
                await MainActor.run {
                    guard !Task.isCancelled, watchedID == id else { return }
                    adopt(resolution)
                }
            }
        }
    }

    /// The server's answer: kept for the next launch and shown.
    private static func adopt(_ resolution: ThemeSettings.Resolution) {
        guard let context = followed else { return }
        let local = context.account.localSettings
        if let theme = resolution.theme {
            local.customTheme = theme
        } else {
            local.customTheme = nil
            local.themePreference = resolution.choice.preference ?? .adaptive
        }
        show(cached(context))
    }

    private static func cached(_ context: AppContext) -> Applied {
        let local = context.account.localSettings
        return Applied(preference: local.themePreference, theme: local.customTheme)
    }

    /// The engine of the connection on screen, where there is one.
    private static func activeEngine(_ context: AppContext) -> SyncEngine? {
        guard let id = context.account.agentConnections.activeID else { return nil }
        return context.account.agentConnections.syncEngine(for: id)
    }

    /// Applies `next` to every window at once.
    private static func show(_ next: Applied) {
        applied = next
        // Before the traits change: drawings their handlers start read it.
        ActiveTheme.current = next.theme
        for window in allWindows {
            // UIKit's own windows (the keyboard's, text effects) take the
            // style and theme, never the ground: they lie over the app's,
            // and once the keyboard has shown, a ground there covers the
            // whole screen.
            if type(of: window) == UIWindow.self {
                apply(next, to: window)
            } else {
                window.overrideUserInterfaceStyle = next.style
                window.traitOverrides[ThemeTrait.self] = next.theme
            }
        }
    }

    private static var allWindows: [UIWindow] {
        UIApplication.shared.connectedScenes
            .compactMap { $0 as? UIWindowScene }
            .flatMap(\.windows)
    }
}
#endif
