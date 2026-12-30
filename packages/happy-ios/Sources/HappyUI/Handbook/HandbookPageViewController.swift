#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit

/// One page of the handbook, pushed from the Handbook page: its latest
/// Markdown, drawn as an artifact's Markdown is (`ArtifactViewController`).
/// A quiet note over it says when agents don't follow that text yet, and
/// why where the server says. Read again when an event names it.
final class HandbookPageViewController: UIViewController {
    private let session: Session
    private var item: HandbookItem
    private let note = UILabel()
    private let banner = UIView()
    private let rule = UIView()
    private let message = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var child: UIViewController?
    /// What the shown text is: its revision, or its seq.
    private var shown: String?
    private var loading: Task<Void, Never>?
    private var following: Task<Void, Never>?

    init(session: Session, item: HandbookItem) {
        self.session = session
        self.item = item
        super.init(nibName: nil, bundle: nil)
        title = item.title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit {
        loading?.cancel()
        following?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "handbook-page"
        banner.backgroundColor = UIColor(Palette.surface)
        note.font = Fonts.ui(.regular, size: HandbookPageMetrics.textSize)
        note.textColor = UIColor(Palette.settingsSecondary)
        note.numberOfLines = 0
        note.accessibilityIdentifier = "handbook-page-note"
        rule.backgroundColor = UIColor(Palette.groupedSeparator)
        message.font = Fonts.ui(.regular, size: 15)
        message.textColor = UIColor(Palette.settingsSecondary)
        message.textAlignment = .center
        message.numberOfLines = 0
        message.accessibilityIdentifier = "handbook-page-message"
        spinner.hidesWhenStopped = true
        for view in [banner, note, rule, message, spinner] { self.view.addSubview(view) }
        showNote()
        load()
        let store = session.engine.spaces
        let id = item.id
        following = Task { [weak self] in
            let events = await store.events(matching: [Handbook.events], onResume: true)
            for await event in events {
                if case .event(let value) = event, (value["payload"] ?? value)["id"]?.stringValue != id { continue }
                self?.load()
            }
        }
    }

    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        // UIKit doesn't always lay the screen out again when the bar's room changes.
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let safe = view.safeAreaInsets
        let scale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        let measured = note.text.map { _ in
            Measurable { [note] width in note.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)) }
        }
        let layout = HandbookPageLayout(bounds: view.bounds.size, top: safe.top, left: safe.left, right: safe.right, maxWidth: ContentWidth.maxWidth,
                                        hairline: 1 / scale, note: measured, scale: scale)
        for view in [banner, note, rule] { view.isHidden = layout.banner == nil }
        banner.frame = layout.banner ?? .zero
        note.frame = layout.text ?? .zero
        rule.frame = layout.rule ?? .zero
        child?.view.frame = layout.content
        message.frame = layout.content.insetBy(dx: 24, dy: 24)
        spinner.center = CGPoint(x: layout.content.midX, y: layout.content.midY)
    }

    /// The note over the page: agents don't follow its latest text yet.
    private func showNote() {
        note.text = item.isFollowed ? nil : Strings.Handbook.notFollowed(item.publishError)
        view.setNeedsLayout()
    }

    private func load() {
        loading?.cancel()
        if child == nil { spinner.startAnimating() }
        let (client, item) = (session.client, item)
        loading = Task { [weak self] in
            do {
                // As agents follow it, which is its latest text but where they don't yet.
                var page = try await client.handbookPage(item.id)
                if !page.item.isFollowed, page.item.draftSeq > 0 {
                    page = try await client.handbookPage(item.id, seq: page.item.draftSeq)
                    page.revision = nil
                }
                try Task.checkCancellation()
                self?.show(page)
            } catch is CancellationError {
            } catch {
                self?.show(failure: error)
            }
        }
    }

    private func show(_ page: HandbookPage) {
        spinner.stopAnimating()
        item = page.item
        title = item.title
        showNote()
        let key = page.revision.map { "r\($0)" } ?? "s\(page.item.draftSeq)"
        guard let markdown = page.markdown, !markdown.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            removeChild()
            message.text = Strings.Handbook.pageEmpty
            shown = key
            return
        }
        guard shown != key || child == nil else { return }
        shown = key
        message.text = nil
        removeChild()
        let bytes = Data(markdown.utf8)
        let file = AgentWire.ArtifactVersion.File(path: "\(item.id).md", mimeType: "text/markdown", size: Double(bytes.count))
        let version = AgentWire.ArtifactVersion(artifactId: item.id, number: page.revision ?? 0, title: item.title, entry: file, files: [file])
        let files = ArtifactMedia.Files(resource: "handbook/\(item.id)/\(key)") { path, _ in
            path == file.path ? HTTP1Response(status: 200, headers: ["Content-Type": "text/markdown"], body: bytes) : HTTP1Response(status: 404)
        }
        let controller = ArtifactViewController(session: session, vault: .init(surfaceId: "handbook", entryId: item.id, version: version, files: files, app: false))
        addChild(controller)
        view.insertSubview(controller.view, belowSubview: banner)
        controller.didMove(toParent: self)
        child = controller
        view.setNeedsLayout()
    }

    private func show(failure error: any Error) {
        spinner.stopAnimating()
        guard child == nil else { return }
        message.text = Strings.Handbook.pageFailed
    }

    private func removeChild() {
        guard let child else { return }
        child.willMove(toParent: nil)
        child.view.removeFromSuperview()
        child.removeFromParent()
        self.child = nil
    }
}
#endif
