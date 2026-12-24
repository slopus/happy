#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import OSLog
import UIKit

/// Full-screen scanner. Reports the first QR code or verified H, or nil
/// when closed, then dismisses itself. It never judges a code: the caller
/// says what a wrong one is, so none is ignored. Without camera access it explains
/// why and offers the Settings app; in the simulator there is no camera, so
/// it says so. The camera is the app's one engine (`CameraEngine`) in its
/// QR mode.
public final class QRScannerViewController: UIViewController {
    /// Keep QR text intact, and hand an H straight to computer sign-in
    /// without creating a URL or introducing another link format.
    public enum Reading: Equatable, Sendable {
        case text(String)
        case request(SignInRequestLink)
    }

    /// Called exactly once.
    public var onFinish: ((Reading?) -> Void)?
    var resolve: @Sendable (PrismPrefix) async -> SignInRequestLink? = { await $0.resolve() }
    var wake: @Sendable (PrismFace) async -> Void = { await $0.wake() }
    /// The other ways in, under ⋯ at the top right (entering a link,
    /// restoring, the server): each closes the scanner, then runs.
    var otherWays: [ScannerWay] = []
    /// Where the code comes from, at the top while scanning; nil says
    /// nothing there.
    var explanation: String?
    /// The getting-in step it is (`pair`, adding an account), for what is
    /// used on it; nil sends nothing.
    var analyticsStep: AnalyticsEvent.OnboardingStep?
    /// Opened from a setup card of the onboarding chat, for this gate: it
    /// is Add a computer's sheet (`computer_add`); nil sends nothing.
    var analyticsGate: AnalyticsEvent.OnboardingGate?

    private enum Mode {
        case scanning
        case denied
        case restricted
        case unavailable
    }

    private var mode: Mode = .scanning {
        didSet { if mode != oldValue { updateMode() } }
    }

    /// Internal so a test can stand in for it.
    let camera: CameraEngine
    private var observation: CameraObservation?
    private let overlay = ScannerOverlayView()
    private let progress = PrismProgressView()
    private var lookup: Task<Void, Never>?
    private var waking: Task<Void, Never>?
    /// The same H keeps playing on screen. Don't keep asking for it.
    private var failed: PrismPrefix?
    private let hintLabel = StyledLabel(style: TextStyles.scannerHint, color: ColorToken(light: .white, dark: .white), alignment: .center)
    private let explanationLabel = StyledLabel(style: TextStyles.scannerHint, color: ColorToken(light: .white, dark: .white), alignment: .center)
    private let messageLabel = StyledLabel(style: TextStyles.scannerMessage, color: Palette.text, alignment: .center)
    private let settingsButton = RoundButton(title: Strings.Scanner.openSettings)
    private let closeButton = UIButton(type: .system)
    private let moreButton = UIButton(type: .system)
    private var finished = false
    private var viewfinder: CGRect?
    /// The last area handed to the camera, so a layout that changes
    /// nothing sends nothing.
    private var scanArea: CGRect?
    private static let log = Logger(subsystem: "engineering.happy", category: "scan")

    public convenience init() {
        self.init(camera: CameraEnvironment.engine())
    }

    init(camera: CameraEngine) {
        self.camera = camera
        super.init(nibName: nil, bundle: nil)
        // The system scanner happy-app opens follows the text size.
        followsTextSize()
        modalPresentationStyle = .fullScreen
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        view.addSubview(camera.preview)
        view.addSubview(overlay)
        view.addSubview(progress)
        hintLabel.string = Strings.Scanner.hint
        view.addSubview(hintLabel)
        explanationLabel.string = explanation ?? ""
        explanationLabel.accessibilityIdentifier = "scanner-explanation"
        view.addSubview(explanationLabel)
        view.addSubview(messageLabel)
        settingsButton.onTap = { [weak self] in
            if let step = self?.analyticsStep { Analytics.shared.controlUsed(.pairCameraSettings, on: step) }
            else if let gate = self?.analyticsGate { Analytics.shared.controlUsed(.pairCameraSettings, on: .computerAdd, gate: gate) }
            guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
            UIApplication.shared.open(url)
        }
        view.addSubview(settingsButton)
        // happy-app shows the system scanner, so there is no RN icon to
        // match; Ionicons' close, as happy-app's own close buttons use.
        closeButton.setImage(.icon(.ionicons("close"), size: 22), for: .normal)
        closeButton.tintColor = .white
        closeButton.backgroundColor = UIColor(white: 0, alpha: 0.4)
        closeButton.layer.cornerRadius = QRScannerLayout.Metrics.closeButtonSize / 2
        closeButton.accessibilityLabel = Strings.Scanner.close
        closeButton.addTarget(self, action: #selector(close), for: .touchUpInside)
        view.addSubview(closeButton)
        moreButton.setImage(UIImage(systemName: "ellipsis", withConfiguration: UIImage.SymbolConfiguration(pointSize: 18, weight: .semibold)), for: .normal)
        moreButton.backgroundColor = closeButton.backgroundColor
        moreButton.layer.cornerRadius = QRScannerLayout.Metrics.closeButtonSize / 2
        moreButton.accessibilityLabel = Strings.Start.more
        moreButton.accessibilityIdentifier = "scanner-more"
        moreButton.showsMenuAsPrimaryAction = true
        moreButton.menu = UIMenu(children: otherWays.map { way in
            UIAction(title: way.title, image: UIImage(systemName: way.symbol)) { [weak self] _ in
                if let step = self?.analyticsStep { Analytics.shared.controlUsed(way.control, on: step, target: way.target) }
                self?.finish(nil, then: way.run)
            }
        })
        moreButton.isHidden = otherWays.isEmpty
        moreButton.addAction(UIAction { [weak self] _ in
            if let step = self?.analyticsStep { Analytics.shared.controlUsed(.more, on: step) }
        }, for: .menuActionTriggered)
        view.addSubview(moreButton)
        // Before the camera starts, so no code it reads is dropped.
        camera.onCodes = { [weak self] codes in
            guard let code = codes.first else { return }
            self?.found(code)
        }
        camera.onPrism = { [weak self] reading in self?.read(reading) }
        updateMode()
        observation = camera.observe { [weak self] state in self?.apply(state) }
        // Started as the screen loads, so the camera warms while it slides up.
        camera.run(CameraConfiguration(mode: .qr), asking: true)
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let mode: QRScannerLayout.Mode = switch self.mode {
        case .scanning: .scanning(hint: hintLabel.measurable, explanation: explanationLabel.string.isEmpty ? nil : explanationLabel.measurable,
                                  receiving: progress.pages > 0)
        case .denied, .restricted, .unavailable: .message(text: messageLabel.measurable, button: settingsButton.measurable)
        }
        let layout = QRScannerLayout(.init(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets), mode: mode))
        camera.preview.frame = layout.preview
        overlay.frame = layout.preview
        overlay.viewfinder = layout.viewfinder
        if let frame = layout.progress { progress.setLayoutFrame(frame) }
        if let frame = layout.hint { hintLabel.setLayoutFrame(frame) }
        if let frame = layout.explanation { explanationLabel.setLayoutFrame(frame) }
        if let frame = layout.message { messageLabel.setLayoutFrame(frame) }
        if let frame = layout.button { settingsButton.setLayoutFrame(frame) }
        closeButton.setLayoutFrame(layout.close)
        // The close button's mirror at the right.
        moreButton.setLayoutFrame(CGRect(x: view.bounds.width - layout.close.maxX, y: layout.close.minY, width: layout.close.width, height: layout.close.height))
        viewfinder = layout.viewfinder
        updateScanArea()
    }

    public override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        CameraPerf.watch("qr-open")
    }

    public override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if analyticsGate != nil { Analytics.shared.screenViewed(.computerAdd) }
        #if DEBUG
        // A UI test hands the scanner the code it would have read: the
        // simulator has no camera, and a phone's can't be aimed.
        if let code = ProcessInfo.processInfo.environment["HAPPY_SIMULATED_SCAN"], !code.isEmpty { found(code) }
        #endif
    }

    public override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        if !finished {
            stop()
            onFinish?(nil)
            onFinish = nil
        }
    }

    public override var supportedInterfaceOrientations: UIInterfaceOrientationMask { .portraitOnPhone }

    public override var preferredStatusBarStyle: UIStatusBarStyle {
        mode == .scanning ? .lightContent : .default
    }

    private func apply(_ state: CameraState) {
        if !state.running || state.interruption != nil {
            lookup?.cancel()
            lookup = nil
            waking?.cancel()
            waking = nil
            progress.show(0)
        }
        mode = switch state.availability {
        case .denied, .notDetermined: .denied
        case .restricted: .restricted
        case .noCamera: .unavailable
        case .unknown, .ready: .scanning
        }
        let hint = switch state.interruption {
        case .inUse: Strings.Camera.inUse
        case .multitasking: Strings.Camera.multitasking
        case .systemPressure: Strings.Camera.systemPressure
        case .audio, .background, nil:
            if failed != nil { Strings.Scanner.fallback }
            else if lookup != nil { Strings.Scanner.checking }
            else if progress.pages > 0 { "\(Strings.Scanner.reading) · \(progress.pages)/4" }
            else { Strings.Scanner.hint }
        }
        if hintLabel.string != hint {
            hintLabel.string = hint
            view.setNeedsLayout()
        }
        updateScanArea()
    }

    private func updateMode() {
        let scanning = mode == .scanning
        view.backgroundColor = scanning ? .black : UIColor(Palette.groupedBackground)
        camera.preview.isHidden = !scanning
        overlay.isHidden = !scanning
        hintLabel.isHidden = !scanning
        explanationLabel.isHidden = !scanning || explanationLabel.string.isEmpty
        messageLabel.isHidden = scanning
        settingsButton.isHidden = mode != .denied
        closeButton.tintColor = scanning ? .white : UIColor(Palette.text)
        moreButton.tintColor = closeButton.tintColor
        messageLabel.string = switch mode {
        case .denied: Strings.Modals.cameraPermissionsRequiredToScanQr
        case .restricted: Strings.Camera.restricted
        case .scanning, .unavailable: Strings.Scanner.unavailable
        }
        setNeedsStatusBarAppearanceUpdate()
        view.setNeedsLayout()
    }

    /// Reads only inside the viewfinder, so a second code nearby is ignored:
    /// on every layout and every turn, from the picture the preview shows
    /// (`QRScannerLayout.scanArea`).
    private func updateScanArea() {
        let state = camera.state
        guard state.running, let viewfinder, let video = state.videoSize, camera.preview.bounds.width > 0 else { return }
        let area = QRScannerLayout.scanArea(viewfinder: viewfinder, preview: camera.preview.bounds.size, video: video, rotation: state.previewRotation)
        guard area != scanArea else { return }
        scanArea = area
        Self.log.debug("scan area \(String(describing: area), privacy: .public), rotation \(state.previewRotation, privacy: .public)")
        camera.setScanArea(area)
    }

    private func found(_ value: String) {
        finish(.text(value))
    }

    private func read(_ reading: PrismReading) {
        guard !finished, !isBeingDismissed, camera.state.running, camera.state.interruption == nil, lookup == nil else { return }
        switch reading {
        case .progress(let pages, let face):
            if let face {
                waking?.cancel()
                waking = Task { [wake] in await wake(face) }
            }
            guard failed == nil else { return }
            progress.show(pages)
            apply(camera.state)
        case .complete(let prefix):
            guard prefix != failed else { return }
            failed = nil
            progress.show(4)
            // QR stays live while we wait. A QR, dismissal or interruption
            // cancels this task, even if the transport answers later.
            lookup = Task { [weak self, resolve] in
                guard !Task.isCancelled else { return }
                let link = await resolve(prefix)
                guard let self, !Task.isCancelled, !finished, !isBeingDismissed else { return }
                lookup = nil
                if let link {
                    finish(.request(link))
                } else {
                    failed = prefix
                    progress.show(0)
                    apply(camera.state)
                }
            }
            apply(camera.state)
        }
    }

    @objc private func close() {
        if let step = analyticsStep, !finished {
            Analytics.shared.controlUsed(.close, on: step)
            Analytics.shared.onboardingLeft(step, how: .close)
        } else if let gate = analyticsGate, !finished {
            Analytics.shared.controlUsed(.close, on: .computerAdd, gate: gate)
        }
        finish(nil)
    }

    /// An external link takes the scanner's place. End the outstanding
    /// read too, so its continuation never waits on a dismissed scanner.
    func closeForLink(then next: @escaping () -> Void) {
        finish(nil, then: next)
    }

    /// The caller went away while the scanner was reading or resolving.
    func cancelRead() { finish(nil) }

    private func stop() {
        finished = true
        lookup?.cancel()
        lookup = nil
        waking?.cancel()
        waking = nil
        failed = nil
        observation?.cancel()
        camera.onCodes = nil
        camera.onPrism = nil
        camera.stop()
    }

    private func finish(_ value: Reading?, then next: (() -> Void)? = nil) {
        guard !finished else { return }
        stop()
        let onFinish = onFinish
        self.onFinish = nil
        dismiss(animated: true) {
            onFinish?(value)
            next?()
        }
    }
}

/// One of the scanner's other ways in.
struct ScannerWay {
    var title: String
    var symbol: String
    var run: () -> Void

    /// What choosing it is on the scanner: entering a link, or the step it
    /// opens.
    var control: AnalyticsEvent.Control { symbol == "link" ? .pairEnterLink : .open }
    var target: AnalyticsEvent.Place? {
        switch symbol {
        case "key": .step(.restoreAccount)
        case "server.rack": .step(.customServer)
        default: nil
        }
    }
}

/// Dims everything but the viewfinder and outlines it.
final class ScannerOverlayView: UIView {
    var viewfinder: CGRect? {
        didSet { if viewfinder != oldValue { update() } }
    }

    private let dimming = CAShapeLayer()
    private let outline = CAShapeLayer()

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        dimming.fillRule = .evenOdd
        dimming.fillColor = UIColor(Palette.scannerDimming).cgColor
        outline.fillColor = UIColor.clear.cgColor
        outline.strokeColor = UIColor.white.cgColor
        outline.lineWidth = 3
        layer.addSublayer(dimming)
        layer.addSublayer(outline)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        update()
    }

    private func update() {
        let path = UIBezierPath(rect: bounds)
        guard let viewfinder else {
            dimming.path = path.cgPath
            outline.path = nil
            return
        }
        let radius = QRScannerLayout.Metrics.viewfinderCornerRadius
        let hole = UIBezierPath(roundedRect: viewfinder, cornerRadius: radius)
        path.append(hole)
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        dimming.frame = bounds
        outline.frame = bounds
        dimming.path = path.cgPath
        outline.path = hole.cgPath
        CATransaction.commit()
    }
}

#endif
