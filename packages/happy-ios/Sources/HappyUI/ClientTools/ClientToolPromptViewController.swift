#if canImport(UIKit)
import HappyLayout
import UIKit

/// What the prompt says. Values are an agent's words or the names of the
/// person's own things, drawn as data in the card; the rest is the app's.
struct ClientToolPromptContent: Equatable {
    struct Row: Equatable {
        var label: String
        var value: String
        /// An address, drawn in full in a fixed-width face.
        var isAddress = false
    }

    var callId: String
    var question: String
    var rows: [Row]
    /// What to know of it before answering.
    var note: String?
    /// Always allow covers only runs the person started, so only they offer it.
    var attended: Bool
}

/// Asks the person whether an agent may do something in the app: Allow
/// once, Always allow, Don't allow. Closed any other way, it is Don't allow.
final class ClientToolPromptViewController: UIViewController, UIAdaptivePresentationControllerDelegate {
    enum Answer { case allowOnce, alwaysAllow, deny }

    let content: ClientToolPromptContent
    private var answer: ((Answer) -> Void)?
    private let scroll = UIScrollView()
    private let question = StyledLabel(style: TextStyle(.semiBold, size: 22, lineHeight: 28), color: Palette.text)
    private let card = UIView()
    private var rows: [(label: StyledLabel, value: StyledLabel)] = []
    private let note: StyledLabel?
    private let words: String
    private var buttons: [RoundButton] = []
    private var fittingHeight: CGFloat = 420
    /// A sheet can come up under a finger already tapping: the answers wait
    /// a moment before they take a touch.
    static let guardTime: Duration = .milliseconds(400)

    init(content: ClientToolPromptContent, answer: @escaping (Answer) -> Void) {
        self.content = content
        self.answer = answer
        words = [content.note, content.attended ? nil : Strings.ClientTools.unattended].compactMap(\.self).joined(separator: " ")
        note = words.isEmpty ? nil : StyledLabel(style: TextStyle(.regular, size: 13, lineHeight: 18), color: Palette.textSecondary)
        super.init(nibName: nil, bundle: nil)
        title = Strings.ClientTools.settingsTitle
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    /// In its own bar, as a sheet as tall as the request.
    func sheet() -> UINavigationController {
        let navigation = UINavigationController(rootViewController: self)
        HeaderBar.apply(to: navigation.navigationBar)
        navigation.modalPresentationStyle = .pageSheet
        if let sheet = navigation.sheetPresentationController {
            sheet.detents = [.custom(identifier: .init("client-tool-prompt")) { [weak self] context in min(context.maximumDetentValue, self?.fittingHeight ?? 420) }]
            sheet.prefersGrabberVisible = true
        }
        navigation.presentationController?.delegate = self
        return navigation
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "client-tool-prompt"
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.say(.deny) })
        navigationItem.rightBarButtonItem?.accessibilityLabel = Strings.ClientTools.dontAllow
        scroll.alwaysBounceVertical = false
        scroll.contentInsetAdjustmentBehavior = .never
        view.addSubview(scroll)
        question.string = content.question
        question.accessibilityTraits = .header
        scroll.addSubview(question)
        card.backgroundColor = UIColor(Palette.surfaceHigh)
        card.layer.cornerRadius = ClientToolPromptLayout.Metrics.cardRadius
        card.layer.cornerCurve = .continuous
        scroll.addSubview(card)
        rows = content.rows.map { row in
            let label = StyledLabel(style: TextStyle(.regular, size: 13, lineHeight: 18), color: Palette.textSecondary)
            label.string = row.label
            let value = StyledLabel(style: TextStyle(row.isAddress ? .mono : .regular, size: row.isAddress ? 14 : 16, lineHeight: 22), color: Palette.text)
            value.lineBreakMode = row.isAddress ? .byCharWrapping : .byWordWrapping
            value.string = row.value
            value.accessibilityIdentifier = "client-tool-value"
            card.addSubview(label)
            card.addSubview(value)
            return (label, value)
        }
        if let note {
            note.string = words
            scroll.addSubview(note)
        }
        add(Strings.ClientTools.allowOnce, "client-tool-allow-once", .allowOnce)
        if content.attended { add(Strings.ClientTools.alwaysAllow, "client-tool-always-allow", .alwaysAllow).isOutlined = true }
        add(Strings.ClientTools.dontAllow, "client-tool-dont-allow", .deny, display: .inverted)
        for button in buttons { button.isUserInteractionEnabled = false }
        Task { [weak self] in
            try? await Task.sleep(for: Self.guardTime)
            for button in self?.buttons ?? [] { button.isUserInteractionEnabled = true }
        }
    }

    @discardableResult
    private func add(_ title: String, _ identifier: String, _ answer: Answer, display: RoundButtonDisplay = .filled) -> RoundButton {
        let button = RoundButton(title: title, size: .large, display: display)
        button.accessibilityIdentifier = identifier
        button.onTap = { [weak self] in self?.say(answer) }
        view.addSubview(button)
        buttons.append(button)
        return button
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let safe = LayoutInsets(view.safeAreaInsets), size = view.bounds.size
        let column = ClientToolPromptLayout.column(width: size.width, safeArea: safe).width
        let rowWidth = ClientToolPromptLayout.rowWidth(width: size.width, safeArea: safe)
        func height(_ view: UIView, _ width: CGFloat) -> CGFloat { view.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height.rounded(.up) }
        let layout = ClientToolPromptLayout(
            size: size, safeArea: safe, title: height(question, column),
            rows: rows.map { .init(label: height($0.label, rowWidth), value: height($0.value, rowWidth)) },
            note: note.map { height($0, column) }, buttons: buttons.map { max(RoundButtonMetrics.of($0.size).height, height($0, column)) }
        )
        scroll.setLayoutFrame(layout.scroll)
        scroll.contentSize = CGSize(width: size.width, height: layout.contentHeight)
        question.setLayoutFrame(layout.title)
        card.setLayoutFrame(layout.card)
        for (views, frames) in zip(rows, layout.rows) {
            views.label.setLayoutFrame(frames.label)
            views.value.setLayoutFrame(frames.value)
        }
        if let note, let frame = layout.note { note.setLayoutFrame(frame) }
        for (button, frame) in zip(buttons, layout.buttons) { button.setLayoutFrame(frame) }
        guard layout.fittingHeight != fittingHeight, size.width > 0 else { return }
        fittingHeight = layout.fittingHeight
        // An iPad's sheet takes its size from here, a phone's from the detent.
        navigationController?.preferredContentSize = CGSize(width: 0, height: fittingHeight)
        navigationController?.sheetPresentationController?.invalidateDetents()
    }

    private func say(_ answer: Answer) {
        self.answer?(answer)
        self.answer = nil
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) { say(.deny) }
}

/// Shows the prompts in a window of their own, over whatever the app
/// presents, so neither gets in the other's way: a tool that closes a sheet
/// never closes a prompt, and a prompt closes nothing the person has open.
@MainActor
final class ClientToolPromptPresenter {
    private let host: () -> UIWindow?
    private let answered: (String, ClientToolPromptViewController.Answer) -> Void
    private var window: UIWindow?
    private weak var previousKey: UIWindow?
    private var wanted: ClientToolPromptContent?
    private var moving = false

    init(host: @escaping () -> UIWindow?, answered: @escaping (String, ClientToolPromptViewController.Answer) -> Void) {
        self.host = host
        self.answered = answered
    }

    var shown: ClientToolPromptViewController? {
        (window?.rootViewController?.presentedViewController as? UINavigationController)?.viewControllers.first as? ClientToolPromptViewController
    }

    func show(_ content: ClientToolPromptContent?) {
        wanted = content
        update()
    }

    private func update() {
        guard !moving else { return }
        if let presented = window?.rootViewController?.presentedViewController {
            guard shown?.content != wanted else { return }
            // Swiped away already: its end says so (`presentationControllerDidDismiss`).
            if presented.isBeingDismissed {
                moving = true
                Task { await CallScreens.settle(presented.transitionCoordinator); moved() }
                return
            }
            moving = true
            presented.dismiss(animated: true) { [weak self] in self?.moved() }
        } else if let wanted {
            guard let root = open()?.rootViewController else { return }
            let screen = ClientToolPromptViewController(content: wanted) { [weak self] answer in self?.answered(wanted.callId, answer) }
            moving = true
            root.present(screen.sheet(), animated: true) { [weak self] in self?.moved() }
        } else {
            close()
        }
    }

    private func moved() {
        moving = false
        update()
    }

    private func open() -> UIWindow? {
        if let window { return window }
        guard let host = host(), let scene = host.windowScene else { return nil }
        let window = UIWindow(windowScene: scene)
        window.windowLevel = .normal + 2
        window.backgroundColor = .clear
        window.overrideUserInterfaceStyle = host.overrideUserInterfaceStyle
        window.tintColor = host.tintColor
        let root = UIViewController()
        root.view.backgroundColor = .clear
        window.rootViewController = root
        previousKey = scene.windows.first { $0.isKeyWindow } ?? host
        // Key, so a keyboard up in the app goes down behind it and comes
        // back with the app's window.
        window.makeKeyAndVisible()
        self.window = window
        return window
    }

    private func close() {
        guard let window else { return }
        window.isHidden = true
        window.rootViewController = nil
        self.window = nil
        previousKey?.makeKey()
    }
}
#endif
