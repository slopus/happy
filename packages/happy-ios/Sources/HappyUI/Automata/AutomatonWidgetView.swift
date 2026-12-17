#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import QuickLook
import UIKit
import WebKit

/// What every widget on one canvas reads from: its automaton's canvas, the
/// bytes behind its widgets, and the screen that shows a file.
@MainActor
final class AutomatonCanvasContext {
    let automatonId: String
    let feed: AutomatonCanvasFeed
    let bytes: AutomatonCanvasBytes
    let images: Images?
    let syntax: CodeSyntaxService
    weak var presenter: UIViewController?

    init(automatonId: String, feed: AutomatonCanvasFeed, bytes: AutomatonCanvasBytes, images: Images?, syntax: CodeSyntaxService) {
        self.automatonId = automatonId
        self.feed = feed
        self.bytes = bytes
        self.images = images
        self.syntax = syntax
    }
}

/// What a widget's body shows: one per content kind.
@MainActor
protocol AutomatonWidgetContent: UIView {
    /// Room around it inside the body.
    var padding: CGFloat { get }
    /// It draws its own card, so the body fills none behind it.
    var carded: Bool { get }
    func show(_ widget: AutomataWire.Widget)
}

/// A widget at its grid frame (`AutomatonWidgetLayout`): its title as a
/// caption over its body, a dot while it waits on a person, and its
/// content, which is the existing view for its kind. Its frame never
/// changes as the canvas pans and zooms; the canvas's one transform does.
final class AutomatonWidgetView: UIView {
    private(set) var widget: AutomataWire.Widget
    private let caption = UILabel()
    private let badge = UIView()
    private let body = UIView()
    private var accessory: AutomatonPillView?
    /// An activity's own title, when the widget has none.
    private var heading: String?
    private let content: AutomatonWidgetContent

    init(widget: AutomataWire.Widget, context: AutomatonCanvasContext) {
        self.widget = widget
        content = Self.content(widget, context: context)
        super.init(frame: .zero)
        caption.font = Fonts.ui(.semiBold, size: 13)
        caption.textColor = UIColor(Palette.textSecondary)
        badge.backgroundColor = UIColor(GenUITone.accent.ink)
        badge.layer.cornerRadius = AutomatonWidgetLayout.Metrics.badge / 2
        body.layer.cornerRadius = AutomatonWidgetLayout.Metrics.radius
        body.layer.cornerCurve = .continuous
        body.clipsToBounds = true
        body.addSubview(content)
        for view in [caption, body, badge] { addSubview(view) }
        if let activity = content as? AutomatonActivityContent {
            activity.onHeader = { [weak self] title, status in self?.showHeader(title, status: status) }
        }
        applyBody()
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.applyBody() }
        accessibilityIdentifier = "automaton-widget:\(widget.id)"
        show(widget)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// The widget as the canvas has it now; a widget of another kind is a
    /// new view (`kindChanged`).
    func show(_ widget: AutomataWire.Widget) {
        self.widget = widget
        caption.text = widget.title ?? heading
        caption.isHidden = caption.text?.isEmpty != false
        badge.isHidden = !widget.needsInput
        content.show(widget)
        setNeedsLayout()
    }

    func kindChanged(_ widget: AutomataWire.Widget) -> Bool { widget.content.kind != self.widget.content.kind }

    private func showHeader(_ title: String, status: AutomataWire.Status?) {
        heading = title
        if let status {
            let pill = accessory ?? AutomatonPillView()
            if accessory == nil { addSubview(pill); accessory = pill }
            pill.show(state: status.state, outcome: status.outcome, pill: status.status)
        }
        show(widget)
    }

    private func applyBody() {
        body.backgroundColor = content.carded ? .clear : UIColor(Palette.cardFill)
        // A card's own edge lies on the body's, which still closes it where it scrolls past.
        body.layer.borderWidth = 1
        body.layer.borderColor = UIColor(Palette.divider).resolvedColor(with: traitCollection).cgColor
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let captionText = caption.isHidden ? nil : Measurable { [caption] width in caption.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)) }
        let layout = AutomatonWidgetLayout(size: bounds.size, caption: captionText, accessory: accessory?.sizeThatFits(.zero),
                                           needsInput: widget.needsInput, padding: content.padding)
        caption.frame = layout.caption ?? .zero
        accessory?.frame = layout.accessory ?? .zero
        badge.frame = layout.badge ?? .zero
        body.frame = layout.body
        content.frame = layout.content.offsetBy(dx: -layout.body.minX, dy: -layout.body.minY)
    }

    private static func content(_ widget: AutomataWire.Widget, context: AutomatonCanvasContext) -> AutomatonWidgetContent {
        switch widget.content {
        case .genui: AutomatonGenUIContent(widgetId: widget.id, context: context)
        case .activity: AutomatonActivityContent(context: context)
        case .html: AutomatonHTMLContent(widgetId: widget.id, context: context)
        case .markdown: AutomatonMarkdownContent(widgetId: widget.id, context: context)
        case .file: AutomatonFileContent(widgetId: widget.id, context: context)
        case .unknown: AutomatonEmptyContent()
        }
    }
}

// MARK: Gen UI

/// A `genui` widget: its card drawn as a direct `gen_ui` card is
/// (`GenUIBlockView`), its form answered through the canvas, the card
/// scrolling inside the widget when it is the taller.
final class AutomatonGenUIContent: UIView, AutomatonWidgetContent {
    let padding: CGFloat = 0
    let carded = true
    private let scroll = UIScrollView()
    let block = GenUIBlockView()
    private let widgetId: String
    private let context: AutomatonCanvasContext
    private var document: (render: JSONValue, planner: GenUIPlanner)?
    private var form: GenUIForm?
    private var files: AutomatonCanvasFiles?
    private var height: CGFloat = 0

    init(widgetId: String, context: AutomatonCanvasContext) {
        self.widgetId = widgetId
        self.context = context
        super.init(frame: .zero)
        scroll.showsVerticalScrollIndicator = false
        scroll.alwaysBounceVertical = false
        scroll.contentInsetAdjustmentBehavior = .never
        addSubview(scroll)
        scroll.addSubview(block)
        block.onHeight = { [weak self] height in
            self?.height = height
            self?.setNeedsLayout()
        }
        block.interaction.onAction = { [weak self] key, action in self?.run(action, key: key) }
        let (bytes, id) = (context.bytes, widgetId)
        files = AutomatonCanvasFiles { index in try await bytes.media(id, index: index) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private var identity: String { "automaton/\(context.automatonId)/\(widgetId)" }

    func show(_ widget: AutomataWire.Widget) {
        guard case .genui(let render?, _, let state) = widget.content else { return }
        if document?.render != render, let parsed = GenUIRenderDocument.parse(render) {
            let traits = GenUITraits(text: traitCollection.textEnvironment, displayScale: traitCollection.displayScale)
            document = (render, GenUIPlanner(document: parsed, traits: traits, framed: true, statusInset: GenUIMetrics.cardPadding))
        }
        guard document != nil, let parsed = GenUIRenderDocument.parse(render) else { return }
        if parsed.isForm {
            let form = GenUIForm.of(identity: identity)
            let (feed, id) = (context.feed, widgetId)
            form.sender = { element, values in Self.reply(await feed.submit(widgetId: id, element: element, values: values)) }
            form.update(document: parsed, state: state, served: true, call: nil)
            self.form = form
            block.form = form
        } else {
            form = nil
            block.form = nil
        }
        setNeedsLayout()
    }

    /// The canvas's answer, as a call's form hears its server's.
    nonisolated static func reply(_ reply: AutomataWire.FormReply) -> GenUIFormReply {
        func form(_ widget: AutomataWire.Widget) -> GenUIFormState? {
            if case .genui(_, _, let form) = widget.content { return form }
            return nil
        }
        switch reply {
        case .taken(let widget): return form(widget).map(GenUIFormReply.taken) ?? .failed
        case .answered(let widget), .replaced(let widget): return form(widget).map(GenUIFormReply.closed) ?? .refused(code: "replaced", message: nil)
        case .invalid(let fields): return .invalid(fields)
        case .refused(let code, let message): return .refused(code: code, message: message)
        case .failed: return .failed
        }
    }

    private func run(_ action: GenUIAction, key: String) {
        switch action {
        case .submit: form?.submit(element: key)
        case .open(let link): if let url = URL(string: link), ["http", "https"].contains(url.scheme) { UIApplication.shared.open(url) }
        case .copy(let text): UIPasteboard.general.string = text
        default: break
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        scroll.frame = bounds
        if let planner = document?.planner, bounds.width > 0 {
            var runs = GenUIRuns(host: GenUIHost(server: .cluster, origin: false, secretActions: false, plugins: false), sends: false)
            runs.submits = form != nil
            block.show(planner, width: bounds.width, identity: identity, files: files, runs: runs)
        }
        block.frame = CGRect(x: 0, y: 0, width: bounds.width, height: height)
        scroll.contentSize = block.frame.size
    }
}

// MARK: Activity

/// An `activity` widget: one of its automaton's tree's activities, its
/// card as the Activity page draws it without its author: the activity's
/// title and pill in the caption, its card under them.
final class AutomatonActivityContent: UIView, AutomatonWidgetContent {
    let padding: CGFloat = 0
    let carded = true
    var onHeader: ((String, AutomataWire.Status?) -> Void)?
    private let scroll = UIScrollView()
    private let block = GenUIBlockView()
    private let context: AutomatonCanvasContext
    private var read: (activityId: String, version: String)?
    private var planner: GenUIPlanner?
    private var files: AutomatonCanvasFiles?
    private var height: CGFloat = 0
    private var loading: Task<Void, Never>?

    init(context: AutomatonCanvasContext) {
        self.context = context
        super.init(frame: .zero)
        scroll.showsVerticalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        addSubview(scroll)
        scroll.addSubview(block)
        block.onHeight = { [weak self] height in
            self?.height = height
            self?.setNeedsLayout()
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { loading?.cancel() }

    /// Read again whenever the widget changes: the server places and
    /// moves an open activity's card as it is written.
    func show(_ widget: AutomataWire.Widget) {
        guard case .activity(let activityId) = widget.content, read.map({ $0 != (activityId, widget.version) }) ?? true else { return }
        read = (activityId, widget.version)
        let bytes = context.bytes
        files = AutomatonCanvasFiles { index in try await bytes.activityMedia(activityId, index: index) }
        let traits = GenUITraits(text: traitCollection.textEnvironment, displayScale: traitCollection.displayScale)
        loading?.cancel()
        loading = Task { [weak self] in
            guard let activity = try? await bytes.activity(activityId), !Task.isCancelled else { return }
            let status = activity["state"]?.stringValue.map { state in
                AutomataWire.Status(state: state, outcome: activity["outcome"]?.stringValue, title: activity["title"]?.stringValue ?? "",
                                    summary: activity["summary"]?.stringValue ?? "",
                                    status: activity["status"].flatMap { $0.objectValue == nil ? nil : AutomataWire.Status.Pill(label: $0["label"]?.stringValue, icon: $0["icon"]?.stringValue) },
                                    updatedAt: activity["updatedAt"]?.numberValue ?? 0)
            }
            let planner = activity["render"].flatMap(GenUIRenderDocument.parse).map { GenUIPlanner(document: $0, traits: traits, framed: true) }
            guard let self else { return }
            self.planner = planner
            onHeader?(activity["title"]?.stringValue ?? "", status)
            setNeedsLayout()
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        scroll.frame = bounds
        if let planner, bounds.width > 0 {
            var runs = GenUIRuns(host: GenUIHost(server: .cluster, origin: false, secretActions: false, plugins: false), sends: false)
            runs.messageOnly = true
            block.show(planner, width: bounds.width, identity: "activity/\(read?.activityId ?? "")", files: files, runs: runs)
        }
        block.frame = CGRect(x: 0, y: 0, width: bounds.width, height: height)
        scroll.contentSize = block.frame.size
    }
}

// MARK: Markdown

/// A `markdown` widget: its text in the chat's own markdown, planned off
/// the main thread at the widget's width, scrolling when it is the taller.
final class AutomatonMarkdownContent: UIView, AutomatonWidgetContent {
    let padding = AutomatonWidgetLayout.Metrics.padding
    let carded = false
    private let scroll = UIScrollView()
    private let plan = ChatPlanView()
    private let widgetId: String
    private let context: AutomatonCanvasContext
    private var text: String?
    private var planned: (text: String, width: CGFloat)?
    private var planning: Task<Void, Never>?

    init(widgetId: String, context: AutomatonCanvasContext) {
        self.widgetId = widgetId
        self.context = context
        super.init(frame: .zero)
        scroll.showsVerticalScrollIndicator = false
        scroll.contentInsetAdjustmentBehavior = .never
        addSubview(scroll)
        scroll.addSubview(plan)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { planning?.cancel() }

    func show(_ widget: AutomataWire.Widget) {
        guard case .markdown(let text?) = widget.content, text != self.text else { return }
        self.text = text
        setNeedsLayout()
    }

    nonisolated static func plan(_ text: String, id: String, width: CGFloat, environment: TextEnvironment?, syntax: CodeSyntaxService) -> ChatRowPlan {
        let markdown = MarkdownPiece(text, color: Palette.text, diagrams: ChatMermaidHeights(row: id), syntax: syntax, in: environment,
                                     body: ChatTextStyles.text, header: ChatTextStyles.header, ground: Palette.cardFill)
        let layout = MarkdownLayout(width: width, blocks: markdown.blocks, gap: MessageLayout.Metrics.blockGap)
        let drawn = markdown.draw(layout, origin: .zero)
        return ChatRowPlan(id: id, size: layout.size, items: drawn.items, hits: drawn.hits, accessibilityLabel: text)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        scroll.frame = bounds
        guard let text, bounds.width > 0, planned.map({ $0 != (text, bounds.width) }) ?? true else { return }
        planned = (text, bounds.width)
        let (id, width, environment, syntax) = ("canvas-\(widgetId)", bounds.width, traitCollection.textEnvironment, context.syntax)
        planning?.cancel()
        planning = Task { [weak self] in
            let plan = await Task.detached(priority: .userInitiated) { Self.plan(text, id: id, width: width, environment: environment, syntax: syntax) }.value
            guard let self, !Task.isCancelled else { return }
            self.plan.apply(plan)
            self.plan.frame = CGRect(origin: .zero, size: plan.size)
            scroll.contentSize = plan.size
        }
    }
}

// MARK: HTML

/// An `html` widget: its page, read from the widget's route, run in a web
/// view of its own that keeps nothing and goes nowhere.
final class AutomatonHTMLContent: UIView, AutomatonWidgetContent, WKNavigationDelegate {
    let padding: CGFloat = 0
    let carded = false
    private let web: WKWebView
    private let widgetId: String
    private let context: AutomatonCanvasContext
    private var digest: String?
    private var loading: Task<Void, Never>?

    init(widgetId: String, context: AutomatonCanvasContext) {
        self.widgetId = widgetId
        self.context = context
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        configuration.mediaTypesRequiringUserActionForPlayback = .all
        web = WKWebView(frame: .zero, configuration: configuration)
        super.init(frame: .zero)
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.navigationDelegate = self
        addSubview(web)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { loading?.cancel() }

    func show(_ widget: AutomataWire.Widget) {
        guard case .html(let digest, _) = widget.content, digest != self.digest else { return }
        self.digest = digest
        let (bytes, id) = (context.bytes, widgetId)
        loading?.cancel()
        loading = Task { [weak self] in
            guard let page = try? await bytes.html(id), !Task.isCancelled else { return }
            self?.web.loadHTMLString(page, baseURL: nil)
        }
    }

    /// Only its own page loads; a link it follows opens nothing here.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction) async -> WKNavigationActionPolicy {
        navigationAction.navigationType == .other && navigationAction.targetFrame?.isMainFrame != false ? .allow : .cancel
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        web.frame = bounds
    }
}

// MARK: File

/// A `file` widget: the chat's file card, which opens the file in the
/// system's preview once it is read.
final class AutomatonFileContent: UIView, AutomatonWidgetContent, QLPreviewControllerDataSource {
    let padding = AutomatonWidgetLayout.Metrics.padding
    let carded = false
    private let plan = ChatPlanView()
    private let widgetId: String
    private let context: AutomatonCanvasContext
    private var file: (digest: String, name: String, mediaType: String, size: Int)?
    private var opening: Task<Void, Never>?
    private var previewed: URL?

    init(widgetId: String, context: AutomatonCanvasContext) {
        self.widgetId = widgetId
        self.context = context
        super.init(frame: .zero)
        plan.isUserInteractionEnabled = false
        addSubview(plan)
        addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(open)))
        isAccessibilityElement = true
        accessibilityTraits = .button
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ widget: AutomataWire.Widget) {
        guard case .file(let digest, let name, let mediaType, let size) = widget.content else { return }
        file = (digest, name, mediaType, size)
        accessibilityLabel = name
        accessibilityHint = Strings.Automata.open
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let file else { return }
        let frame = AutomatonWidgetLayout.fileCard(in: bounds, height: ResultCardLayout.height)
        let card = ChatMediaPlan.Card(glyph: .ionicons("document-outline"), title: file.name,
                                      detail: Strings.fileDetail(kind: "file", mimeType: file.mediaType, size: Double(file.size)), action: .openMedia(""))
        let drawn = ChatMediaPlan.draw(card, in: frame, environment: traitCollection.textEnvironment)
        plan.apply(ChatRowPlan(id: "canvas-file-\(widgetId)", size: bounds.size, items: drawn.items))
        plan.frame = bounds
    }

    /// Read once into the caches under its digest, then shown.
    @objc private func open() {
        guard let file, opening == nil else { return }
        let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("Automata", isDirectory: true).appendingPathComponent(file.digest, isDirectory: true)
        let url = folder.appendingPathComponent(file.name.isEmpty ? "file" : (file.name as NSString).lastPathComponent)
        let (bytes, id) = (context.bytes, widgetId)
        opening = Task { [weak self] in
            defer { self?.opening = nil }
            if !FileManager.default.fileExists(atPath: url.path) {
                guard let data = try? await bytes.file(id) else { return }
                try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                guard (try? data.write(to: url, options: .atomic)) != nil else { return }
            }
            guard let self, let presenter = context.presenter else { return }
            previewed = url
            let preview = QLPreviewController()
            preview.dataSource = self
            presenter.present(preview, animated: true)
        }
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }

    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> QLPreviewItem {
        (previewed ?? URL(fileURLWithPath: "/")) as NSURL
    }
}

// MARK: Unknown

/// A kind this app doesn't know: its caption over an empty card.
final class AutomatonEmptyContent: UIView, AutomatonWidgetContent {
    let padding = AutomatonWidgetLayout.Metrics.padding
    let carded = false
    private let label = UILabel()

    override init(frame: CGRect) {
        super.init(frame: frame)
        label.text = Strings.Automata.empty
        label.font = Fonts.ui(.regular, size: 13)
        label.textColor = UIColor(Palette.textSecondary)
        label.textAlignment = .center
        label.numberOfLines = 0
        addSubview(label)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ widget: AutomataWire.Widget) {}

    override func layoutSubviews() {
        super.layoutSubviews()
        label.frame = bounds
    }
}
#endif
