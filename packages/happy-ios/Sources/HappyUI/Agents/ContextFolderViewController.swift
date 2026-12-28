#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// One read-only folder per screen. Back keeps the parent's pages and scroll position.
final class ContextFolderViewController: UITableViewController {
    private let client: AgentClient
    private let folder: ContextFolder
    private var entries: [ContextFolder.Entry] = []
    private var cursor: String?
    private enum State { case loading, retry, more, end }
    private var state = State.loading
    private var reading: Task<Void, Never>?
    private var opening: Task<Void, Never>?
    private var preview: FilePreview?
    private var openingRow: IndexPath?

    init(client: AgentClient, folder: ContextFolder) {
        self.client = client
        self.folder = folder
        super.init(style: .insetGrouped)
        title = folder.name ?? Strings.Files.title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    deinit {
        reading?.cancel()
        opening?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        minimalBackButton()
        tableView.accessibilityIdentifier = "task-files"
        tableView.backgroundColor = UIColor(Palette.groupedBackground)
        tableView.register(UITableViewCell.self, forCellReuseIdentifier: "row")
        loadPage()
    }

    private func loadPage() {
        guard reading == nil else { return }
        if state != .loading {
            state = .loading
            tableView.reconfigureRows(at: [IndexPath(row: entries.count, section: 0)])
        }
        reading = Task { [weak self, client, folder, cursor] in
            let page = try? await client.contents(of: folder, cursor: cursor)
            guard let self, !Task.isCancelled else { return }
            reading = nil
            let start = entries.count
            guard let page else {
                state = .retry
                tableView.reconfigureRows(at: [IndexPath(row: start, section: 0)])
                return
            }
            entries.append(contentsOf: page.entries)
            self.cursor = page.nextCursor
            state = page.nextCursor == nil ? .end : .more
            if start == 0 {
                tableView.reloadData()
                return
            }
            // Replace the trailing loading row with just the new page and its footer.
            tableView.performBatchUpdates {
                self.tableView.deleteRows(at: [IndexPath(row: start, section: 0)], with: .none)
                self.tableView.insertRows(at: (start..<self.rowCount).map { IndexPath(row: $0, section: 0) }, with: .none)
            }
        }
    }

    private var rowCount: Int { entries.count + (state == .end && !entries.isEmpty ? 0 : 1) }

    override func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { rowCount }

    override func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "row", for: indexPath)
        var content = UIListContentConfiguration.subtitleCell()
        cell.accessoryType = .none
        cell.accessoryView = nil
        cell.selectionStyle = .default
        var busy = openingRow == indexPath
        if entries.indices.contains(indexPath.row) {
            switch entries[indexPath.row] {
            case .directory(let child):
                content.text = child.name
                content.image = .icon(.ionicons("folder-outline"), size: 22)
                cell.accessoryType = .disclosureIndicator
            case .file(let file, let size):
                content.text = file.name
                content.secondaryText = size.map { ByteCountFormatter.string(fromByteCount: $0, countStyle: .file) }
                content.image = .icon(.ionicons("document-outline"), size: 22)
            }
        } else {
            switch state {
            case .loading: content.text = Strings.Vaults.loading; busy = true
            case .retry: content.text = Strings.Chat.retry
            case .more: content.text = Strings.Chat.loadMore
            case .end: content.text = Strings.Vaults.emptyReadOnly
            }
            let actionable = state == .retry || state == .more
            content.textProperties.color = actionable ? view.tintColor : UIColor(Palette.textSecondary)
            cell.selectionStyle = actionable ? .default : .none
        }
        if busy {
            let spinner = UIActivityIndicatorView(style: .medium)
            spinner.startAnimating()
            cell.accessoryView = spinner
        }
        cell.contentConfiguration = content
        return cell
    }

    override func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        guard entries.indices.contains(indexPath.row) else {
            if state == .more || state == .retry { loadPage() }
            return
        }
        switch entries[indexPath.row] {
        case .directory(let child):
            navigationController?.pushViewController(ContextFolderViewController(client: client, folder: child), animated: true)
        case .file(let file, _):
            guard opening == nil else { return }
            let preview = FilePreview(client: client, file: file)
            self.preview = preview
            openingRow = indexPath
            tableView.reconfigureRows(at: [indexPath])
            opening = Task { [weak self] in
                let controller = await preview.controller()
                guard let self, !Task.isCancelled else { return }
                opening = nil
                openingRow = nil
                self.tableView.reconfigureRows(at: [indexPath])
                guard viewIfLoaded?.window != nil, presentedViewController == nil else { return }
                guard let controller else { return Alerts.show(Strings.FileLinks.failedTitle, Strings.fileUnavailable, on: self) }
                present(controller, animated: true)
            }
        }
    }
}
#endif
