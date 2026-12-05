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
    private let pictures: ComposerImagePicker
    private lazy var attach = AttachMenuPresenter(pictures: pictures, composer: .init(
        textView: { [weak self] in self?.card.textView },
        focus: { [weak self] in self?.card.focus() },
        addControl: { [weak self] in self?.card.addControl },
        text: { [weak self] in self?.card.text ?? "" },
        setText: { [weak self] text in self?.card.setText(text, selection: NSRange(location: (text as NSString).length, length: 0)) },
        send: { [weak self] in self?.send() }
    ))
    private lazy var channelMedia = ChannelMedia(session: session, channelId: channelId, host: self)
    private var committing = false
    private var restoringDraft = false
    private var lastDraftEdit: Double = 0
    private var editor: ComposerEditorViewController?
    private let mentions: MentionPalette
    private let composerScrim = HeaderScrimView(edge: .bottom)
    private let keyboardTracker = UIView()
    private var keyboard: ChatUltraKeyboard?
    private var insetMotion: ChatUltraKeyboard.Change?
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
        /// Derived from a loaded feed with the divider decided: it may place the list.
        var opens: Bool
        var replan: @Sendable (CGFloat) -> [CardItem]
    }

    init(session: Session, channelId: String, title: String? = nil) {
        self.session = session
        self.channelId = channelId
        library = session.engine.messaging
        feed = session.engine.messaging.feed(for: channelId)
        card = AgentInputCardView(configuration: AgentInputCardConfiguration(placeholder: Strings.Messaging.newMessage, showsAdd: true, showsExpand: true))
        pictures = ComposerImagePicker(staging: ComposerAttachmentStaging(filesDirectory: session.engine.messaging.attachmentDirectory),
                                       maxFileBytes: 1024 * 1024 * 1024, maxPhotoBytes: 50 * 1024 * 1024, maxItems: 10)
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
        card.textView.accessibilityIdentifier = "composer"
        card.accessibilityIdentifier = "input"
        pictures.host = { [weak self] in self }
        pictures.onChange = { [weak self] in self?.updatePrimary() }
        card.textView.onPasteAttachment = { [weak self] in self?.pictures.paste() }
        composerScrim.isUserInteractionEnabled = false
        view.addSubview(composerScrim)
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
        keyboard = ChatUltraKeyboard(list: list.list, view: view,
            accessoryHeight: { [weak self] in
                guard let self else { return 0 }
                return max(0, view.bounds.maxY - (keyboard?.height ?? 0) - card.frame.minY)
            }, hasInput: { [weak self] in self?.card.textView.isFirstResponder == true },
            changed: { [weak self] change in self?.followKeyboard(change) })
        restoreDraft()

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

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        if !card.textView.isFirstResponder { keyboardTop = nil }
        keyboard?.activate()
        view.setNeedsLayout()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        visible = false
        if keyboard?.isDriving == true { keyboard?.dismissImmediately() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        keyboard?.deactivate()
        ChatComposerMotion.land(list: list.list, riders: keyboardRiders, scrim: composerScrim)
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
        updatePrimary()
        decideDivider()
        updateMentionPeople()
        pipeline?.update { $0.feed = state }
    }

    private func decideDivider() {
        guard !dividerDecided, hasOpeningRead, feedState.loaded else { return }
        let first = readSeqAtOpen.flatMap { MessagingRules.firstUnread(feedState.messages, readSeq: $0, me: session.home.userId) }
        pipeline?.update { input in
            input.firstUnread = first
            input.dividerDecided = true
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
        return (Output(items: revised.items, width: input.width, opens: input.feed.loaded && input.dividerDecided, replan: replan), revised.state)
    }

    private func show(_ output: Output) -> Bool {
        guard output.width == list.contentWidth else { return false }
        // Opened on the first unread when there is one, else at the foot;
        // never by an output derived before then, which would open an empty list.
        let opens = firstApply && output.opens
        let divider = opens && output.items.contains { $0.id == ChannelItems.dividerId }
        // Rows still growing must not carry the list from the divider back to its foot.
        if divider { list.list.stopFollowingBottom() }
        list.apply(output.items, animated: !firstApply, replan: output.replan, scrollTo: divider ? ChannelItems.dividerId : nil)
        if opens {
            firstApply = false
            if !divider { list.list.scrollToBottom(animated: false) }
        }
        DispatchQueue.main.async { [weak self] in self?.markReadIfAtFoot() }
        return true
    }

    // MARK: Layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let maxWidth = ContentWidth.maxWidth
        list.maxWidth = maxWidth
        let guide = keyboardTracker.frame.minY
        let safe = LayoutInsets(view.safeAreaInsets)
        let rest = keyboardTop ?? (guide < view.bounds.maxY - safe.bottom - 0.5 ? guide : .greatestFiniteMagnitude)
        let compact = ChatScreenLayout.compacts(size: view.bounds.size, safeArea: safe, keyboardTop: rest, maxContentWidth: maxWidth, restingCardHeight: card.restingHeight(fitting:))
        if card.configuration.compact != compact { card.configuration.compact = compact }
        keyboard?.prepareLayout(guideTop: guide)
        let top = keyboard.flatMap { $0.isActive ? $0.keyboardTop(guideTop: guide) : nil } ?? rest
        let layout = ChatScreenLayout(size: view.bounds.size, safeArea: safe, keyboardTop: top, maxContentWidth: maxWidth, cardHeight: card.height(fitting:))
        card.setLayoutFrame(layout.card)
        composerScrim.setLayoutFrame(ChatFootLayout(size: view.bounds.size, card: layout.card).scrim)
        list.frame = layout.list
        list.setInsets(UIEdgeInsets(top: layout.listTop, left: 0, bottom: layout.listBottom, right: 0), keyboard: insetMotion)
        mentions.place(card: card.frame, top: view.safeAreaInsets.top + SlashPaletteLayout.gap, scale: traitCollection.displayScale)
        keyboard?.refresh()
        updateInput()
    }

    private var keyboardRiders: [UIView] { [card, composerScrim, mentions.list] }

    private func followKeyboard(_ change: ChatUltraKeyboard.Change) {
        guard viewIfLoaded?.window != nil else { return }
        ChatComposerMotion.follow(list: list.list, riders: keyboardRiders, scrim: composerScrim, finishes: change.finishes) {
            insetMotion = change
            defer { insetMotion = nil }
            view.setNeedsLayout()
            view.layoutIfNeeded()
        }
    }

    @objc private func keyboardWillChange(_ note: Notification) {
        guard let window = view.window, let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let local = view.convert(end, from: window.screen.coordinateSpace)
        let docked = local.maxY >= view.bounds.maxY - 1 && local.minY < view.bounds.maxY && !local.isEmpty
        keyboardTop = docked ? local.minY : .greatestFiniteMagnitude
        view.setNeedsLayout()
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
        if !restoringDraft { draftEdited(card.text) }
    }

    func agentInputCardDidChangeSelection(_ card: AgentInputCardView) {
        mentions.update(units: card.textUnits, selection: card.selectedRange)
    }

    func agentInputCardDidInvalidateHeight(_ card: AgentInputCardView) {
        guard card.animatesHeightChange else { view.setNeedsLayout(); return }
        let ultra = list.list
        insetMotion = .init(transition: .easeInOut(0.2), compensates: !(ultra.isTracking || ultra.isDragging || ultra.isDecelerating))
        defer { insetMotion = nil }
        UIView.animate(withDuration: 0.2) { self.view.setNeedsLayout(); self.view.layoutIfNeeded() }
    }

    func agentInputCardDidPressPrimary(_ card: AgentInputCardView) { send() }
    func agentInputCardDidPressSend(_ card: AgentInputCardView) { send() }
    func agentInputCardDidPressAdd(_ card: AgentInputCardView) {
        guard !committing, pictures.room() > 0 else { return }
        attach.present(from: self)
    }

    func agentInputCard(_ card: AgentInputCardView, didRemoveAttachment id: String) {
        guard !committing else { return }
        pictures.remove(id: id)
    }
    func agentInputCardShouldInsertNewline(_ card: AgentInputCardView) -> Bool { !mentions.pickOnKey() }
    func agentInputCardShouldInsertTab(_ card: AgentInputCardView) -> Bool { !mentions.pickOnKey() }

    private func updatePrimary() {
        let hasContent = !pictures.images.isEmpty || !card.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        var configuration = card.configuration
        configuration.primaryAction = hasContent ? .send : .idle
        configuration.isPrimaryBusy = committing
        let uploading = feedState.pending.first(where: { !$0.failed })?.files ?? []
        configuration.attachments = pictures.images.map { picked in
            .init(id: picked.id, fileURL: picked.attachment.fileURL, name: picked.attachment.name, mimeType: picked.attachment.mimeType, preparing: picked.preparing)
        } + uploading.map { file in
            .init(id: file.id, fileURL: file.poster ?? file.url, name: file.name, mimeType: file.poster == nil ? file.mime : "image/jpeg",
                  uploadProgress: feedState.uploads[file.id, default: 0], canRemove: false)
        }
        guard configuration != card.configuration else { return }
        card.configuration = configuration
    }

    private func restoreDraft() {
        let (store, id) = (session.drafts, channelId)
        Task { [weak self] in
            guard let draft = await store.channel(id), let self, lastDraftEdit == 0 else { return }
            restoringDraft = true
            lastDraftEdit = draft.updatedAt
            picked = draft.mentions ?? [:]
            card.setText(draft.text, selection: NSRange(location: (draft.text as NSString).length, length: 0), animatesHeight: false)
            restoringDraft = false
            updatePrimary()
        }
    }

    private func draftEdited(_ text: String) {
        let at = max((Date().timeIntervalSince1970 * 1000).rounded(), lastDraftEdit + 1)
        lastDraftEdit = at
        let (store, id, mentions) = (session.drafts, channelId, picked)
        Task { await store.keepChannel(id, text: text, mentions: mentions, at: at) }
    }

    func agentInputCardDidPressExpand(_ card: AgentInputCardView) {
        guard presentedViewController == nil else { return }
        let keyboardY = keyboardTop.flatMap { $0 < view.bounds.maxY ? view.convert(CGPoint(x: 0, y: $0), to: nil).y : nil }
        let editor = ComposerEditorViewController(text: card.text, selection: card.selectedRange, keyboardTop: keyboardY)
        editor.onChange = { [weak self] text in self?.draftEdited(text) }
        editor.onClose = { [weak self] text, selection, focused in
            guard let self else { return }
            restoringDraft = true
            card.setText(text, selection: selection, animatesHeight: false)
            restoringDraft = false
            updatePrimary()
            if focused { card.focus() }
        }
        self.editor = editor
        present(editor, animated: true)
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
        let typed = card.text
        let text = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !committing, !text.isEmpty || !pictures.images.isEmpty || pictures.isPreparing else { return }
        committing = true
        updatePrimary()
        let mentioned = MessagingRules.mentions(in: text, picked: picked)
        let original = pictures.images.map(\.id)
        let directory = library.attachmentDirectory
        Task { [self] in
            defer { committing = false; updatePrimary() }
            await pictures.ready()
            let selection = pictures.images.filter { original.contains($0.id) }
            // A failed preparation must not silently send only the text.
            guard selection.count == original.count, !text.isEmpty || !selection.isEmpty else { return }
            do {
                let files = try await Task.detached(priority: .userInitiated) {
                    var files: [MessagingDraftFile] = []
                    do {
                        for pick in selection { files.append(try await ChannelUploadPreparation.copy(pick.attachment, into: directory)) }
                        return files
                    } catch {
                        files.forEach { $0.remove() }
                        throw error
                    }
                }.value
                await feed.send(text: text, mentions: mentioned, files: files)
                // Text the person typed during file preparation is still their draft.
                if card.text == typed {
                    picked = [:]
                    card.setText("", selection: NSRange(location: 0, length: 0))
                }
                pictures.removeSent(selection.map(\.id))
                holdsUnread = false
                Haptics.play(.send)
                list.list.scrollToBottom(animated: true)
            } catch {
                Alerts.show(Strings.Messaging.attach, Strings.Messaging.attachmentFailed, on: self)
            }
        }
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
