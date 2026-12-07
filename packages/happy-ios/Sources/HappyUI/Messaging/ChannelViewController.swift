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
/// tap away, and the transcript is the agent chat's (`ChannelChat`,
/// `ChatPlanner`, `AgentChatUltraList`): the reader's own messages are its
/// bubbles at the right, everyone else's sit at the left under their name
/// and beside their face, "New messages" lies over the first the reader
/// hadn't read when it opened, and a send flies in from the composer,
/// which rides the keyboard with an `@` picker of the channel's members.
/// What is read is marked read once the reader is at the foot. A hold on a
/// message lifts it with Copy and Select, Mark unread from here, and for
/// one's own Edit and Delete; on one not sent, Send again and Discard.
final class ChannelViewController: UIViewController, AgentInputCardDelegate {
    let session: Session
    let channelId: String
    private let library: MessagingLibrary
    private let feed: ChannelFeed
    let transcript = AgentChatUltraList()
    private let planner: ChatPlanner
    private let headerScrim = HeaderScrimView()
    private let empty = UILabel()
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
    private var following: [Task<Void, Never>] = []
    /// The latest planning pass: only its rows are shown.
    private var planning: Task<Void, Never>?
    private var planned: (feed: ChannelFeed.State, key: ChatPlanner.Key, opened: Set<String>)?
    /// Long messages opened in full.
    private var opened: Set<String> = []
    /// The first message unread when the channel opened, kept while it shows.
    private var firstUnread: String?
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
    /// The upload rings the sends' files have now.
    private var uploading: Set<String> = []

    init(session: Session, channelId: String, title: String? = nil) {
        self.session = session
        self.channelId = channelId
        library = session.engine.messaging
        feed = session.engine.messaging.feed(for: channelId)
        card = AgentInputCardView(configuration: AgentInputCardConfiguration(placeholder: Strings.Messaging.newMessage, showsAdd: true, showsExpand: true))
        pictures = ComposerImagePicker(staging: ComposerAttachmentStaging(filesDirectory: session.engine.messaging.attachmentDirectory),
                                       maxFileBytes: 1024 * 1024 * 1024, maxPhotoBytes: 50 * 1024 * 1024, maxItems: 10)
        mentions = MentionPalette(images: session.images)
        planner = ChatPlanner(syntax: session.syntax)
        super.init(nibName: nil, bundle: nil)
        self.title = title
        navigationItem.largeTitleDisplayMode = .never
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    // Not `isolated deinit` (see `Watch`).
    deinit {
        following.forEach { $0.cancel() }
        planning?.cancel()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        followsTextSize()
        view.backgroundColor = UIColor(Palette.surface)
        view.accessibilityIdentifier = "channel"
        transcript.accessibilityIdentifier = "channel-list"
        transcript.host = self
        transcript.onReachedOldest = { [weak self] in self?.loadOlder() }
        view.addSubview(transcript)
        headerScrim.presence = 0
        view.addSubview(headerScrim)
        empty.text = Strings.Messaging.empty
        empty.textColor = UIColor(Palette.textSecondary)
        empty.font = UIFont.preferredFont(forTextStyle: .subheadline)
        empty.adjustsFontForContentSizeCategory = true
        empty.textAlignment = .center
        empty.numberOfLines = 0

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
        keyboard = ChatUltraKeyboard(list: transcript.list, view: view,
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
            self.replan()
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
        ChatComposerMotion.land(list: transcript.list, riders: keyboardRiders, scrim: composerScrim)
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
        replan()
    }

    private func feedChanged(_ state: ChannelFeed.State) {
        feedState = state
        updatePrimary()
        decideDivider()
        updateMentionPeople()
        showUploads()
        replan()
    }

    private func decideDivider() {
        guard !dividerDecided, hasOpeningRead, feedState.loaded else { return }
        firstUnread = readSeqAtOpen.flatMap { MessagingRules.firstUnread(feedState.messages, readSeq: $0, me: session.home.userId) }
        dividerDecided = true
        replan()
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

    // MARK: Transcript

    private var transcriptWidth: CGFloat {
        LayoutInsets(view.safeAreaInsets).sides(of: view.bounds.size).width
    }

    private var planKey: ChatPlanner.Key {
        var key = ChatPlanner.Key(width: transcriptWidth, maxContentWidth: ContentWidth.maxWidth, environment: traitCollection.textEnvironment)
        key.people = ChannelChat.people(people, me: session.home.userId)
        return key
    }

    /// The transcript as the feed stands, planned off the main thread
    /// once it is loaded and where "New messages" goes is decided, so the
    /// first rows shown place the list.
    private func replan() {
        guard isViewLoaded, feedState.loaded, dividerDecided, transcriptWidth > 0 else { return }
        let key = planKey
        if let planned, planned.feed == feedState, planned.key == key, planned.opened == opened { return }
        planned = (feedState, key, opened)
        var files: [String: MessagingWire.File] = [:]
        for message in feedState.messages { for file in message.attachments { files[file.digest] = file } }
        channelMedia.files = files
        channelMedia.sent = Dictionary(feedState.pending.flatMap { $0.files ?? [] }.map { ($0.id, $0.poster ?? $0.url) }, uniquingKeysWith: { first, _ in first })
        let (feed, me, first, opened, planner) = (feedState, session.home.userId, firstUnread, opened, planner)
        planning?.cancel()
        planning = Task { [weak self] in
            let items = await Task.detached(priority: .userInitiated) { ChannelChat.items(feed, me: me, firstUnread: first) }.value
            let plans = await planner.plans(items, key: key, copied: nil, opened: opened)
            guard !Task.isCancelled, let self else { return }
            show(plans)
        }
    }

    private func show(_ plans: [ChatRowPlan]) {
        // Opened on the first unread when there is one, else at the foot.
        if firstApply, plans.contains(where: { $0.id == ChannelChat.dividerId }) {
            transcript.opensAt = AgentChatUltraList.Place(rowId: ChannelChat.dividerId, top: 0)
        }
        var intro: (view: UIView, height: CGFloat)?
        if plans.isEmpty {
            empty.text = feedState.failed ? Strings.Messaging.loadFailed : Strings.Messaging.empty
            let height = empty.sizeThatFits(CGSize(width: max(0, transcriptWidth - 64), height: .greatestFiniteMagnitude)).height + 64
            intro = (empty, height)
        }
        transcript.apply(plans, intro: intro, animated: !firstApply)
        firstApply = false
        DispatchQueue.main.async { [weak self] in self?.markReadIfAtFoot() }
    }

    /// The sends' files on the chat's upload board, where their rings read them.
    private func showUploads() {
        var now: Set<String> = []
        for pending in feedState.pending where !pending.failed {
            for file in pending.files ?? [] {
                now.insert(file.id)
                UploadProgressBoard.shared.set(file.id, .uploading(feedState.uploads[file.id, default: 0]))
            }
        }
        for gone in uploading.subtracting(now) { UploadProgressBoard.shared.clear(key: gone) }
        uploading = now
    }

    private func loadOlder() {
        guard feedState.hasOlder, !feedState.loadingOlder else { return }
        Task { [feed] in await feed.older() }
    }

    // MARK: Layout

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let maxWidth = ContentWidth.maxWidth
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
        headerScrim.setLayoutFrame(layout.headerScrim)
        // The transcript starts under the navigation bar and scrolls under
        // it; its foot is the composer's edge.
        if transcript.frame != view.bounds { transcript.frame = view.bounds }
        transcript.followBudget = ChatFollow.budget(body: ChatTextStyles.text, scale: traitCollection.textEnvironment?.scale ?? .standard)
        transcript.setViewport(frame: layout.list, insets: UIEdgeInsets(top: view.safeAreaInsets.top, left: 0, bottom: layout.listBottom, right: 0), keyboard: insetMotion)
        mentions.place(card: card.frame, top: view.safeAreaInsets.top + SlashPaletteLayout.gap, scale: traitCollection.displayScale)
        keyboard?.refresh()
        replan()
    }

    private var keyboardRiders: [UIView] { [card, composerScrim, mentions.list] }

    private func followKeyboard(_ change: ChatUltraKeyboard.Change) {
        guard viewIfLoaded?.window != nil else { return }
        ChatComposerMotion.follow(list: transcript.list, riders: keyboardRiders, scrim: composerScrim, finishes: change.finishes) {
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
        headerScrim.presence = HeaderScrim.presence(scrolledUnder: transcript.distanceFromOldest)
        if transcript.distanceFromOldest < 200 { loadOlder() }
        markReadIfAtFoot()
    }

    @objc private func becameActive() { markReadIfAtFoot() }

    /// At the foot, on screen, with the app in front: read up to the last message.
    private func markReadIfAtFoot() {
        guard !holdsUnread, visible, dividerDecided, UIApplication.shared.applicationState == .active, let joined, feedState.loaded else { return }
        let last = feedState.messages.last?.seq ?? 0
        if let lastReadSent, last <= lastReadSent, !joined.read.markedUnread { return }
        guard transcript.distanceFromNewest <= AgentChatUltraList.followThreshold else { return }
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
        let ultra = transcript.list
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
        // Telegram's send: at the foot the message flies in from the
        // composer, from history it arrives with the scroll.
        let id = ClientID.make()
        if ChatSendFlight.flies(distance: transcript.distanceFromNewest) {
            transcript.flight = ChatSendFlight(source: ChatSendFlight.source(from: card, in: view), host: view, message: id)
        }
        Task { [self] in
            defer { committing = false; updatePrimary() }
            await pictures.ready()
            let selection = pictures.images.filter { original.contains($0.id) }
            // A failed preparation must not silently send only the text.
            guard selection.count == original.count, !text.isEmpty || !selection.isEmpty else { transcript.flight = nil; return }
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
                await feed.send(id: id, text: text, mentions: mentioned, files: files)
                // Text the person typed during file preparation is still their draft.
                if card.text == typed {
                    picked = [:]
                    card.setText("", selection: NSRange(location: 0, length: 0))
                }
                pictures.removeSent(selection.map(\.id))
                holdsUnread = false
                Haptics.play(.send)
                transcript.revealNextSend(animated: true)
            } catch {
                transcript.flight = nil
                Alerts.show(Strings.Messaging.attach, Strings.Messaging.attachmentFailed, on: self)
            }
        }
    }

    // MARK: Messages

    /// What a hold on message `id` offers besides Copy and Select.
    private func actions(_ id: String) -> [MenuItem] {
        if let pending = feedState.pending.first(where: { $0.id == id }) {
            guard pending.failed else { return [] }
            return [
                MenuItem(title: Strings.Messaging.retry, icon: "refresh") { [feed] in Task { await feed.retry(pending.id) } },
                MenuItem(title: Strings.Messaging.discard, icon: "trash", destructive: true) { [feed] in Task { await feed.discard(pending.id) } },
            ]
        }
        guard let message = feedState.messages.first(where: { $0.id == id }), message.status == .active else { return [] }
        let me = session.home.userId
        var actions = [MenuItem(title: Strings.Messaging.markUnreadFromHere, icon: "mail-outline") { [weak self] in self?.markUnread(from: message) }]
        if message.authorUserId == me {
            actions.append(MenuItem(title: Strings.Messaging.edit, icon: "pencil") { [weak self] in self?.edit(message) })
        }
        let admin = joined?.membership.role == .admin && joined?.channel.kind == .channel
        if message.authorUserId == me || admin || session.permissions?.owner == true && joined?.channel.kind == .channel {
            actions.append(MenuItem(title: Strings.Messaging.delete, icon: "trash", destructive: true) { [weak self] in self?.delete(message) })
        }
        return actions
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

    @objc private func openSettings() {
        navigationController?.pushViewController(ChannelSettingsViewController(session: session, channelId: channelId), animated: true)
    }
}

extension ChannelViewController: ChatMediaProviding, ChatFaceProviding {
    var chatMedia: ChatMediaSource? { channelMedia }
    var faceImages: Images? { session.images }
}

/// The transcript asks the screen what a row shows and what a tap or a
/// hold on one means, as an agent's conversation is asked.
extension ChannelViewController: AgentChatTranscriptHost {
    func show(_ plan: ChatRowPlan, in view: ChatPlanView) {
        view.apply(plan)
        placedChunks(of: plan, in: view)
    }

    /// A message reads as its words, then each picture, recording or file.
    func placedChunks(of plan: ChatRowPlan, in view: ChatPlanView) {
        view.accessibilityLabel = plan.accessibilityLabel
        let selects = plan.selection.map { selection in
            [UIAccessibilityCustomAction(name: Strings.Chat.copy) { _ in UIPasteboard.general.string = selection.whole; return true }]
        } ?? []
        let channel = actions(plan.id).map { item in UIAccessibilityCustomAction(name: item.title) { _ in item.run(); return true } }
        view.accessibilityCustomActions = selects + channel
        let media = view.mediaViews
        view.isAccessibilityElement = media.isEmpty
        guard !media.isEmpty else { view.accessibilityElements = nil; return }
        let message = UIAccessibilityElement(accessibilityContainer: view)
        message.accessibilityLabel = plan.accessibilityLabel
        message.accessibilityIdentifier = "message"
        message.accessibilityCustomActions = selects + channel
        message.accessibilityFrameInContainerSpace = CGRect(origin: .zero, size: plan.size)
        view.accessibilityElements = [message] + media
    }

    func transcriptScrolled() { scrolled() }
    func transcriptWillBeginDragging() { holdsUnread = false }
    func transcriptDidEndDragging() {}

    func transcriptTapped(_ action: ChatRowAction) {
        switch action {
        case .openMedia(let key), .toggleDownload(let key), .openFile(let key):
            if let file = channelMedia.file(key) { channelMedia.open(file) }
        case .retry(let localId):
            Task { [feed] in await feed.retry(localId) }
        case .cancelUpload(let messageId, _):
            Task { [feed] in await feed.discard(messageId) }
        case .toggleTool(let id):
            if opened.remove(id) == nil { opened.insert(id) }
            transcript.holdPlace()
            replan()
        case .openURL(let url):
            transcriptOpened(url)
        default:
            break
        }
    }

    func transcriptOpened(_ url: String) {
        guard let url = URL(string: url), url.scheme == "https" || url.scheme == "http" else { return }
        UIApplication.shared.open(url)
    }

    /// A message lifts, the agent chat's way, with Copy and Select and the
    /// channel's own actions; one of only pictures or files offers them
    /// in a sheet.
    func transcriptHeld(_ action: ChatRowAction, in view: UIView, frame: CGRect, at point: CGPoint) {
        guard let plan = (view as? ChatPlanView)?.plan else { return }
        let actions = actions(plan.id)
        if let selection = plan.selection, let window = view.window {
            let transcript = transcript
            let source = MessageLiftSource(
                plan: plan, selection: selection,
                canvas: { [weak transcript] in transcript?.canvas(forPlan: plan.id) },
                setLifted: { [weak transcript] lifted in transcript?.liftedId = lifted ? plan.id : nil },
                host: self, actions: actions
            )
            if MessageLiftOverlay.present(source, in: window) != nil { return }
        }
        guard !actions.isEmpty else { return }
        let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
        for item in actions {
            sheet.addAction(UIAlertAction(title: item.title, style: item.destructive ? .destructive : .default) { _ in item.run() })
        }
        sheet.addAction(UIAlertAction(title: Strings.cancel, style: .cancel))
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = frame
        present(sheet, animated: true)
    }
}
#endif
