#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Finding a sticker by an emoji or words, over the conversation with the
/// system's keyboard: the panel is in the keyboard's place, so it has no
/// room to type in. A tap sends, as in the panel.
final class StickerSearchViewController: UIViewController, UISearchResultsUpdating, UISearchBarDelegate {
    private let shelf: StickerShelf
    let grid = StickerGridView(style: .stickers)
    let none = UILabel()
    private let searchController = UISearchController(searchResultsController: nil)
    private let images: Images
    private let pick: (Sticker) -> Void
    private var preview: StickerPreviewView?

    init(shelf: StickerShelf, images: Images, pick: @escaping (Sticker) -> Void) {
        self.shelf = shelf
        self.images = images
        self.pick = pick
        super.init(nibName: nil, bundle: nil)
        title = Strings.Stickers.stickersTab
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "sticker-search-page"
        grid.images = images
        grid.underBars = true
        grid.collection.keyboardDismissMode = .onDrag
        grid.onPick = { [weak self] item in if case .sticker(let sticker) = item { self?.pick(sticker) } }
        grid.onHold = { [weak self] sticker in self?.hold(sticker) }
        view.addSubview(grid)
        HeaderBar.edge(grid.collection, in: self)
        none.text = Strings.Stickers.noResults
        none.font = Fonts.ui(.regular, size: 15)
        none.textColor = UIColor(Palette.textSecondary)
        none.textAlignment = .center
        none.numberOfLines = 0
        none.isHidden = true
        view.addSubview(none)
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .close, primaryAction: UIAction { [weak self] _ in self?.dismiss(animated: true) })
        searchController.searchResultsUpdater = self
        searchController.searchBar.delegate = self
        searchController.obscuresBackgroundDuringPresentation = false
        searchController.hidesNavigationBarDuringPresentation = false
        searchController.searchBar.placeholder = Strings.Stickers.search
        searchController.searchBar.searchTextField.accessibilityIdentifier = "sticker-search-field"
        navigationItem.searchController = searchController
        navigationItem.hidesSearchBarWhenScrolling = false
        navigationItem.preferredSearchBarPlacement = .stacked
        definesPresentationContext = true
        find("")
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        searchController.searchBar.becomeFirstResponder()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let column = ChatColumn(rowWidth: view.bounds.width, sides: LayoutInsets(view.safeAreaInsets))
        grid.frame = CGRect(x: column.x, y: 0, width: column.width, height: view.bounds.height)
        none.frame = grid.frame.inset(by: UIEdgeInsets(top: view.safeAreaInsets.top, left: 32, bottom: view.bounds.midY, right: 32))
        preview?.frame = view.bounds
    }

    /// The system's controls came to a side, or left it: the grid's column follows.
    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        view.setNeedsLayout()
    }

    func updateSearchResults(for searchController: UISearchController) { find(searchController.searchBar.text ?? "") }

    /// Everything until something is typed, then what it finds.
    private func find(_ query: String) {
        let empty = query.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        let sections: [StickerGridSection]
        if empty {
            sections = StickerSearch.sections(shelf, recent: Strings.Stickers.recent, server: Strings.Stickers.serverRecent)
                .map { StickerGridSection(title: $0.title, items: $0.stickers.map { .sticker($0) }) }
        } else {
            let found = StickerSearch.find(query, in: shelf)
            sections = found.isEmpty ? [] : [StickerGridSection(title: "", items: found.map { .sticker($0) })]
        }
        grid.show(sections)
        grid.scrollToTop()
        none.isHidden = empty || !sections.isEmpty
    }

    private func hold(_ sticker: Sticker?) {
        guard let sticker else {
            preview?.removeFromSuperview()
            preview = nil
            return
        }
        let shown = preview ?? {
            let made = StickerPreviewView(images: images)
            made.frame = view.bounds
            view.addSubview(made)
            preview = made
            return made
        }()
        shown.show(sticker)
    }
}

/// A pack a sent sticker belongs to, to look at: its title, who made it
/// and its stickers, drawn as a conversation draws them. Packs are added,
/// changed and removed by asking Happy.
final class StickerPackViewController: UIViewController {
    private let session: Session
    private let packId: String
    let grid = StickerGridView(style: .pack)
    let author = UILabel()
    private let note = UILabel()
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var reading: Task<Void, Never>?

    init(session: Session, packId: String) {
        self.session = session
        self.packId = packId
        super.init(nibName: nil, bundle: nil)
        title = Strings.Stickers.pack
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit { reading?.cancel() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "sticker-pack"
        grid.images = session.images
        grid.underBars = true
        view.addSubview(grid)
        HeaderBar.edge(grid.collection, in: self)
        author.font = Fonts.ui(.regular, size: 14)
        author.textColor = UIColor(Palette.textSecondary)
        author.textAlignment = .center
        author.accessibilityIdentifier = "sticker-pack-author"
        grid.collection.addSubview(author)
        note.font = Fonts.ui(.regular, size: 15)
        note.textColor = UIColor(Palette.textSecondary)
        note.textAlignment = .center
        note.numberOfLines = 0
        note.accessibilityIdentifier = "sticker-pack-note"
        note.isHidden = true
        view.addSubview(note)
        spinner.hidesWhenStopped = true
        view.addSubview(spinner)
        read()
        NotificationCenter.default.addObserver(self, selector: #selector(retry), name: Images.retry, object: nil)
    }

    private func read() {
        guard reading == nil else { return }
        note.isHidden = true
        spinner.startAnimating()
        let (library, packId) = (session.engine.stickers, packId)
        reading = Task { [weak self] in
            let result: Result<StickerPack?, Error>
            do { result = .success(try await library.pack(packId)) } catch { result = .failure(error) }
            guard !Task.isCancelled, let self else { return }
            reading = nil
            spinner.stopAnimating()
            switch result {
            case .success(let pack?): show(pack)
            case .success(nil): say(Strings.Stickers.packUnavailable)
            case .failure: say(Strings.Stickers.loadFailed)
            }
        }
    }

    /// The server answers again: one that couldn't be read is asked for again.
    @objc private func retry() {
        guard !note.isHidden, note.text == Strings.Stickers.loadFailed else { return }
        read()
    }

    private func show(_ pack: StickerPack) {
        title = pack.title.isEmpty ? Strings.Stickers.pack : pack.title
        author.text = pack.authorName.map(Strings.Stickers.packAuthor)
        author.isHidden = pack.authorName == nil
        grid.show([StickerGridSection(title: "", items: pack.stickers.map { .sticker($0) })], top: pack.authorName == nil ? StickerMetrics.packInset : StickerMetrics.packAuthor)
    }

    private func say(_ words: String) {
        note.text = words
        note.isHidden = false
        view.setNeedsLayout()
        UIAccessibility.post(notification: .layoutChanged, argument: note)
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let column = ChatColumn(rowWidth: view.bounds.width, sides: LayoutInsets(view.safeAreaInsets))
        grid.frame = CGRect(x: column.x, y: 0, width: column.width, height: view.bounds.height)
        let shown = view.bounds.inset(by: view.safeAreaInsets)
        note.frame = shown.insetBy(dx: 32, dy: 0)
        spinner.center = CGPoint(x: shown.midX, y: shown.midY)
        author.frame = CGRect(x: StickerMetrics.packInset, y: 0, width: max(0, column.width - 2 * StickerMetrics.packInset), height: StickerMetrics.packAuthor)
    }

    /// The system's controls came to a side, or left it: the grid's column follows.
    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        view.setNeedsLayout()
    }
}
#endif
