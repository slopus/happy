#if canImport(UIKit)
import HappyCore
import UIKit
import WebKit

/// What a server's widgets' web pages are drawn with.
struct WidgetPages: Sendable {
    let client: AgentClient
    let files: WidgetBytes
    let styles: WidgetPageStyles
    /// Those running, whoever shows them now.
    var running = WidgetRunningPages()
}

/// A web page of a widget's: which, where it stands, and how it is reached.
struct WidgetPageSource {
    var widgetId: String
    var index: Int
    var digest: String
    var title: String
    /// The styles it is drawn with, as its widget names them now.
    var style: String?
    /// Where its card stands (`WidgetEmbed.spot`), and the card's element it fills.
    var spot = ""
    var element = ""

    /// Another view of the same page: the same file, in the same place.
    func isSamePage(_ other: Self) -> Bool {
        widgetId == other.widgetId && digest == other.digest && spot == other.spot && element == other.element
    }
}

/// Where a widget's `html` shows in its card. The page itself is its
/// server's (`WidgetRunningPages`): this borrows it while it is in a window
/// and gives it back when it leaves, so a list may let go of the card and
/// make another without the page noticing. The page starts when this is
/// first seen. Until it is drawn, or where it can't be, its box is its
/// title on the tinted ground.
@MainActor
final class WidgetPageView: UIView, Seeable {
    private(set) var source: WidgetPageSource
    /// What reads it, once it is in a window that has one.
    private let pages: () -> WidgetPages?
    let open: (GenUIAction) -> Void
    private let label = UILabel()
    private weak var running: WidgetRunningPage?
    private(set) var isSeen = false

    /// The page it shows now.
    var web: WKWebView? { running?.web }
    /// It is drawn, in place of its title.
    var isShown: Bool { running?.isShown == true }

    init(_ source: WidgetPageSource, title: NSAttributedString, pages: @escaping () -> WidgetPages?, open: @escaping (GenUIAction) -> Void) {
        self.source = source
        self.pages = pages
        self.open = open
        super.init(frame: .zero)
        clipsToBounds = true
        label.attributedText = title
        label.textAlignment = .center
        label.numberOfLines = 1
        addSubview(label)
        changed()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// The same file under a newer widget: a page drawn already keeps its styles.
    func update(_ source: WidgetPageSource) {
        self.source = source
        running?.source = source
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        label.frame = bounds.insetBy(dx: 12, dy: 0)
        running?.fit()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        // A page that runs shows at once, before it is looked at.
        if window == nil { running?.leave(self) } else { borrow(starting: false) }
        SeenWatch.shared.look(at: self)
    }

    func seen(_ seen: Bool) {
        isSeen = seen
        if seen { borrow(starting: true) } else { running?.unseen() }
    }

    /// Takes its page, from the card that showed it last if need be.
    private func borrow(starting: Bool) {
        guard window != nil, let pages = pages() else { return }
        guard let page = pages.running.page(for: source, at: widgetActing?.widgetAgentId, with: pages, starting: starting) else { return }
        page.show(in: self)
    }

    /// `page` shows here now, or no longer does.
    func attach(_ page: WidgetRunningPage?) {
        running = page
        changed()
    }

    /// What it shows was drawn, or lost.
    func changed() {
        label.isHidden = isShown
        backgroundColor = isShown ? nil : UIColor(GenUITone.neutral.fill)
    }
}
#endif
