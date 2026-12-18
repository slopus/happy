#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// New work's Private, at the bar's right where the server makes private
/// tasks (`capabilities.privateTasks`): a lock and its word. Open, it is an
/// ordinary task; closed, the task is its owner's alone, for good once its
/// first message is in. A tap flips it.
@MainActor
final class PrivateSwitchItem: UIBarButtonItem {
    private let button = UIButton(configuration: .plain())

    /// Flipped by a tap, with the new state.
    var onChange: ((Bool) -> Void)?

    var isOn = false {
        didSet {
            guard isOn != oldValue else { return }
            show()
        }
    }

    override init() {
        super.init()
        button.accessibilityIdentifier = "new-work-private"
        button.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            Haptics.play(.pick)
            isOn.toggle()
            onChange?(isOn)
        }, for: .primaryActionTriggered)
        customView = button
        show()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private func show() {
        var configuration: UIButton.Configuration = isOn ? .tinted() : .plain()
        configuration.cornerStyle = .capsule
        configuration.image = .icon(.ionicons(isOn ? "lock-closed" : "lock-open-outline"), size: 17)
        configuration.imagePadding = 6
        configuration.title = Strings.PrivateTasks.toggle
        configuration.baseForegroundColor = UIColor(Palette.headerTint)
        configuration.baseBackgroundColor = UIColor(Palette.headerTint)
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 6, leading: 10, bottom: 6, trailing: 12)
        configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = Fonts.ui(.semiBold, size: 15)
            return attributes
        }
        button.configuration = configuration
        button.accessibilityLabel = Strings.PrivateTasks.toggle
        button.accessibilityValue = isOn ? Strings.PrivateTasks.on : Strings.PrivateTasks.off
        button.accessibilityTraits = isOn ? [.button, .selected] : .button
        button.sizeToFit()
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
        return Strings.PrivateTasks.deletesAt(date.formatted(date: .abbreviated, time: .shortened))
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
