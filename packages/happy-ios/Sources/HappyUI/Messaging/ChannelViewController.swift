#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit
import UltraList

enum MessagingScreens {
    @MainActor static func replace(_ current: UIViewController, with channel: ChannelViewController) {
        guard let navigation = current.navigationController, navigation.topViewController === current else { return }
        navigation.setViewControllers(Array(navigation.viewControllers.dropLast()) + [channel], animated: true)
    }
}

/// A Happy Messaging channel or DM, as desktop shows one: the header names
/// it ("# name" over its topic, or the people in a DM) with its members a
/// tap away, the transcript runs newest at the foot (each group under its
/// author's face, the person's own on a tint, "New messages" over the
/// first they hadn't read when it opened), and the composer rides the
/// keyboard with an `@` picker of the channel's members. What is read is
/// marked read once the reader is at the foot. A hold on a message offers
/// Copy, Mark unread from here, and for one's own Edit and Delete; on one
/// not sent, Send again and Discard.
final class ChannelViewController: UIViewController, AgentInputCardDelegate {
    let session: Session
    let channelId: String
    private let library: MessagingLibrary
    private let feed: ChannelFeed
    let list = CardListView()
    let card: AgentInputCardView
    private let filePicker: ChannelFilePicker
    private lazy var channelMedia = ChannelMedia(session: session, channelId: channelId, host: self)
    private var drafts: [MessagingDraftFile] = []
    private var preparingFiles = false
    private let mentions: MentionPalette
    private let keyboardTracker = UIView()
    private var pipeline: ApplyPipeline<ChannelInput, PipelineRows.Applied, Output>?
    private var following: [Task<Void, Never>] = []
    private var joined: MessagingWire.JoinedChannel?
    private var people: [String: TeamUser] = [:]
    private var feedState = ChannelFeed.State()
    /// The read state as the channel opened: where "New messages" goes.
    private var readSeqAtOpen: Int?
    private var hasOpeningRead = false
    private var dividerDecided = false
    /// The people picked in the draft, by ID, with their names.
    private var picked: [String: String] = [:]
    private var lastReadSent: Int?
    private var visible = false
    /// Marked unread here: nothing is marked read again until the reader scrolls.
    private var holdsUnread = false
    private var firstApply = true
    private var keyboardTop: CGFloat?

    struct Output: Sendable {
        var items: [CardItem]
        var width: CGFloat
        var replan: @Sendable (CGFloat) -> [CardItem]
    }

    init(session: Session, channelId: String, title: String? = nil) {
        self.session = session
        self.channelId = channelId
        library = session.engine.messaging
        feed = session.engine.messaging.feed(for: channelId)
        card = AgentInputCardView(configuration: AgentInputCardConfiguration(placeholder: Strings.Messaging.newMessage, showsAdd: true, addAccessibilityLabel: Strings.Messaging.attach))
        filePicker = ChannelFilePicker(directory: session.engine.messaging.attachmentDirectory)
        mentions = MentionPalette(images: session.images)
        super.init(nibName: nil, bundle: nil)
        self.title = title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit` (see `Watch`).
    deinit {
        following.forEach { $0.cancel() }
        pipeline?.cancel()
        let left = drafts
        if !left.isEmpty { Task.detached { left.forEach { $0.remove() } } }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        followsTextSize()
        view.backgroundColor = UIColor(Palette.groupedGround)
        view.accessibilityIdentifier = "channel"
        list.accessibilityIdentifier = "channel-list"
        list.list.bottomGravity = ListBottomGravity(followBudget: .infinity)
        view.addSubview(list)
        HeaderBar.edge(list.edge, in: self)
        list.onScroll = { [weak self] in self?.scrolled() }
        list.menu = { [weak self] id in self?.menu(id) }
        list.makeOverlay = { [weak self] overlay, id in self?.makeOverlay(overlay, rowId: id) }
        list.accessibilityActions = { [weak self] id in
            guard let message = self?.message(id), message.status == .active else { return [] }
            return message.attachments.map { file in
                UIAccessibilityCustomAction(name: file.name, actionHandler: { [weak self] _ in
                    guard let self else { return false }
                    self.channelMedia.open(file)
                    return true
                })
            }
        }
        list.list.onUserScrollDelta = { [weak self] _, _ in self?.holdsUnread = false }

        card.delegate = self
        filePicker.onPreparing = { [weak self] value in
            self?.preparingFiles = value
            self?.updatePrimary()
        }
        filePicker.onFiles = { [weak self] files in
            guard let self else { Task.detached { files.forEach { $0.remove() } }; return }
            drafts.append(contentsOf: files)
            updatePrimary()
        }
        view.addSubview(card)
        mentions.onPick = { [weak self] person in self?.mentioned(person) }
        mentions.onChange = { [weak self] in self?.view.setNeedsLayout() }
        view.addSubview(mentions.list)

        keyboardTracker.isHidden = true
        keyboardTracker.isUserInteractionEnabled = false
        keyboardTracker.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(keyboardTracker)
        view.keyboardLayoutGuide.followsUndockedKeyboard = false
        NSLayoutConstraint.activate([
            keyboardTracker.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            keyboardTracker.widthAnchor.constraint(equalToConstant: 1),
            keyboardTracker.topAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            keyboardTracker.heightAnchor.constraint(equalToConstant: 1),
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardWillChange(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)

        let members = UIBarButtonItem(image: Glyphs.image("users", size: 22), style: .plain, target: self, action: #selector(openSettings))
        members.accessibilityLabel = Strings.Messaging.members
        members.accessibilityIdentifier = "channel-members"
        navigationItem.rightBarButtonItem = members

        let pipeline = ApplyPipeline<ChannelInput, PipelineRows.Applied, Output>(
            input: currentInput(),
            state: PipelineRows.Applied(),
            derive: { input, applied in Self.derive(input, applied: applied) },
            apply: { [weak self] output in self?.show(output) ?? false }
        )
        self.pipeline = pipeline
        let (feed, library) = (feed, library)
        following.append(Task { [weak self] in
            for await state in await library.states() {
                guard let self, !Task.isCancelled else { return }
                self.libraryChanged(state)
            }
        })
        following.append(Task { [weak self] in
            for await state in await feed.states() {
                guard let self, !Task.isCancelled else { return }
                self.feedChanged(state)
            }
        })
        Task { await feed.start() }
        registerForTraitChanges(UIView.textSizeTraits + [UITraitUserInterfaceStyle.self, UITraitDisplayScale.self]) { (self: Self, _) in
            self.updateInput()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(becameActive), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        visible = true
        markReadIfAtFoot()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        visible = false
    }

    // MARK: State

    private func libraryChanged(_ state: MessagingLibrary.State) {
        let joined = state.joined(channelId)
        if !hasOpeningRead, let joined {
            hasOpeningRead = true
            readSeqAtOpen = joined.read.unread > 0 ? joined.read.readSeq : nil
            decideDivider()
        }
        // Left or archived elsewhere: the screen goes back.
        if self.joined != nil, joined == nil, state.loaded {
            self.joined = nil
            leave()
            return
        }
        let changed = joined != self.joined || state.people != people
        self.joined = joined
        people = state.people
        guard changed else { return }
        updateMentionPeople()
        applyHeader()
        pipeline?.update { [people, me = session.home.userId] input in
            input.people = people
            input.me = me
        }
    }

    private func feedChanged(_ state: ChannelFeed.State) {
        feedState = state
        decideDivider()
        updateMentionPeople()
        pipeline?.update { $0.feed = state }
    }

    private func decideDivider() {
        guard !dividerDecided, hasOpeningRead, feedState.loaded else { return }
        if let readSeqAtOpen {
            let first = MessagingRules.firstUnread(feedState.messages, readSeq: readSeqAtOpen, me: session.home.userId)
            pipeline?.update { $0.firstUnread = first }
        }
        dividerDecided = true
    }

    private func updateMentionPeople() {
        let teammates = feedState.members.compactMap { people[$0.userId] }.filter { !$0.name.isEmpty }
        mentions.update(teammates: teammates, me: session.home.userId)
    }

    private func applyHeader() {
        guard let joined else { return }
        let names = people.mapValues(\.name)
        let channel = joined.channel
        navigationItem.title = MessagingRules.title(channel, me: session.home.userId, names: names)
        navigationItem.subtitle = channel.kind == .channel ? (channel.topic.isEmpty ? Strings.Messaging.memberCount(channel.memberCount) : channel.topic) : nil
        var configuration = card.configuration
        configuration.placeholder = Strings.Messaging.placeholder(channel, title: navigationItem.title ?? "")
        card.configuration = configuration
    }

    private func leave() {
        guard let navigation = navigationController, let index = navigation.viewControllers.firstIndex(of: self) else { return }
        navigation.setViewControllers(Array(navigation.viewControllers[..<index]), animated: true)
    }

    // MARK: Derivation

    private func currentInput() -> ChannelInput {
        var input = ChannelInput()
        input.width = list.contentWidth
        input.maxWidth = .greatestFiniteMagnitude
        input.scale = traitCollection.textEnvironment?.scale.multiplier ?? 1
        input.displayScale = traitCollection.displayScale > 0 ? traitCollection.displayScale : 2
        input.dark = traitCollection.userInterfaceStyle == .dark
        input.me = session.home.userId
        input.people = people
        return input
    }

    private func updateInput() {
        let next = currentInput()
        pipeline?.update { input in
            input.width = next.width
            input.scale = next.scale
            input.displayScale = next.displayScale
            input.dark = next.dark
        }
    }

    nonisolated static func derive(_ input: ChannelInput, applied: PipelineRows.Applied) -> (output: Output, state: PipelineRows.Applied)? {
        guard input.width > 0, let revised = PipelineRows.revise(ChannelItems.items(input), applied: applied) else { return nil }
        let replan: @Sendable (CGFloat) -> [CardItem] = { width in
            var input = input
            input.width = width
            return ChannelItems.items(input)
        }
        return (Output(items: revised.items, width: input.width, replan: replan), revised.state)
    }

    private func show(_ output: Output) -> Bool {
        guard output.width == list.contentWidth else { return false }
        list.apply(output.items, animated: !firstApply, replan: output.replan)
        if firstApply, feedState.loaded, dividerDecided {
            firstApply = false
            // Opened on the first unread when there is one, else at the foot.
            if let first = output.items.firstIndex(where: { $0.id == ChannelItems.dividerId }) {
                list.list.applyChanges(scrollTo: ListScrollTarget(index: first, identity: ChannelItems.dividerId, pointOffset: 0), transition: .immediate)
            } else {
                list.list.scrollToBottom(animated: false)
            }
        }
        DispatchQueue.main.async { [weak self] in self?.markReadIfAtFoot() }
        return true
    }

    // MARK: Layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let maxWidth = ContentWidth.maxWidth
        list.maxWidth = maxWidth
        let tracker = keyboardTracker.frame.minY
        let keyboard = keyboardTop ?? (tracker < view.bounds.height - view.safeAreaInsets.bottom - 1 ? tracker : nil)
        let composerWidth = min(view.bounds.width - view.safeAreaInsets.left - view.safeAreaInsets.right, maxWidth) - 2 * MessagingMetrics.composerSide
        let layout = ChannelScreenLayout(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets), keyboardTop: keyboard,
                                         composerHeight: card.height(fitting: max(0, composerWidth)), maxWidth: maxWidth)
        list.frame = layout.list
        list.setInsets(UIEdgeInsets(layout.listInsets))
        card.frame = layout.composer
        mentions.place(card: card.frame, top: view.safeAreaInsets.top + SlashPaletteLayout.gap, scale: traitCollection.displayScale)
        updateInput()
    }

    @objc private func keyboardWillChange(_ note: Notification) {
        guard let window = view.window, let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let local = view.convert(end, from: window.screen.coordinateSpace)
        let top: CGFloat? = local.minY >= view.bounds.maxY - view.safeAreaInsets.bottom - 0.5 ? nil : local.minY
        guard top != keyboardTop else { return }
        keyboardTop = top
        let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0
        let curve = (note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 7
        UIView.animate(withDuration: duration, delay: 0, options: [UIView.AnimationOptions(rawValue: curve << 16), .beginFromCurrentState]) {
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
        }
    }

    // MARK: Reading

    private func scrolled() {
        if list.edge.contentOffset.y < 40 - list.contentInsets.top || list.contentOffsetY < 200 - list.contentInsets.top {
            if feedState.hasOlder, !feedState.loadingOlder, list.frame(of: ChannelItems.olderId) != nil { Task { [feed] in await feed.older() } }
        }
        markReadIfAtFoot()
    }

    @objc private func becameActive() { markReadIfAtFoot() }

    /// At the foot, on screen, with the app in front: read up to the last message.
    private func markReadIfAtFoot() {
        guard !holdsUnread, visible, dividerDecided, UIApplication.shared.applicationState == .active, let joined, feedState.loaded else { return }
        let last = feedState.messages.last?.seq ?? 0
        if let lastReadSent, last <= lastReadSent, !joined.read.markedUnread { return }
        guard (list.list.distanceFromBottom ?? .infinity) <= 24 else { return }
        guard joined.read.isUnread || joined.read.readSeq < last else { lastReadSent = last; return }
        lastReadSent = last
        Task { [library, channelId] in await library.markRead(channelId, seq: last) }
    }

    // MARK: Composer

    func agentInputCardDidChangeText(_ card: AgentInputCardView) {
        updatePrimary()
        mentions.update(units: card.textUnits, selection: card.selectedRange)
    }

    func agentInputCardDidChangeSelection(_ card: AgentInputCardView) {
        mentions.update(units: card.textUnits, selection: card.selectedRange)
    }

    func agentInputCardDidInvalidateHeight(_ card: AgentInputCardView) {
        view.setNeedsLayout()
        UIView.animate(withDuration: 0.2) { self.view.layoutIfNeeded() }
    }

    func agentInputCardDidPressPrimary(_ card: AgentInputCardView) { send() }
    func agentInputCardDidPressSend(_ card: AgentInputCardView) { send() }
    func agentInputCardDidPressAdd(_ card: AgentInputCardView) {
        guard !preparingFiles else { return }
        if drafts.count >= 10 { Alerts.show(Strings.Messaging.attach, Strings.Messaging.attachmentLimit, on: self); return }
        filePicker.show(from: self, anchor: card.addControl, remaining: 10 - drafts.count)
    }

    func agentInputCard(_ card: AgentInputCardView, didRemoveAttachment id: String) {
        guard let index = drafts.firstIndex(where: { $0.id == id }) else { return }
        let file = drafts.remove(at: index)
        Task.detached { file.remove() }
        updatePrimary()
    }
    func agentInputCardShouldInsertNewline(_ card: AgentInputCardView) -> Bool { !mentions.pickOnKey() }
    func agentInputCardShouldInsertTab(_ card: AgentInputCardView) -> Bool { !mentions.pickOnKey() }

    private func updatePrimary() {
        let hasContent = !drafts.isEmpty || !card.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        var configuration = card.configuration
        configuration.primaryAction = !preparingFiles && hasContent ? .send : .idle
        configuration.isPrimaryBusy = preparingFiles
        configuration.attachments = drafts.map { .init(id: $0.id, fileURL: $0.poster ?? $0.url, name: $0.name, mimeType: $0.poster == nil ? $0.mime : "image/jpeg") }
        guard configuration != card.configuration else { return }
        card.configuration = configuration
    }

    /// A member picked for the `@` word at the caret: "@Name" in the text,
    /// and their ID sent with it while that stays.
    private func mentioned(_ person: ComposerSuggestion) {
        guard case .person(let teammate) = person.kind else { return }
        picked[teammate.id] = teammate.name
        let result = Mentions.apply(person, to: card.text, selection: card.selectedRange)
        card.setText(result.text, selection: NSRange(location: result.cursor, length: 0))
    }

    private func send() {
        let text = card.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !preparingFiles, !text.isEmpty || !drafts.isEmpty else { return }
        let mentioned = MessagingRules.mentions(in: text, picked: picked)
        picked = [:]
        let files = drafts
        drafts = []
        card.setText("", selection: NSRange(location: 0, length: 0))
        updatePrimary()
        holdsUnread = false
        Haptics.play(.send)
        Task { [feed] in await feed.send(text: text, mentions: mentioned, files: files) }
        list.list.scrollToBottom(animated: true)
    }

    // MARK: Messages

    private func message(_ rowId: String) -> MessagingWire.Message? {
        guard let target = ChannelItems.target(of: rowId), !target.pending else { return nil }
        return feedState.messages.first { $0.id == target.id }
    }

    private func menu(_ rowId: String) -> UIMenu? {
        guard let target = ChannelItems.target(of: rowId) else { return nil }
        if target.pending {
            guard let pending = feedState.pending.first(where: { $0.id == target.id }) else { return nil }
            var actions = [UIAction(title: Strings.Messaging.copy, image: Glyphs.image("copy-outline")) { _ in UIPasteboard.general.string = pending.text }]
            if pending.failed {
                actions.append(UIAction(title: Strings.Messaging.retry, image: Glyphs.image("refresh")) { [feed] _ in Task { await feed.retry(pending.id) } })
                actions.append(UIAction(title: Strings.Messaging.discard, image: Glyphs.image("trash"), attributes: .destructive) { [feed] _ in Task { await feed.discard(pending.id) } })
            }
            return UIMenu(children: actions)
        }
        guard let message = message(rowId), message.status == .active else { return nil }
        let me = session.home.userId
        var actions: [UIMenuElement] = [
            UIAction(title: Strings.Messaging.copy, image: Glyphs.image("copy-outline")) { _ in UIPasteboard.general.string = message.text },
            UIAction(title: Strings.Messaging.markUnreadFromHere, image: Glyphs.image("mail-outline")) { [weak self] _ in self?.markUnread(from: message) },
        ]
        if message.authorUserId == me {
            actions.append(UIAction(title: Strings.Messaging.edit, image: Glyphs.image("pencil")) { [weak self] _ in self?.edit(message) })
        }
        let admin = joined?.membership.role == .admin && joined?.channel.kind == .channel
        if message.authorUserId == me || admin || session.permissions?.owner == true && joined?.channel.kind == .channel {
            actions.append(UIAction(title: Strings.Messaging.delete, image: Glyphs.image("trash"), attributes: .destructive) { [weak self] _ in self?.delete(message) })
        }
        return UIMenu(children: actions)
    }

    private func markUnread(from message: MessagingWire.Message) {
        holdsUnread = true
        lastReadSent = message.seq - 1
        Task { [weak self, library, channelId] in
            do { try await library.markUnread(channelId, seq: message.seq) }
            catch { if let self { Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self) } }
        }
    }

    private func edit(_ message: MessagingWire.Message) {
        let names = people.mapValues(\.name)
        Task { @MainActor [weak self] in
            guard let self, let text = await Alerts.prompt(Strings.Messaging.editMessage, text: message.text, keyboard: .default, capitalization: .sentences, confirmTitle: Strings.Messaging.save, on: self) else { return }
            let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !trimmed.isEmpty || !message.attachments.isEmpty, trimmed != message.text else { return }
            // The people it mentioned whose "@Name" is still there.
            let kept = Dictionary(message.mentions.compactMap { id in names[id].map { (id, $0) } }, uniquingKeysWith: { first, _ in first })
            do { try await feed.edit(message.id, text: trimmed, mentions: MessagingRules.mentions(in: trimmed, picked: kept)) }
            catch { Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self) }
        }
    }

    private func delete(_ message: MessagingWire.Message) {
        Task { @MainActor [weak self] in
            guard let self, await Alerts.confirm(Strings.Messaging.deleteMessage, Strings.Messaging.deleteMessageBody, confirmTitle: Strings.Messaging.delete, destructive: true, on: self) else { return }
            do { try await feed.delete(message.id) }
            catch { Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self) }
        }
    }

    private func makeOverlay(_ overlay: CardOverlay, rowId: String) -> UIView? {
        if overlay.kind == ChannelItems.avatarKind {
            return FeedFaceView(face: .mark(Self.mark(overlay.key, people: people), round: false), radius: overlay.radius, ringed: false, side: overlay.frame.width, images: session.images)
        }
        guard overlay.kind == ChannelItems.fileKind, let message = message(rowId),
              let first = overlay.key.split(separator: ":").first, let index = Int(first), message.attachments.indices.contains(index) else { return nil }
        return channelMedia.tile(message.attachments[index])
    }

    /// A person's face: their picture over its ThumbHash, else their placeholder.
    static func mark(_ userId: String, people: [String: TeamUser]) -> Row.Mark {
        guard let photo = people[userId]?.photo else { return .placeholder(seed: PersonSeed.seed(userId: userId, otherwise: userId)) }
        return .image(path: TeamUser.photoPath(userId), thumbhash: photo.thumbhash)
    }

    @objc private func openSettings() {
        navigationController?.pushViewController(ChannelSettingsViewController(session: session, channelId: channelId), animated: true)
    }
}
#endif
