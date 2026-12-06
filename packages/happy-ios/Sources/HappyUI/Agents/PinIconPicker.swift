#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// A pin group's icon, chosen: one of the glyphs the app ships
/// (`PinGlyphs.choices`) in a grid (`PinIconGridLayout`), or a photo from
/// the library (the bar's Choose photo…). Pushed in its own navigation
/// controller, with the standard bar; Cancel chooses nothing.
final class PinIconPickerViewController: UIViewController {
    enum Choice {
        case glyph(String)
        case photo(UIImage)
    }

    private let current: String?
    private let chosen: (Choice?) -> Void
    private let scroll = UIScrollView()
    private var tiles: [UIButton] = []
    private var picker: ProfilePhotoPicker?
    private var done = false

    /// `current`: the glyph the group wears now, marked in the grid.
    init(title: String, current: String?, chosen: @escaping (Choice?) -> Void) {
        self.current = current
        self.chosen = chosen
        super.init(nibName: nil, bundle: nil)
        self.title = title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// The picker in a sheet of its own, over `controller`.
    static func present(title: String, current: String?, from controller: UIViewController, chosen: @escaping (Choice?) -> Void) {
        let picker = PinIconPickerViewController(title: title, current: current, chosen: chosen)
        let navigation = UINavigationController(rootViewController: picker)
        navigation.presentationController?.delegate = picker
        controller.present(navigation, animated: true)
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.groupedGround)
        navigationItem.leftBarButtonItem = UIBarButtonItem(title: Strings.Pins.cancel, primaryAction: UIAction { [weak self] _ in self?.finish(nil) })
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: Strings.Pins.choosePhoto, primaryAction: UIAction { [weak self] _ in self?.choosePhoto() })
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        for name in PinGlyphs.choices {
            let tile = UIButton(type: .system)
            tile.setImage(PinGlyphs.image(name, size: PinIconGridLayout.Metrics.glyph), for: .normal)
            tile.tintColor = UIColor(name == current ? Palette.rowTextActive : Palette.rowText)
            tile.backgroundColor = UIColor(name == current ? Palette.groupedCellHighlight : Palette.groupedCard)
            tile.layer.cornerRadius = PinIconGridLayout.Metrics.radius
            tile.layer.cornerCurve = .continuous
            tile.accessibilityLabel = name.replacingOccurrences(of: "-outline", with: "").replacingOccurrences(of: "-", with: " ")
            tile.accessibilityIdentifier = "pin-icon:\(name)"
            if name == current { tile.accessibilityTraits.insert(.selected) }
            tile.addAction(UIAction { [weak self] _ in self?.finish(.glyph(name)) }, for: .primaryActionTriggered)
            scroll.addSubview(tile)
            tiles.append(tile)
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let grid = PinIconGridLayout.layout(count: tiles.count, width: view.bounds.width)
        for (tile, frame) in zip(tiles, grid.tiles) { tile.frame = frame }
        scroll.contentSize = CGSize(width: view.bounds.width, height: grid.contentHeight)
    }

    private func choosePhoto() {
        let picker = ProfilePhotoPicker { [weak self] image in self?.finish(.photo(image)) }
        self.picker = picker
        picker.present(from: self)
    }

    private func finish(_ choice: Choice?) {
        guard !done else { return }
        done = true
        let chosen = chosen
        dismiss(animated: true) { chosen(choice) }
    }
}

extension PinIconPickerViewController: UIAdaptivePresentationControllerDelegate {
    /// Swiped away: nothing chosen.
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        guard !done else { return }
        done = true
        chosen(nil)
    }
}
#endif
