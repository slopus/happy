#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// Scoped by account and revision. Its server and image dictionaries are
/// local to this section, even when another member has the same server.
/// One glass card on Your servers: the owner and its ⋯, then its servers.
@MainActor
final class CloudAccountSection: UIView {
    private weak var host: ServersViewController?
    let entry: CloudDirectory.Entry
    /// Words here have room to wrap, so they grow further than a row's
    /// beside a pill (`CloudStageLayout.Metrics.pillTextMaxScale`), and no
    /// further than keeps the screen's title the largest.
    static let textMaxScale: CGFloat = 1.6
    static let nameStyle = TextStyle(.semiBold, size: 17, lineHeight: 22, maxScale: textMaxScale)
    static let detailStyle = TextStyle(.regular, size: 15, lineHeight: 20, maxScale: textMaxScale)
    private let glass = UIVisualEffectView(effect: UIBlurEffect(style: .systemThinMaterial))
    private let heading = StyledLabel(style: nameStyle, color: Palette.startText)
    /// The account's email under its handle: which of two alike this is.
    private let detail = StyledLabel(style: detailStyle, color: Palette.startTextSecondary)
    /// Why the account's servers aren't here.
    private let note = StyledLabel(style: detailStyle, color: Palette.startTextSecondary)
    private var separators: [UIView] = []
    private let more = UIButton(type: .system)
    let status = UIButton(type: .system)
    private var request: Task<Void, Never>?
    private(set) var home: CloudFlowDriver.Model.Home?
    private(set) var rows: [String: CloudServerRow] = [:]
    private var order: [String] = []
    private var images: [String: CloudServer.Image?] = [:]

    init(entry: CloudDirectory.Entry, host: ServersViewController) {
        self.host = host
        self.entry = entry
        super.init(frame: .zero)
        clipsToBounds = true
        layer.cornerRadius = CloudAccountSectionLayout.Metrics.radius
        layer.cornerCurve = .continuous
        glass.isUserInteractionEnabled = false
        heading.string = entry.label
        heading.accessibilityTraits = .header
        heading.accessibilityIdentifier = "cloud-account-heading"
        detail.string = entry.detail ?? ""
        detail.accessibilityIdentifier = "cloud-account-detail"
        note.accessibilityIdentifier = "cloud-group-problem"
        more.tintColor = StartViewController.Colors.text
        more.setImage(UIImage(systemName: "ellipsis"), for: .normal)
        more.accessibilityLabel = "\(Strings.Start.more), \(entry.label)"
        more.accessibilityIdentifier = "cloud-group-actions"
        more.showsMenuAsPrimaryAction = true
        more.menu = UIMenu(title: entry.label, children: [CloudAccountMenu.removal(entry, context: host.context, from: host)])
        status.contentHorizontalAlignment = .leading
        status.configurationUpdateHandler = { button in
            // Said rather than offered (loading, no servers), it is a line
            // of the card's words, never a dimmed button.
            let action = button.isEnabled
            let scale = button.traitCollection.textEnvironment?.scale
            let style = action ? CloudAccountSection.nameStyle : CloudAccountSection.detailStyle
            let drawn = scale.map { style.scaled($0) } ?? style
            let color = UIColor(action ? Palette.startText : Palette.startTextSecondary)
            button.configuration?.baseForegroundColor = color
            let icon = CloudAccountSection.detailStyle
            button.configuration?.preferredSymbolConfigurationForImage = .init(font: (scale.map { icon.scaled($0) } ?? icon).font)
            button.configuration?.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer {
                var attributes = $0
                attributes.font = drawn.font
                attributes.foregroundColor = color
                return attributes
            }
            button.alpha = button.isHighlighted ? 0.5 : 1
        }
        status.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            if self.entry.session == nil { self.host?.signIn(again: true) }
            else if home == nil { read() }
        }, for: .touchUpInside)
        registerForTraitChanges(UIView.textSizeTraits) { (section: Self, _: UITraitCollection) in
            section.status.setNeedsUpdateConfiguration()
            section.host?.view.setNeedsLayout()
        }
        for item in [glass, heading, detail, note, more, status] as [UIView] { addSubview(item) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func cancel() { request?.cancel(); request = nil }

    /// Whether it says something yet: its servers, or why they aren't here.
    var isKnown: Bool { home != nil || request != nil || status.accessibilityIdentifier != nil }

    /// The list `session` has for `entry`, and no other account's.
    static func load(_ session: CloudAccount, for entry: CloudDirectory.Entry, within limit: Duration = CloudScreens.connectLimit) async throws -> CloudFlowDriver.Model.Home {
        let result = try await CloudScreens.inTime(HappyCloud.name, limit: limit) { try await session.home() }
        guard result.account?.id == entry.me.id else { throw CloudAccountError.invalidResponse }
        var seen = Set<String>()
        let list = result.servers.filter { !$0.id.isEmpty && $0.origin != nil && seen.insert($0.id).inserted }.map { CloudFlowServer($0) }
        return CloudFlowDriver.Model.Home(waitlist: result.serverWaitlist ?? false, servers: list,
            chat: result.onboardingChat ?? false, chats: list.filter { $0.server.onboardingChatOpen == true }, account: result.account)
    }

    func show(_ home: CloudFlowDriver.Model.Home) {
        cancel()
        present(home, message: Strings.CloudDirectory.noServers, id: "cloud-group-empty", enabled: false)
    }

    /// What was read before the card showed. One that couldn't be read is
    /// asked for again under its Try Again, which a late answer replaces.
    func show(_ answer: Result<CloudFlowDriver.Model.Home, any Error>) {
        switch answer {
        case .success(let home): show(home)
        case .failure where entry.session == nil: read()
        case .failure(let error):
            cancel()
            fail(error)
            read(quietly: true)
        }
    }

    /// Reads the list again; `quietly`, with what the card says left as it
    /// is meanwhile. One confirmed empty stays so on a failure:
    /// it is being watched for its first server (`ServersViewController`),
    /// and the next read may find it.
    func read(quietly: Bool = false) {
        guard let session = entry.session else { return present(nil, message: Strings.ServerSignIn.signInAgain, id: "cloud-group-sign-in") }
        if home == nil, !quietly { present(nil, message: Strings.CloudMetadata.loading, id: "cloud-group-loading", enabled: false) }
        guard request == nil else { return }
        request = Task { [weak self, entry] in
            do {
                let home = try await Self.load(session, for: entry)
                guard let self, !Task.isCancelled, let host, host.context.account.cloudDirectory?.contains(entry) == true else { return }
                request = nil
                show(home)
            } catch {
                guard let self, !Task.isCancelled, host?.context.account.cloudDirectory?.contains(entry) == true else { return }
                request = nil
                if self.home?.servers.isEmpty == true { return }
                fail(error)
            }
        }
    }

    /// An invalid grant changes the directory itself. A read or identity
    /// error can only offer a retry for this section.
    private func fail(_ error: any Error) {
        present(nil, message: Strings.HappyCloud.tryAgain, id: "cloud-group-retry", problem: Strings.HappyCloud.failure(error))
    }

    /// One of its servers, or a new one (nil).
    func open(_ server: CloudFlowServer?) {
        guard let host, let home else { return }
        host.open(server, of: entry, home: home)
    }

    private func present(_ home: CloudFlowDriver.Model.Home?, message: String, id: String, enabled: Bool = true, problem: String = "") {
        guard let host else { return }
        self.home = home
        let listed = home?.servers ?? []
        let visible = Set(listed.map(\.server.id))
        for id in Set(rows.keys).subtracting(visible) {
            rows.removeValue(forKey: id)?.removeFromSuperview()
            images[id] = nil
        }
        var buckets = [[String]](repeating: [], count: 4)
        for item in listed {
            let server = item.server
            let joined = CloudScreens.connection(to: server, context: host.context, owner: entry) != nil
            let row = rows[server.id] ?? CloudServerRow()
            row.isGrouped = true
            if row.superview == nil { addSubview(row) }
            rows[server.id] = row
            if images[server.id] == nil || images[server.id] != .some(server.image) { picture(server, row: row) }
            row.configure(server, isHere: joined) { [weak self] in self?.open(item) }
            row.accessibilityLabel = [entry.label, row.accessibilityLabel].compactMap { $0 }.joined(separator: ", ")
            let bucket = server.onboardingChatOpen == true ? 0 : server.isPrivate == true ? 1 : joined ? 2 : 3
            buckets[bucket].append(server.id)
        }
        order = buckets.flatMap { $0 }
        note.string = problem
        var look = UIButton.Configuration.plain()
        look.title = message
        look.titleLineBreakMode = .byTruncatingTail
        look.image = enabled ? UIImage(systemName: entry.session == nil ? "person.badge.key" : "arrow.clockwise") : nil
        look.showsActivityIndicator = home == nil && !enabled
        look.imagePadding = 8
        look.contentInsets = .init(top: 0, leading: CloudAccountSectionLayout.Metrics.padding, bottom: 0, trailing: CloudAccountSectionLayout.Metrics.padding)
        status.configuration = look
        status.accessibilityLabel = "\(message), \(entry.label)"
        status.accessibilityIdentifier = id
        status.isEnabled = enabled
        status.accessibilityTraits = enabled ? .button : .staticText
        // From one state to another as off as it was, UIKit asks for no
        // update, and would draw the new words dimmed.
        status.setNeedsUpdateConfiguration()
        showStatus()
        setNeedsLayout()
        host.sectionChanged()
    }

    /// What shows under the owner: its servers, or its state.
    private func showStatus() {
        status.isHidden = !order.isEmpty
        note.isHidden = status.isHidden || note.string.isEmpty
        detail.isHidden = detail.string.isEmpty
        accessibilityElements = ([heading, detail, more, note, status] as [UIView]).filter { !$0.isHidden } + order.compactMap { rows[$0] as UIView? }
    }

    private func picture(_ server: CloudServer, row: CloudServerRow) {
        images[server.id] = .some(server.image)
        let side = CloudServerRowLayout.Metrics.picture
        row.picture.image = ThumbHashImages.image(server.image?.thumbhash) ?? AvatarPlaceholderImages.cached(seed: server.name, side: side)
            ?? AvatarPlaceholderImages.pending(side: side)
        Task { [weak self, weak row, session = entry.session] in
            var image: UIImage?
            if let picture = server.image, let data = try? await session?.image(picture) {
                image = await Task.detached { AccountPictureImages.decode(data)?.picture as? UIImage }.value
            }
            if image == nil { image = await AvatarPlaceholderImages.image(seed: server.name, side: side) }
            guard let self, let row, rows[server.id] === row, images[server.id] == .some(server.image) else { return }
            if let image { row.picture.image = image }
        }
    }

    func layout(width: CGFloat) -> CloudAccountSectionLayout {
        CloudAccountSectionLayout(width: width, title: heading.measurable, detail: detail.isHidden ? nil : detail.measurable,
                                  rowHeights: order.compactMap { rows[$0]?.height(width: width) },
                                  note: note.isHidden ? nil : note.measurable, status: status.isHidden ? nil : status.intrinsicContentSize.height,
                                  hairline: hairline, rightToLeft: effectiveUserInterfaceLayoutDirection == .rightToLeft)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let frames = layout(width: bounds.width)
        glass.setLayoutFrame(bounds)
        heading.setLayoutFrame(frames.title)
        detail.setLayoutFrame(frames.detail)
        more.setLayoutFrame(frames.more)
        note.setLayoutFrame(frames.note)
        status.setLayoutFrame(frames.status)
        for (id, frame) in zip(order, frames.rows) { rows[id]?.setLayoutFrame(frame) }
        while separators.count > frames.separators.count { separators.removeLast().removeFromSuperview() }
        while separators.count < frames.separators.count {
            let line = UIView()
            line.backgroundColor = StartViewController.Colors.text.withAlphaComponent(0.2)
            line.isUserInteractionEnabled = false
            // Over the rows, whose pressed ground runs under it.
            line.layer.zPosition = 1
            addSubview(line)
            separators.append(line)
        }
        for (line, frame) in zip(separators, frames.separators) { line.setLayoutFrame(frame) }
    }
}
#endif
