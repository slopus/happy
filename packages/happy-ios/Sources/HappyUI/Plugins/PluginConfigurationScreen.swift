#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The step a plugin asks for after signing in, such as which GitHub
/// account GitHub Custom App connects: its Gen UI screen, drawn by the
/// shared renderer on the page itself (a root card bare, never a card in
/// a card), pushed in its setup sheet. A press of a button whose
/// action is `tool` is the answer, sent to the server by the button's key
/// and never run here; every other action does what it does anywhere.
/// While the answer runs the buttons are disabled and the bar spins; why
/// the last one failed sits above the screen. Cancel Setup ends it without
/// an answer. The installation is read again on every `plugins.changed`;
/// once it no longer asks anything the page goes.
final class PluginConfigurationViewController: UIViewController {
    let session: Session
    let installationId: String
    private var watch: Watch?
    private let scroll = UIScrollView()
    private let notice = UILabel.store(StoreFonts.body, Palette.text, lines: 0)
    private let block = GenUIBlockView()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private lazy var spinnerItem = UIBarButtonItem(customView: spinner)
    private lazy var cancelItem: UIBarButtonItem = {
        let item = UIBarButtonItem(title: Strings.Plugins.cancelSetup, primaryAction: UIAction { [weak self] _ in self?.cancel() })
        item.accessibilityIdentifier = "plugin-configuration-cancel"
        return item
    }()

    /// The installation as last read, with its screen.
    private(set) var detail: PluginInstallationDetail?
    private var readFailed = false
    private var reading = false
    private var readAgain = false
    /// The press whose answer is being sent: kept, with its ID, for every retry.
    private(set) var answer: PluginConfigurationAnswer?
    private var cancelling = false
    /// Why this phone's last press or cancel was refused, until the next.
    private var refusal: String?
    /// The screen planned, for the document it plans.
    private var planner: (document: GenUIRenderDocument, traits: GenUITraits, planner: GenUIPlanner)?

    init(session: Session, installationId: String) {
        self.session = session
        self.installationId = installationId
        super.init(nibName: nil, bundle: nil)
        title = Strings.Plugins.configurationTitle
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "plugin-configuration"
        view.backgroundColor = UIColor(Palette.storeGround)
        navigationItem.largeTitleDisplayMode = .never
        scroll.alwaysBounceVertical = true
        view.addSubview(scroll)
        notice.accessibilityIdentifier = "plugin-configuration-notice"
        scroll.addSubview(notice)
        block.accessibilityIdentifier = "plugin-configuration-screen"
        block.onHeight = { [weak self] _ in self?.view.setNeedsLayout() }
        block.interaction.onAction = { [weak self] key, action in self?.pressed(key, action) }
        scroll.addSubview(block)
        spinner.hidesWhenStopped = true
        // A plugins.changed, or the app back in front, reads the catalog again; each read reads this too.
        watch = session.plugins.watch { [weak self] in self?.read() }
        read()
        render()
    }

    /// Whether the person may answer: a member who can't manage plugins
    /// sees the screen with its buttons disabled.
    private var manages: Bool { session.plugins.state.catalog?.canManage != false }

    /// Whether an answer runs, here or as the server says.
    var isSubmitting: Bool { answer != nil || detail?.installation.status == .submitting }

    // MARK: Reading

    /// One read at a time; asked again meanwhile, it reads once more after.
    func read() {
        guard !reading else { readAgain = true; return }
        reading = true
        let (client, id) = (session.client, installationId)
        Task { @MainActor [weak self] in
            let result: Result<PluginInstallationDetail, Error>
            do { result = .success(try await client.pluginInstallation(id)) } catch { result = .failure(error) }
            guard let self else { return }
            reading = false
            switch result {
            case .success(let read):
                let changed = read.installation.status != detail?.installation.status
                detail = read
                readFailed = false
                // A press settled: the server's word on it replaces this phone's.
                if changed, answer == nil { refusal = nil }
            case .failure:
                readFailed = detail == nil
            }
            if readAgain { readAgain = false; read() }
            render()
        }
    }

    // MARK: Drawing

    private func render() {
        guard isViewLoaded else { return }
        typealias Text = Strings.Plugins
        if let detail, !detail.installation.isConfiguring {
            // Done, or cancelled elsewhere: nothing is left to ask.
            leave()
            return
        }
        let submitting = isSubmitting
        if submitting {
            spinner.startAnimating()
            navigationItem.rightBarButtonItem = spinnerItem
        } else {
            spinner.stopAnimating()
            navigationItem.rightBarButtonItem = manages ? cancelItem : nil
        }
        cancelItem.isEnabled = !cancelling
        let error = refusal ?? detail?.configuration?.error
        if submitting {
            notice.text = Text.connectingNote
            notice.textColor = UIColor(Palette.settingsSecondary)
        } else if let error {
            notice.text = error
            notice.textColor = UIColor(Palette.textDestructive)
        } else if detail == nil {
            notice.text = readFailed ? "\(Text.configurationLoadFailed) \(Text.tryAgain)." : Text.loading
            notice.textColor = UIColor(Palette.settingsSecondary)
        } else if detail?.configuration?.screen == nil {
            notice.text = Text.configurationLoadFailed
            notice.textColor = UIColor(Palette.settingsSecondary)
        } else {
            notice.text = nil
        }
        notice.isHidden = notice.text?.isEmpty != false
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let width = scroll.readableColumn(width: view.bounds.width)
        if let document = detail?.configuration?.screen {
            let traits = GenUITraits(text: nil, displayScale: traitCollection.displayScale, bleed: PluginConfigurationLayout.Metrics.margin)
            let planner = planner.flatMap { $0.document == document && $0.traits == traits ? $0.planner : nil } ?? GenUIPlanner(document: document, traits: traits, bare: true)
            self.planner = (document, traits, planner)
            let runs = GenUIRuns(host: .configuration(answering: manages && !isSubmitting && !cancelling), sends: false)
            block.show(planner, width: PluginConfigurationLayout.screenWidth(width), identity: "plugin-configuration/\(installationId)", files: nil, runs: runs)
            block.isHidden = false
        } else {
            block.isHidden = true
        }
        let screenHeight = block.isHidden ? 0 : block.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        let layout = PluginConfigurationLayout(width: width, notice: notice.isHidden ? nil : .label(notice), screenHeight: screenHeight)
        notice.frame = layout.notice ?? .zero
        block.frame = layout.screen
        scroll.contentSize = CGSize(width: width, height: layout.contentHeight)
    }

    // MARK: Acts

    /// A press on the screen: a `tool` action is the answer; anything else
    /// runs as it does on any Gen UI.
    private func pressed(_ key: String, _ action: GenUIAction) {
        guard PluginConfiguration.submits(action) else {
            GenUIActionRunner.run(action, session: session, from: self)
            return
        }
        submit(key)
    }

    /// Sends the element `key` as the answer, under one ID for every try.
    func submit(_ key: String) {
        guard !isSubmitting, !cancelling else { return }
        let answer = PluginConfigurationAnswer(element: key)
        self.answer = answer
        refusal = nil
        render()
        Haptics.play(.pick)
        let (client, id) = (session.client, installationId)
        Task { @MainActor [weak self] in
            do {
                let installation = try await client.submitPluginConfiguration(id, answer: answer)
                guard let self else { return }
                // `submitting` now; plugins.changed tells how it ends.
                if let detail { self.detail = PluginInstallationDetail(installation: installation, configuration: detail.configuration) }
            } catch {
                guard let self else { return }
                refusal = Strings.Plugins.configurationWords(error)
            }
            guard let self else { return }
            self.answer = nil
            render()
            read()
        }
    }

    /// Ends the setup without an answer.
    func cancel() {
        guard !isSubmitting, !cancelling else { return }
        cancelling = true
        refusal = nil
        render()
        let id = installationId
        Task { @MainActor [weak self] in
            guard let self else { return }
            do {
                let installation = try await session.plugins.write { try await $0.cancelPluginConfiguration(id) }
                detail = PluginInstallationDetail(installation: installation, configuration: nil)
            } catch {
                Alerts.show(Strings.Plugins.cancelSetupFailed, Strings.Plugins.configurationWords(error), on: self)
            }
            cancelling = false
            render()
        }
    }

    /// Back to the setup sheet, which shows how it stands now.
    private func leave() {
        guard let navigation = navigationController, navigation.topViewController === self else { return }
        navigation.popViewController(animated: true)
    }
}
#endif
