#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Something the phone doesn't open, a kind of Surface or a calendar: its
/// name in the bar and the seedling with a line saying why, by default to
/// open it on the computer.
final class SurfaceElsewhereViewController: UIViewController {
    private let empty = EmptyView()
    private let message: String
    private let identifier: String

    /// `message`: why it shows nothing here; by default, that it opens on
    /// a computer.
    convenience init(surface: AgentWire.Surface, message: String = Strings.Todos.openOnComputer, identifier: String = "surface-elsewhere") {
        self.init(title: surface.name, message: message, identifier: identifier)
    }

    init(title: String, message: String, identifier: String) {
        self.message = message
        self.identifier = identifier
        super.init(nibName: nil, bundle: nil)
        self.title = title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        minimalBackButton()
        empty.message = message
        empty.showsPair = false
        empty.accessibilityIdentifier = identifier
        view.addSubview(empty)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        empty.frame = view.bounds.inset(by: view.safeAreaInsets)
    }
}
#endif
