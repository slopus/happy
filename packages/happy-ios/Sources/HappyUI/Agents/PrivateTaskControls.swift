#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// New work's mode at the bar's right where the server makes private tasks
/// (`capabilities.privateTasks`): Shared | Private, a native segmented
/// control, each with its glyph (people, a lock). Shared is an ordinary
/// task; Private is its owner's alone, for good once its first message is
/// in. VoiceOver reads each segment by its name alone.
@MainActor
final class TaskModeItem: UIBarButtonItem {
    let control: UISegmentedControl

    /// A mode picked, true for Private.
    var onChange: ((Bool) -> Void)?

    var isPrivate: Bool {
        get { control.selectedSegmentIndex == 1 }
        set { control.selectedSegmentIndex = newValue ? 1 : 0 }
    }

    override init() {
        control = UISegmentedControl(items: [
            Self.segment(Strings.PrivateTasks.shared, glyph: "people-outline"),
            Self.segment(Strings.PrivateTasks.toggle, glyph: "lock-closed-outline"),
        ])
        super.init()
        control.selectedSegmentIndex = 0
        control.accessibilityIdentifier = "new-work-mode"
        control.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            Haptics.play(.pick)
            onChange?(isPrivate)
        }, for: .valueChanged)
        control.sizeToFit()
        customView = control
        // The control is its own glass; the bar's around it made two.
        if #available(iOS 26.0, *) { hidesSharedBackground = true }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// A segment's glyph and name drawn as one template image, as a
    /// segmented control shows a title or an image, not both; VoiceOver
    /// reads the name.
    private static func segment(_ title: String, glyph: String) -> UIImage {
        let font = Fonts.ui(.semiBold, size: 13)
        let icon = UIImage.icon(.ionicons(glyph), size: 14)
        let text = NSAttributedString(string: title, attributes: [.font: font, .foregroundColor: UIColor.black])
        let textSize = text.size()
        let gap: CGFloat = 5
        let size = CGSize(width: ceil(icon.size.width + gap + textSize.width), height: ceil(max(icon.size.height, textSize.height)))
        let image = UIGraphicsImageRenderer(size: size).image { _ in
            icon.withTintColor(.black, renderingMode: .alwaysOriginal).draw(at: CGPoint(x: 0, y: (size.height - icon.size.height) / 2))
            text.draw(at: CGPoint(x: icon.size.width + gap, y: (size.height - textSize.height) / 2))
        }.withRenderingMode(.alwaysTemplate)
        image.accessibilityLabel = title
        return image
    }
}

/// A private task's own controls in its detail: when it deletes itself, to
/// change or clear, and Delete, asked once.
@MainActor
enum PrivateTaskControls {
    /// "Deletes Dec 19, 3:00 PM", or Off.
    static func timerValue(_ at: Double?) -> String {
        guard let at else { return Strings.PrivateTasks.off }
        let date = Date(timeIntervalSince1970: at / 1000)
        return Strings.PrivateTasks.deletesAt(date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened).locale(AppLocalization.locale)))
    }

    static func timerRow(taskId: String, at: Double?, session: Session, host: UIViewController) -> SettingsRow {
        var row = SettingsRow(id: "private-self-destruct", title: Strings.PrivateTasks.selfDestruct, icon: ("timer-outline", .red), value: timerValue(at), accessory: .none)
        row.pullDown = { [weak host] in
            UIMenu(title: Strings.PrivateTasks.selfDestruct, children: SelfDestructTimer.allCases.map { timer in
                UIAction(title: Strings.PrivateTasks.timer(timer), state: timer == .off && at == nil ? .on : .off) { _ in
                    Task { @MainActor in
                        do { _ = try await session.client.setTaskSelfDestruct(taskId, afterMs: timer.afterMs) }
                        catch { if let host { Alerts.show(Strings.PrivateTasks.changeFailed, Store.describe(error), on: host) } }
                    }
                }
            })
        }
        return row
    }

    static func deleteRow(taskId: String, session: Session, host: UIViewController, deleted: @escaping () -> Void) -> SettingsRow {
        SettingsRow(id: "private-delete", title: Strings.PrivateTasks.delete, icon: ("trash-outline", .red), accessory: .none, destructive: true, action: { [weak host] in
            guard let host else { return }
            Task { @MainActor in
                guard await Alerts.confirm(Strings.PrivateTasks.deleteTitle, Strings.PrivateTasks.deleteMessage, confirmTitle: Strings.PrivateTasks.delete, destructive: true, on: host) else { return }
                do {
                    try await session.client.deleteTask(taskId)
                    Haptics.play(.putAway)
                    deleted()
                } catch {
                    Alerts.show(Strings.PrivateTasks.deleteFailed, Store.describe(error), on: host)
                }
            }
        })
    }
}
#endif
