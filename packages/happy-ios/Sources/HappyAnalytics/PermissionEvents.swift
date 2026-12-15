import Foundation
#if canImport(UserNotifications) && os(iOS)
import UserNotifications
#endif

// `permission_result`: iOS's prompt answered, once per prompt shown.

extension Analytics {
    /// The system's prompt for `permission` was answered.
    public func permissionAnswered(_ permission: AnalyticsEvent.Permission, granted: Bool, surface: AnalyticsEvent.PermissionSurface) {
        log(.permissionResult(permission: permission, result: granted ? .granted : .denied, surface: surface))
    }
}

/// Every prompt for notifications goes through `request`, so each one
/// shown says how it was answered, and where: `home` unless the caller
/// says otherwise (`$surface.withValue`), as the mobile_app gate does.
public enum NotificationPrompt {
    @TaskLocal public static var surface: AnalyticsEvent.PermissionSurface = .home

    #if canImport(UserNotifications) && os(iOS)
    /// iOS's prompt, which it shows only while nothing is decided; nothing
    /// is reported when it isn't shown or fails.
    public static func request() async {
        let center = UNUserNotificationCenter.current()
        let undecided = await center.notificationSettings().authorizationStatus == .notDetermined
        let asking = Self.surface
        guard let granted = try? await center.requestAuthorization(options: [.alert, .badge, .sound]), undecided else { return }
        await Analytics.shared.permissionAnswered(.notifications, granted: granted, surface: asking)
    }
    #endif
}
