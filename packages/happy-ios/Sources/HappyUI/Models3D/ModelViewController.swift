#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// One 3D model, turned in the hand: desktop's `ModelViewer` on a phone.
/// The model fills the screen; a drag turns it, a pinch brings it closer,
/// two fingers move it. The glass bar at the foot picks what it is drawn in
/// (its own materials, clay, a wireframe or its normals), how it is lit,
/// and what it stands in front of; it sets the model turning and the
/// lights circling, and puts the view back; its size is stated over the
/// bar. A format this phone has no reader for says so, and its file is
/// still there to save from the header's share glyph.
///
/// `file` reads the whole file to a place of its own on this phone; the
/// viewer reads and draws it, and lets the GPU's copy go with the screen.
final class ModelViewController: UIViewController {
    private let name: String
    private let format: ModelFormat?
    private let file: @MainActor () async -> URL?
    private let stage = ModelStage()
    private let bar = GlassCapsuleView()
    private let statsPill = GlassCapsuleView()
    private let statsLabel = UILabel()
    private let notice = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var look = ModelLook.default
    private var loading: Task<Void, Never>?
    private var ready = false
    private lazy var surfaceButton = picker(icon: "cube-outline", id: "model-surface")
    private lazy var lightingButton = picker(icon: "bulb-outline", id: "model-lighting")
    private lazy var backdropButton = picker(icon: "image-outline", id: "model-backdrop")
    private lazy var turnButton = toggle(icon: "sync-outline", id: "model-turntable", label: Strings.ModelViewer.turnModel) { [weak self] in self?.change { $0.turntable.toggle() } }
    private lazy var spinButton = toggle(icon: "sunny-outline", id: "model-light-spin", label: Strings.ModelViewer.circleLights) { [weak self] in self?.change { $0.lightSpin.toggle() } }
    private lazy var resetButton = toggle(icon: "locate-outline", id: "model-reset", label: Strings.ModelViewer.resetView) { [weak self] in self?.stage.resetView() }
    private var buttons: [UIButton] { [surfaceButton, lightingButton, backdropButton, turnButton, spinButton, resetButton] }

    /// `exports` is what the header's share glyph offers for the file; nil
    /// leaves the header to the screen that holds this one.
    init(name: String, format: ModelFormat?, exports: [MediaExportAction]? = nil, file: @escaping @MainActor () async -> URL?) {
        self.name = name
        self.format = format
        self.file = file
        super.init(nibName: nil, bundle: nil)
        title = name
        navigationItem.largeTitleDisplayMode = .never
        if let exports {
            navigationItem.rightBarButtonItem = MediaExport.barItem(host: self, identifier: "model-share", offered: { exports }, file: file)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { loading?.cancel() }

    /// The viewer in a sheet of its own, with Done, as a chat's file opens.
    static func presented(name: String, format: ModelFormat?, exports: [MediaExportAction], file: @escaping @MainActor () async -> URL?) -> UINavigationController {
        let viewer = ModelViewController(name: name, format: format, exports: exports, file: file)
        let navigation = UINavigationController(rootViewController: viewer)
        AppCoordinator.applyAppearance(to: navigation.navigationBar)
        viewer.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction { [weak navigation] _ in navigation?.dismiss(animated: true) })
        navigation.modalPresentationStyle = .fullScreen
        return navigation
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "model-viewer"
        stage.isHidden = true
        stage.accessibilityLabel = L.native_models3d_label(name: name)
        view.addSubview(stage)
        notice.font = Fonts.ui(.regular, size: 15)
        notice.textColor = UIColor(Palette.textSecondary)
        notice.textAlignment = .center
        notice.numberOfLines = 0
        notice.accessibilityIdentifier = "model-notice"
        view.addSubview(notice)
        spinner.hidesWhenStopped = true
        view.addSubview(spinner)
        statsLabel.font = Fonts.ui(.medium, size: 13)
        statsLabel.textColor = UIColor(Palette.text)
        statsLabel.accessibilityIdentifier = "model-stats"
        statsPill.contentView.addSubview(statsLabel)
        statsPill.isHidden = true
        view.addSubview(statsPill)
        for button in buttons { bar.contentView.addSubview(button) }
        bar.isHidden = true
        bar.accessibilityIdentifier = "model-tools"
        view.addSubview(bar)
        refreshButtons()
        loading = Task { [weak self] in await self?.load() }
    }

    private func load() async {
        notice.text = Strings.ModelViewer.opening(name)
        spinner.startAnimating()
        view.setNeedsLayout()
        guard let format, format.isShown else { return fail(Strings.ModelViewer.noPreview(name), Strings.ModelViewer.noPreviewDetail) }
        guard let url = await file() else { return fail(Strings.ModelViewer.failed(name), Strings.ModelViewer.readFailed) }
        guard !Task.isCancelled else { return }
        let read = await Task.detached(priority: .userInitiated) { () -> Result<ModelContent, Error> in
            Result { try ModelReading.read(url, format: format) }
        }.value
        guard !Task.isCancelled else { return }
        do {
            try stage.show(read.get(), look: look)
        } catch {
            return fail(Strings.ModelViewer.failed(name), error.localizedDescription)
        }
        spinner.stopAnimating()
        notice.text = nil
        ready = true
        stage.isHidden = false
        bar.isHidden = false
        statsLabel.text = stage.stats?.label
        statsPill.isHidden = statsLabel.text == nil
        view.setNeedsLayout()
        view.layoutIfNeeded()
        stage.resetView()
    }

    private func fail(_ title: String, _ detail: String) {
        spinner.stopAnimating()
        notice.text = "\(title)\n\(detail)"
        view.setNeedsLayout()
    }

    // MARK: Bar

    private func picker(icon: String, id: String) -> UIButton {
        var configuration = UIButton.Configuration.plain()
        configuration.image = .icon(.ionicons(icon), size: 22)
        configuration.baseForegroundColor = UIColor(Palette.text)
        let button = UIButton(configuration: configuration)
        button.showsMenuAsPrimaryAction = true
        button.accessibilityIdentifier = id
        return button
    }

    private func toggle(icon: String, id: String, label: String, action: @escaping () -> Void) -> UIButton {
        var configuration = UIButton.Configuration.plain()
        configuration.image = .icon(.ionicons(icon), size: 22)
        configuration.baseForegroundColor = UIColor(Palette.text)
        configuration.cornerStyle = .capsule
        let button = UIButton(configuration: configuration, primaryAction: UIAction { _ in action() })
        button.accessibilityIdentifier = id
        button.accessibilityLabel = label
        return button
    }

    private func change(_ edit: (inout ModelLook) -> Void) {
        var next = look
        edit(&next)
        guard next != look else { return }
        look = next
        stage.apply(next)
        refreshButtons()
    }

    /// Each picker's menu with its choice ticked, and the toggles lit while on.
    private func refreshButtons() {
        func menu<Value: Equatable>(_ title: String, _ options: [Value], current: Value, label: (Value) -> String, set: @escaping (inout ModelLook, Value) -> Void) -> UIMenu {
            UIMenu(title: title, children: options.map { option in
                UIAction(title: label(option), state: option == current ? .on : .off) { [weak self] _ in self?.change { set(&$0, option) } }
            })
        }
        typealias L = ModelLook
        surfaceButton.menu = menu(Strings.ModelViewer.surface, L.Surface.allCases, current: look.surface, label: \.label) { $0.surface = $1 }
        surfaceButton.accessibilityLabel = Strings.ModelViewer.picker(Strings.ModelViewer.surface, look.surface.label)
        lightingButton.menu = menu(Strings.ModelViewer.lighting, L.Lighting.allCases, current: look.lighting, label: \.label) { $0.lighting = $1 }
        lightingButton.accessibilityLabel = Strings.ModelViewer.picker(Strings.ModelViewer.lighting, look.lighting.label)
        backdropButton.menu = menu(Strings.ModelViewer.background, L.Backdrop.allCases, current: look.backdrop, label: \.label) { $0.backdrop = $1 }
        backdropButton.accessibilityLabel = Strings.ModelViewer.picker(Strings.ModelViewer.background, look.backdrop.label)
        for (button, on) in [(turnButton, look.turntable), (spinButton, look.lightSpin)] {
            var configuration = button.configuration ?? .plain()
            configuration.baseForegroundColor = on ? .white : UIColor(Palette.text)
            configuration.background.backgroundColor = on ? UIColor(Palette.textLink) : .clear
            button.configuration = configuration
            button.accessibilityTraits = on ? [.button, .selected] : .button
        }
    }

    // MARK: Layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let text = statsLabel.sizeThatFits(CGSize(width: view.bounds.width, height: .greatestFiniteMagnitude))
        let layout = ModelViewerLayout(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets), buttons: buttons.count, stats: text) { [notice] width in
            notice.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
        }
        stage.setLayoutFrame(layout.stage)
        bar.setLayoutFrame(layout.bar)
        for (button, frame) in zip(buttons, layout.buttons) { button.setLayoutFrame(frame) }
        statsPill.setLayoutFrame(layout.stats)
        statsLabel.setLayoutFrame(layout.statsText)
        notice.setLayoutFrame(layout.notice)
        spinner.setLayoutFrame(ArtifactMediaLayout.spinner(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets)))
    }
}
#endif
