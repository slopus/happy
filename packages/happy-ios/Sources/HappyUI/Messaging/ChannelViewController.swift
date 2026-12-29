#if canImport(UIKit)
import HappyCore
import HappyLayout
import HappyWire
import UIKit
import UltraList

enum MessagingScreens {
    /// `channel` in place of `current`, and of compose's steps under it.
    @MainActor static func replace(_ current: UIViewController, with channel: ChannelViewController) {
        guard let navigation = current.navigationController, navigation.topViewController === current else { return }
        navigation.setViewControllers(ComposeNavigation.leaving(navigation.viewControllers.dropLast()) + [channel], animated: true)
    }
}

/// A Happy Messaging channel or DM. Its header is an agent conversation's
/// (`ChatHeaderView`, `ConversationHeader`): Back, the name ("# name", or
/// the people of a DM) on the glass capsule over a grey line (how many are
/// in it, or the link while it is on its way), and Compose. A tap on the
/// capsule opens its page, as an agent conversation's opens its detail:
/// the members, the topic and the settings (`ChannelSettingsViewController`).
/// The transcript is the agent chat's too (`ChannelChat`, `ChatPlanner`,
/// `AgentChatUltraList`): the reader's own messages are its bubbles at the
/// right, everyone else's at the left as Telegram draws a group's (their
/// name in the first bubble of a run, their face beside the last; neither
/// in a DM with one other person), "New messages" lies over the first the
/// reader hadn't read when it opened, and a send flies in from the composer,
/// which rides the keyboard with an `@` picker of the channel's members.
/// What is read is marked read once the reader is at the foot. A hold on a
/// message lifts it with Copy and Select, Reply and Forward, Mark unread
/// from here, and for one's own Edit and Delete; on one not sent, Send
/// again and Discard. Reply puts the message on a bar over the composer
/// (`ComposerReplyBar`) until it is sent or closed.
final class ChannelViewController: UIViewController, AgentInputCardDelegate, GenUIRowsExpanding {
    let session: Session
    let channelId: String
    private let library: MessagingLibrary
    private let feed: ChannelFeed
    let transcript = AgentChatUltraList()
    private let planner: ChatPlanner
    private let headerScrim = HeaderScrimView()
    /// The doodles under the transcript, the header and the composer.
    private let wallpaper = ChannelWallpaperView()
    /// The title in the navigation bar, an agent conversation's own: the
    /// name and a grey line on the glass capsule, which opens the page.
    private let header = ChatHeaderView()
    private var headerWatch: Watch?
    private var accessWatch: Watch?
    private var linkState: Strings.HeaderStatus.State = .connecting
    /// Whether the person's role may start new work: Compose shows then.
    private var mayWrite = false
    /// A public channel the reader isn't in (opened from a folder) reads as
    /// a preview: Join stands where the composer would, until they join.
    private let joinBar = UIButton(configuration: .filled())
    private var libraryLoaded = false
    private var joining = false
    private var previewing: Bool { joined == nil && libraryLoaded }
    private var composing = false
    private let empty = UILabel()
    let card: AgentInputCardView
    private let pictures: ComposerImagePicker
    private lazy var attach = AttachMenuPresenter(pictures: pictures, composer: .init(
        textView: { [weak self] in self?.card.textView },
        focus: { [weak self] in self?.card.focus() },
        addControl: { [weak self] in self?.card.addControl }
    ))
    private lazy var channelMedia = ChannelMedia(session: session, channelId: channelId)
    /// A document open in Quick Look, kept while it shows.
    private var preview: FilePreview?
    /// The items last shown, for the picture viewer to swipe through.
    private var shownItems: [ChatItem] = []
    /// The message the shown rows' window was read around, if one was.
    private var shownAround: String?
    /// The day each row's message was written on, by plan ID, as its pill
    /// names it: what the pill held at the top says (`sticky`).
    private var dayOf: [String: String] = [:]
    /// The day of the messages at the top, held under the header while
    /// they scroll, Telegram's way; the next day's pill pushes it up.
    private let sticky = UIView()
    private let stickyLabel = UILabel()
    private var committing = false
    private var restoringDraft = false
    private var lastDraftEdit: Double = 0
    private let mentions: MentionPalette
    /// What an `@` offers besides people, as the agent composer's does.
    private let mentionPlaces: MentionPlacesFeed
    /// The smiley's panel and the stickers offered over the card, where the
    /// server has stickers.
    lazy var stickers = StickerComposer(session: session, card: card, host: self)
    private let composerScrim = HeaderScrimView(edge: .bottom)
    private let record = RecordButton(style: .composer)
    private let fold = FoldWatch()
    /// The text and selection before a recording, which its words follow.
    private var dictationOriginal: (text: String, selection: NSRange)?
    private let keyboardTracker = UIView()
    private var keyboard: ChatUltraKeyboard?
    private var insetMotion: ChatUltraKeyboard.Change?
    private var following: [Task<Void, Never>] = []
    /// The latest planning pass: only its rows are shown.
    private var planning: Task<Void, Never>?
    private var planned: (feed: ChannelFeed.State, key: ChatPlanner.Key, opened: Set<String>, calls: ChannelChat.Calls, receipts: ConversationReceipts.Shown, channels: [String: String], charts: [String: [String: Set<String>]])?
    /// Gen UI charts opened past their `maxHeight`, by row, then card.
    private var expandedCharts: [String: [String: Set<String>]] = [:]
    /// Happy Calls here: the header's call button, the strip under the
    /// header, and the calls its call messages refer to.
    private lazy var calls = HappyCallChannel(store: session.engine.calls, channelId: channelId, me: { [weak self] in self?.session.home.userId })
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
    /// `@channel` was picked in the draft: sent while the text still says it.
    private var pickedChannel = false
    /// Everyone on the server, as the bootstrap named them: offered after
    /// the members, and named by their links.
    private var serverPeople: [String: TeamUser] = [:]
    /// Who is in the channel: only they go into a message's mentions.
    private var memberIds: Set<String> { Set(feedState.members.map(\.userId)) }

    /// Whether `userId` may be mentioned here; anyone while the members
    /// haven't been read.
    private func isMember(_ userId: String) -> Bool { !feedState.membersLoaded && feedState.members.isEmpty || memberIds.contains(userId) }
    /// The Surfaces, conversations and channels picked, by what the
    /// composer shows ("@Name", "#name"): their links in what is kept and sent.
    private var placeLinks: [String: String] = [:]
    /// The server takes `@channel` (`capabilities.channelMentions`).
    private var channelMentionsServed = false
    /// The message the draft answers, as the feed holds it, and its bar.
    private var replyTo: MessagingWire.Message?
    /// The message the draft forwards, in the same bar; never beside `replyTo`.
    private var forward: MessageForward?
    /// The message the bar over the composer shows.
    private var attached: MessagingWire.Message? { forward?.message ?? replyTo }
    /// The keyboard comes up as the screen does: a message was picked to be sent here.
    var startsWriting = false
    private let replyBar = ComposerReplyBar()
    /// The refused replies already said (`Pending.replyDeleted`): those here
    /// when the channel opened, and each once after.
    private var saidReplyDeleted: Set<String>?
    /// The channels this phone knows, by ID, with their names.
    private var channelNames: [String: String] = [:]
    private var lastReadSent: Int?
    private var visible = false
    /// Marked unread here: nothing is marked read again until the reader scrolls.
    private var holdsUnread = false
    private var firstApply = true
    private var keyboardTop: CGFloat?
    /// The upload rings the sends' files have now.
    private var uploading: Set<String> = []
    /// What the Happy references in messages read as and open, as an
    /// agent conversation's (`References`): the store's, with this
    /// server's installation and the channel's people.
    private var references = References()
    private var known = References()
    private var rows: [Row] = []
    private var referencesWatch: Watch?
    private var agentWatch: Watch?
    /// What members' own agents are called and wear here, as last drawn.
    private var channelAgent = ChannelAgent()
    /// The messages' words already looked through for references to read, by ID.
    private var scannedTexts: [String: String] = [:]
    /// The web link each message shows a card for, by message ID, and when
    /// each link was last asked about from here.
    private var links: [String: String] = [:]
    private var linksAsked: [String: Date] = [:]

    init(session: Session, channelId: String, title: String? = nil, focusing messageId: String? = nil) {
        self.session = session
        focusMessageId = messageId
        self.channelId = channelId
        library = session.engine.messaging
        feed = session.engine.messaging.feed(for: channelId)
        // The agent chat's glass card, add and the microphone, as one row
        // that grows with its text: never the full card, so no fold.
        card = AgentInputCardView(configuration: AgentInputCardConfiguration(placeholder: Strings.Messaging.newMessage, showsAdd: true, compact: true, compactLines: 5), metrics: .glass)
        pictures = ComposerImagePicker(staging: ComposerAttachmentStaging(filesDirectory: session.engine.messaging.attachmentDirectory),
                                       maxFileBytes: MessagingRules.maxFileBytes, maxPhotoBytes: MessagingRules.maxPhotoBytes, maxItems: 10)
        mentions = MentionPalette(images: session.images)
        mentionPlaces = MentionPlacesFeed(session: session)
        planner = ChatPlanner(syntax: session.syntax)
        super.init(nibName: nil, bundle: nil)
        self.title = title
        header.titleView.text = title ?? ""
        header.resize()
        navigationItem.titleView = header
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
        sidebarVisited(.item("channel:\(channelId)"), session: session)
        followsTextSize()
        // Everything in the transcript is a bubble, so it lies on a
        // wallpaper, whose ground the header's and the composer's edges
        // fade into.
        let ground = UIColor(Palette.channelGround)
        view.backgroundColor = ground
        headerScrim.ground = ground
        composerScrim.ground = ground
        view.addSubview(wallpaper)
        view.accessibilityIdentifier = "channel"
        transcript.accessibilityIdentifier = "channel-list"
        transcript.host = self
        transcript.replySwipe.targetAt = { [weak self] id in
            guard let self, presentedViewController == nil, let message = feedState.messages.first(where: { $0.id == id }),
                  let action = replyAction(message) else { return nil }
            return .init(own: message.isOwn(session.home.userId), reply: { action.run() })
        }
        transcript.onReachedOldest = { [weak self] in self?.loadOlder() }
        transcript.onRowShown = { [weak self] _ in
            self?.wantReceipts()
            self?.wantCalls()
        }
        view.addSubview(transcript)
        sticky.isUserInteractionEnabled = false
        sticky.isHidden = true
        sticky.backgroundColor = UIColor(Palette.separatorPill)
        sticky.layer.cornerRadius = MessagingMetrics.pillHeight / 2
        sticky.layer.cornerCurve = .continuous
        sticky.accessibilityIdentifier = "channel-day"
        stickyLabel.font = .systemFont(ofSize: MessagingMetrics.pillTextSize, weight: .semibold)
        stickyLabel.textColor = UIColor(Palette.separatorText)
        stickyLabel.textAlignment = .center
        sticky.addSubview(stickyLabel)
        view.addSubview(sticky)
        headerScrim.presence = 0
        view.addSubview(headerScrim)
        view.addSubview(calls.strip)
        followPins()
        followReceipts()
        followTyping()
        calls.host = self
        calls.title = { [weak self] in self?.title ?? "" }
        calls.onHeader = { [weak self] in self?.showHeader(animated: true) }
        calls.onEntries = { [weak self] in self?.replan() }
        calls.onStrip = { [weak self] in self?.view.setNeedsLayout() }
        calls.start()
        empty.text = Strings.Messaging.empty
        empty.textColor = UIColor(Palette.textSecondary)
        empty.font = UIFont.preferredFont(forTextStyle: .subheadline)
        empty.adjustsFontForContentSizeCategory = true
        empty.textAlignment = .center
        empty.numberOfLines = 0

        card.usesGlass = true
        // The card's glass reads what is under it: no ground fading in
        // behind it.
        composerScrim.alpha = 0
        card.delegate = self
        setUpRecord()
        card.textView.accessibilityIdentifier = "composer"
        card.accessibilityIdentifier = "input"
        pictures.host = { [weak self] in self }
        pictures.onChange = { [weak self] in self?.updatePrimary() }
        card.textView.onPasteAttachment = { [weak self] in self?.pictures.paste() }
        composerScrim.isUserInteractionEnabled = false
        view.addSubview(composerScrim)
        replyBar.alpha = 0
        replyBar.onClose = { [weak self] in self?.detach() }
        view.addSubview(replyBar)
        view.addSubview(card)
        joinBar.isHidden = true
        joinBar.accessibilityIdentifier = "channel-join"
        joinBar.configuration?.cornerStyle = .capsule
        joinBar.configuration?.baseBackgroundColor = UIColor(Palette.text)
        joinBar.configuration?.baseForegroundColor = UIColor(Palette.background)
        joinBar.addAction(UIAction { [weak self] _ in self?.join() }, for: .primaryActionTriggered)
        view.addSubview(joinBar)
        channelAgent = session.channelAgent
        mentions.offersHappy = true
        mentions.agent = channelAgent
        Task { [weak self, library] in
            let served = await library.channelMentionsOffered()
            guard let self, served else { return }
            channelMentionsServed = true
            updateMentionPeople()
        }
        mentions.onPick = { [weak self] person in self?.mentioned(person) }
        mentions.onChange = { [weak self] in self?.view.setNeedsLayout() }
        mentions.feed = mentionPlaces
        mentions.onStart = { [weak self] in self?.readServerPeople() }
        readServerPeople()
        view.addSubview(mentions.list)
        stickers.onSend = { [weak self] sticker in self?.send(sticker) }
        stickers.onChange = { [weak self] in self?.view.setNeedsLayout() }
        view.addSubview(stickers.offer)
        stickers.start()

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
        fold.changed = { [weak self] in
            guard let self else { return }
            keyboard?.bent = fold.bent
            guard isViewLoaded, view.window != nil else { return }
            view.setNeedsLayout()
        }
        fold.watch(view)
        keyboard = ChatUltraKeyboard(list: transcript.list, view: view,
            accessoryHeight: { [weak self] in
                guard let self else { return 0 }
                return max(0, view.bounds.maxY - (keyboard?.height ?? 0) - composerFrame.minY)
            }, hasInput: { [weak self] in self?.card.textView.isFirstResponder == true },
            changed: { [weak self] change in self?.followKeyboard(change) })
        keyboard?.bent = fold.bent
        restoreDraft()

        // Back, the name's capsule and Compose, as an agent conversation
        // has them; the members and settings are on the page the capsule opens.
        header.onOpen = { [weak self] in self?.openSettings() }
        mayWrite = session.gate.allows(.contentWrite)
        showHeader(animated: false)
        accessWatch = session.watchAccess { [weak self] in
            guard let self else { return }
            let may = session.gate.allows(.contentWrite)
            guard may != mayWrite else { return }
            mayWrite = may
            showHeader(animated: false)
        }
        referencesWatch = session.watch { [weak self] snapshot in self?.follow(snapshot) }
        agentWatch = session.watchHome { [weak self] _ in self?.followAgent() }
        headerWatch = session.watchHeader { [weak self] state in
            guard let self else { return }
            linkState = state
            updateHeaderStatus()
        }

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
        let me = session.home.userId
        Task { [feed] in
            await feed.setMe(me)
            await feed.start()
        }
        registerForTraitChanges(UIView.textSizeTraits + [UITraitUserInterfaceStyle.self, ThemeTrait.self, UITraitDisplayScale.self]) { (self: Self, _) in
            self.replan()
        }
        NotificationCenter.default.addObserver(self, selector: #selector(becameActive), name: UIApplication.didBecomeActiveNotification, object: nil)
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        visible = true
        focusIfReady()
        if startsWriting {
            startsWriting = false
            card.focus()
        }
        sayForwardDeleted()
        MessageSound.shared.onScreen = channelId
        markReadIfAtFoot()
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        calls.start()
        if !card.textView.isFirstResponder { keyboardTop = nil }
        keyboard?.activate()
        view.setNeedsLayout()
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        visible = false
        if MessageSound.shared.onScreen == channelId { MessageSound.shared.onScreen = nil }
        typing?.stopped()
        if keyboard?.isDriving == true { keyboard?.dismissImmediately() }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        unavailable.hide(animated: false)
        // Its calls are followed while the page is in the stack.
        if isMovingFromParent || navigationController?.isBeingDismissed == true {
            calls.stop()
            pinned?.stop()
            receipts?.stop()
            typing?.stop()
            presence?.stop()
            // A window read far back is let go: the channel opens on its newest next time.
            Task { [feed] in await feed.returnToNewest() }
        }
        keyboard?.deactivate()
        ChatComposerMotion.land(list: transcript.list, riders: keyboardRiders, scrim: composerScrim)
    }

    // MARK: State

    private func libraryChanged(_ state: MessagingLibrary.State) {
        let joined = state.joined(channelId)
        libraryLoaded = state.loaded
        if !hasOpeningRead, let joined {
            hasOpeningRead = true
            readSeqAtOpen = joined.read.unread > 0 ? joined.read.readSeq : nil
            decideDivider()
        } else if !hasOpeningRead, state.loaded {
            // A preview: nothing of it is the reader's to have read.
            hasOpeningRead = true
            decideDivider()
        }
        // Left or archived elsewhere: the screen goes back.
        if self.joined != nil, joined == nil, state.loaded {
            self.joined = nil
            leave()
            return
        }
        let names = Dictionary(state.channels.compactMap { held in held.channel.name.map { (held.id, $0) } }, uniquingKeysWith: { first, _ in first })
        let changed = joined != self.joined || state.people != people || names != channelNames
        channelNames = names
        self.joined = joined
        people = state.people
        applyPreview()
        guard changed else { return }
        updateMentionPeople()
        followReply()
        applyHeader()
        referencesChanged()
        replan()
    }

    /// The store's references and rows, as an agent conversation follows them.
    private func follow(_ snapshot: Snapshot) {
        rows = snapshot.allRows
        followAgent()
        guard snapshot.references != known else { return }
        if snapshot.references.linkPreviews != known.linkPreviews { transcript.keepNewest() }
        known = snapshot.references
        referencesChanged()
    }

    /// The Chief of Staff was renamed or given another picture: members'
    /// agents are called and drawn so at once, everywhere here.
    private func followAgent() {
        let agent = session.channelAgent
        guard agent != channelAgent else { return }
        channelAgent = agent
        mentions.agent = agent
        updateHeaderStatus()
        updateReplyBar()
        replan()
    }

    /// The references messages read with: the store's, on this server,
    /// with the channel's people named as the directory names them.
    private func referencesChanged() {
        var next = known
        next.instanceId = session.instanceId
        next.server = HappyCloud.serverName(session.server)
        next.me = session.home.userId ?? next.me
        for (id, person) in people where !person.name.isEmpty { next.users[id] = person.name }
        guard next != references else { return }
        references = next
        replan()
    }

    /// The artifacts, people and agents the messages name that haven't been
    /// read, read once each: an artifact's title and card, a person's name,
    /// an agent's title.
    private func readNamed() {
        var artifacts: [String] = []
        var users: [String] = []
        var agents: [String] = []
        for message in feedState.messages where message.status == .active && !message.isService && !message.isCall && !message.text.isEmpty {
            guard scannedTexts[message.id] != message.text else { continue }
            scannedTexts[message.id] = message.text
            if session.client.signsIn { links[message.id] = LinkPreview.url(in: message.text, happy: references.happyPreviews) }
            artifacts += references.unread(in: message.text)
            users += references.unknownUsers(in: message.text)
            agents += references.unreadAgents(in: message.text)
        }
        // And the conversations messages were forwarded from.
        agents += references.unreadAgents(of: feedState.messages.compactMap { $0.forwardedFrom?.origin })
        let store = session.store
        if !artifacts.isEmpty { Task { await store.readArtifacts(artifacts) } }
        if !users.isEmpty { Task { await store.readUsers(users) } }
        if !agents.isEmpty { Task { await store.readAgents(agents) } }
    }

    private func feedChanged(_ state: ChannelFeed.State) {
        feedState = state
        readNamed()
        updateHeaderStatus()
        updatePrimary()
        decideDivider()
        updateMentionPeople()
        followReply()
        sayReplyDeleted()
        sayForwardDeleted()
        showUploads()
        replan()
    }

    private func decideDivider() {
        guard !dividerDecided, hasOpeningRead, feedState.loaded else { return }
        firstUnread = readSeqAtOpen.flatMap { MessagingRules.firstUnread(feedState.messages, readSeq: $0, me: session.home.userId) }
        dividerDecided = true
        replan()
    }

    /// The people an `@` offers: the channel's members first, then
    /// everyone else on the server.
    private func updateMentionPeople() {
        var everyone = serverPeople
        for member in feedState.members { if let person = people[member.userId] { everyone[member.userId] = person } }
        mentions.update(teammates: everyone.values.filter { !$0.name.isEmpty }, me: session.home.userId)
        mentions.update(present: memberIds)
        // Everyone, in a channel only: a DM's people are named.
        mentions.offersChannel = channelMentionsServed && joined?.channel.kind == .channel
    }

    /// The preview's Join in the composer's place, or the composer.
    private func applyPreview() {
        let previewing = previewing
        guard joinBar.isHidden == previewing else { return }
        joinBar.isHidden = !previewing
        card.isHidden = previewing
        replyBar.isHidden = previewing
        if previewing {
            let name = (title ?? "").trimmingCharacters(in: CharacterSet(charactersIn: "# "))
            joinBar.configuration?.title = joining ? "…" : Strings.Messaging.joinChannel(name)
        }
        view.setNeedsLayout()
    }

    /// Joins the channel previewed: the composer comes as the list has it.
    private func join() {
        guard !joining else { return }
        joining = true
        joinBar.configuration?.showsActivityIndicator = true
        Task { [weak self, library, channelId] in
            do {
                _ = try await library.join(channelId)
                Haptics.play(.drop)
            } catch {
                guard let self else { return }
                Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self)
            }
            self?.joining = false
            self?.joinBar.configuration?.showsActivityIndicator = false
        }
    }

    private func applyHeader() {
        guard let joined else { return }
        let names = people.mapValues(\.name)
        let channel = joined.channel
        let name = MessagingRules.title(channel, me: session.home.userId, names: names)
        if title != name { title = name }
        updateHeaderStatus()
        var configuration = card.configuration
        configuration.placeholder = Strings.Messaging.placeholder(channel, title: name)
        card.configuration = configuration
    }

    /// The channel's or DM's Share: a channel is a Surface, so its link
    /// is `surfaces/<id>`, opening its conversation on every client.
    private lazy var shareItem: UIBarButtonItem = ShareActions.barItem(identifier: "channel-share", session: session, from: self) { [weak self] in
        guard let self else { return nil }
        return ShareSubject(.reference(.init(kind: .surface, id: channelId)), title: title ?? "")
    }

    /// The call button at the bar's right, as an agent conversation's;
    /// compose is home's alone (Steve).
    private func showHeader(animated: Bool) {
        var trailing: [HeaderBar.Trailing: UIBarButtonItem] = [.share: shareItem]
        if let call = calls.headerItem() { trailing[.call] = call }
        let items = HeaderBar.trailing(trailing)
        ConversationHeader.show(true, title: header, items: items, on: navigationItem, animated: animated)
    }

    /// The header's grey line, where an agent conversation says what its
    /// agent is at: the link while it is on its way ("connecting…",
    /// "updating…" until the messages are read), then who is here: in a DM
    /// with one other person, whether they are online or when they were
    /// last, and what they say they are at.
    private func updateHeaderStatus() {
        followPresence()
        // Their status's emoji stands after their name, here alone: what
        // the title is said in elsewhere is the name.
        let shown = [title, presence?.status?.emoji].compactMap { $0 }.joined(separator: " ")
        if header.titleView.text != shown { header.titleView.text = shown; header.resize() }
        let state = LinkState.chat(home: linkState, historyRead: feedState.loaded || feedState.failed)
        let spins = Strings.HeaderStatus.spins(state)
        header.status = spins ? Strings.HeaderStatus.text(state)
            : typing?.words ?? thinking ?? presence?.line ?? joined.map { Strings.Messaging.headerStatus($0.channel) } ?? Strings.HeaderStatus.text(state)
        header.statusSpins = spins
    }

    /// "Happy (for Olga) is thinking…", by the agent's name here, while members' agents work on a
    /// summons here, as the channel's snapshot and its live events say.
    private var thinking: String? {
        let owners = joined?.channel.working.map(\.ownerUserId) ?? []
        guard !owners.isEmpty else { return nil }
        let me = session.home.userId
        let names = people.mapValues(\.name)
        var seen: Set<String> = []
        return Strings.Messaging.thinking(owners.filter { seen.insert($0).inserted }.map { $0 == me ? Strings.Messaging.forYou : MessagingRules.name(of: $0, in: names) }, agent: channelAgent.name)
    }

    /// The bar's compose: a new task in this screen's place, so Back still
    /// leads home, as an agent conversation's compose does.
    private func compose() {
        guard !composing, mayWrite, let navigationController, navigationController.topViewController === self else { return }
        composing = true
        let (store, session) = (session.store, session)
        Task { @MainActor in
            defer { composing = false }
            let chat = await NewWork.chat(session, task: store.newTask(drafts: session.drafts))
            guard self.navigationController?.topViewController === self else { return }
            Haptics.play(.newWork)
            ComposeNavigation.replace(self, with: chat, keyboard: false)
        }
    }

    private func leave() {
        guard let navigation = navigationController, let index = navigation.viewControllers.firstIndex(of: self) else { return }
        navigation.setViewControllers(Array(navigation.viewControllers[..<index]), animated: true)
    }

    // MARK: Transcript

    private var transcriptWidth: CGFloat {
        ChatScreenLayout.transcript(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets)).width
    }

    private var planKey: ChatPlanner.Key {
        var key = ChatPlanner.Key(width: transcriptWidth, maxContentWidth: ContentWidth.maxWidth, environment: traitCollection.textEnvironment)
        key.people = ChannelChat.people(people, me: session.home.userId, showsAuthors: joined.map { MessagingRules.showsAuthors($0.channel) } ?? true, agent: channelAgent)
        key.references = references
        key.server = HappyCloud.serverName(session.server)
        return key
    }

    /// A Gen UI card's charts, expanded or folded where they are.
    func genUIExpanded(_ expanded: Set<String>, card: String, row: String) {
        expandedCharts[row, default: [:]][card] = expanded.isEmpty ? nil : expanded
        if expandedCharts[row]?.isEmpty == true { expandedCharts[row] = nil }
        transcript.holdPlace()
        replan()
    }

    /// The transcript as the feed stands, planned off the main thread
    /// once it is loaded and where "New messages" goes is decided, so the
    /// first rows shown place the list.
    private func replan() {
        guard isViewLoaded, feedState.loaded, dividerDecided, transcriptWidth > 0 else { return }
        let key = planKey
        let callEntries = calls.entries
        let shownReceipts = receipts?.shown ?? .init()
        if let planned, planned.feed == feedState, planned.key == key, planned.opened == opened, planned.calls == callEntries, planned.receipts == shownReceipts, planned.channels == channelNames, planned.charts == expandedCharts { return }
        planned = (feedState, key, opened, callEntries, shownReceipts, channelNames, expandedCharts)
        wantReceipts()
        var files: [String: MessagingWire.File] = [:]
        var cardPictures: Set<String> = []
        // What quotes show may not be in the history.
        for message in feedState.referenced.values {
            for file in message.attachments { files[file.digest] = file }
        }
        for message in feedState.messages {
            for file in message.attachments { files[file.digest] = file }
            for case .genui(_, let media) in message.embeds { cardPictures.formUnion(media.map(\.digest)) }
        }
        channelMedia.files = files
        channelMedia.cardPictures = cardPictures
        readForwardFiles()
        let sending = feedState.pending.flatMap { $0.files ?? [] }
        channelMedia.sent = Dictionary(sending.map { ($0.id, $0.poster ?? $0.url) }, uniquingKeysWith: { first, _ in first })
        channelMedia.digests = Dictionary(sending.map { ($0.id, $0.digest) }, uniquingKeysWith: { first, _ in first })
        let (feed, me, first, opened, planner, channels, references, expanded) = (feedState, session.home.userId, firstUnread, opened, planner, channelNames, references, expandedCharts)
        planning?.cancel()
        planning = Task { [weak self] in
            let receipt = self?.receipts.map { follower in { (id: String) in follower.receipt(id) } }
            let states = receipt.map { receipt in Dictionary(uniqueKeysWithValues: feed.messages.filter { $0.isOwn(me) && !$0.isCall && $0.status == .active }.map { ($0.id, receipt($0.id)) }) }
            let items = await Task.detached(priority: .userInitiated) { ChannelChat.items(feed, me: me, firstUnread: first, calls: callEntries, receipts: states, channels: channels, references: references) }.value
            let plans = await planner.plans(items, key: key, copied: nil, opened: opened, expanded: expanded)
            guard !Task.isCancelled, let self else { return }
            shownItems = items
            shownAround = feed.windowAround
            dayOf = ChannelChat.days(items)
            show(plans)
            wantCalls()
        }
    }

    private func show(_ plans: [ChatRowPlan]) {
        // Opened on the first unread when there is one, else at the foot;
        // on a message, there (`focusIfReady`).
        if firstApply, focusMessageId == nil, plans.contains(where: { $0.id == ChannelChat.dividerId }) {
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
        focusIfReady()
        placeSticky()
        readLinkPreviews()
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

    /// A message to open on (a mention, a link): one held stands in the
    /// middle and lights up (`ChatFocus`); any other is read with the
    /// window around it (`ChannelFeed.openAround`), newer pages after it
    /// read as the reader scrolls down.
    private var focusMessageId: String?
    private var focusReading = false
    /// The message opened on isn't here: it says so over the transcript.
    private let unavailable = WarningToastView()

    private func focusIfReady() {
        guard let id = focusMessageId, feedState.loaded, !focusReading, view.window != nil else { return }
        if transcript.focus(id) {
            focusMessageId = nil
            return
        }
        if shownItems.contains(where: { $0.id == id }) { return }
        // Its window is held: its rows may still be planned (`show` asks
        // again), and once they show without it, it isn't here.
        if feedState.windowAround == id {
            guard shownAround == id else { return }
            focusMessageId = nil
            return sayUnavailable(unavailable)
        }
        focusReading = true
        Task { [weak self, feed] in
            let opening = await feed.openAround(id)
            guard let self else { return }
            focusReading = false
            switch opening {
            // The feed's state may come after; its rows ask again.
            case .opened: if feedState.windowAround == id { focusIfReady() }
            case .missing: focusMessageId = nil; sayUnavailable(unavailable)
            case .failed: focusMessageId = nil
            }
        }
    }

    /// Near the end of a window short of the newest: the next newer page.
    private func loadNewerIfNear() {
        guard feedState.hasNewer, !feedState.loadingNewer, transcript.distanceFromNewest < max(transcript.viewportHeight, 400) else { return }
        Task { [feed] in await feed.newer() }
    }

    // MARK: Layout

    /// Where the transcript's rows start: under the bar, and the call
    /// strip and the pins when they show.
    private var contentTop: CGFloat = 0
    /// The channel's pinned messages, under the bar where the server keeps them.
    private var pinned: PinnedMessages?
    private var receipts: ReceiptsFollower?
    private var typing: TypingFollower?
    private var presence: PresenceFollower?

    /// Who else is typing, in the header, where the server relays it.
    private func followTyping() {
        guard typing == nil, session.home.serves("typing") else { return }
        let typing = TypingFollower(session: session, conversation: .channel(channelId))
        typing.changed = { [weak self] in self?.updateHeaderStatus() }
        self.typing = typing
        typing.start()
    }

    /// The one other person a DM is with, where the server says who is
    /// online: asked for as soon as both are known.
    private func followPresence() {
        let partner = joined.flatMap { MessagingRules.partner($0.channel, me: session.home.userId) }
        guard presence?.userId != partner else { return }
        presence?.stop()
        presence = nil
        guard let partner, PresenceFollower.served(session.home) else { return }
        let presence = PresenceFollower(session: session, userId: partner)
        presence.changed = { [weak self] in self?.updateHeaderStatus() }
        self.presence = presence
        presence.start()
    }

    /// Read receipts, where the server keeps them.
    private func followReceipts() {
        guard receipts == nil, session.home.serves("readReceipts") else { return }
        let receipts = ReceiptsFollower(session: session, conversation: .channel(channelId))
        receipts.changed = { [weak self] in self?.replan() }
        self.receipts = receipts
        receipts.start()
    }

    /// Asks after the reader's own messages on screen.
    private func wantReceipts() {
        guard let receipts else { return }
        let me = session.home.userId
        let shown = transcript.onScreen.ids
        receipts.want(feedState.messages.filter { $0.isOwn(me) && !$0.isCall && $0.status == .active && shown.contains($0.id) }.map(\.id))
    }

    /// Reads the calls the call messages on screen refer to, where they
    /// aren't held; a call message deleted lets its call go.
    private func wantCalls() {
        let shown = transcript.onScreen.ids
        var wanted: [String] = []
        for message in feedState.messages where message.isCall {
            guard let callId = message.call?.callId else { continue }
            if message.status != .active {
                calls.messageDeleted(callId: callId)
            } else if shown.contains(message.id) {
                wanted.append(callId)
            }
        }
        calls.want(wanted)
    }

    private func followPins() {
        guard pinned == nil, session.home.serves("messagePins") else { return }
        let channelId = channelId
        let pinned = PinnedMessages(session: session, conversation: .channel(channelId))
        pinned.host = self
        pinned.open = { [weak self] messageId in _ = self?.focus(HappyLink.Message(conversation: .channel(channelId), messageId: messageId)) }
        pinned.changed = { [weak self] in self?.view.setNeedsLayout() }
        self.pinned = pinned
        view.insertSubview(pinned.bar, aboveSubview: headerScrim)
        pinned.start()
    }

    /// The system's controls came to a side, or left it: the pinned bar's column follows.
    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let maxWidth = ContentWidth.maxWidth
        let guide = keyboardTracker.frame.minY
        let safe = LayoutInsets(view.safeAreaInsets)
        if keyboard?.followsGuide == true, let up = keyboardTop, up < view.bounds.maxY { keyboardTop = guide }
        let rest = keyboardTop ?? (guide < view.bounds.maxY - safe.bottom - 0.5 ? guide : .greatestFiniteMagnitude)
        keyboard?.prepareLayout(guideTop: guide)
        let top = keyboard.flatMap { $0.isActive ? $0.keyboardTop(guideTop: guide) : nil } ?? rest
        header.maxWidth = ChatTitleLayout.maxWidth(barWidth: transcriptWidth)
        let layout = ChatScreenLayout(size: view.bounds.size, safeArea: safe, keyboardTop: top, maxContentWidth: maxWidth, placement: .glass,
                                      cardHeight: { [card] width in card.height(fitting: width) + self.replyRoom(width) })
        // The reply bar over the card, or, put away, behind it.
        let composer = ComposerReplyLayout.split(layout.card, room: replyRoom(layout.card.width))
        card.setLayoutFrame(composer.card)
        if attached != nil {
            replyBar.setLayoutFrame(composer.bar)
        } else {
            replyBar.setLayoutFrame(CGRect(origin: composer.card.origin, size: replyBar.layout(width: composer.card.width).size))
        }
        if !joinBar.isHidden {
            let height = min(card.frame.height, 50)
            joinBar.frame = CGRect(x: card.frame.minX, y: card.frame.maxY - height, width: card.frame.width, height: height)
        }
        composerScrim.setLayoutFrame(ChatFootLayout(size: view.bounds.size, card: layout.card).scrim)
        headerScrim.setLayoutFrame(layout.headerScrim)
        // The transcript starts under the navigation bar and scrolls under
        // it; its foot is the composer's edge.
        if wallpaper.frame != view.bounds { wallpaper.frame = view.bounds }
        if transcript.frame != view.bounds { transcript.frame = view.bounds }
        transcript.followBudget = ChatFollow.budget(body: ChatTextStyles.text, scale: traitCollection.textEnvironment?.scale ?? .standard)
        // The call strip stands under the header; the transcript starts under it.
        var listTop = view.safeAreaInsets.top
        if !calls.strip.isHidden {
            let strip = calls.strip.layout(width: transcriptWidth, maxWidth: maxWidth, top: 4)
            calls.strip.setLayoutFrame(CGRect(x: safe.left, y: view.safeAreaInsets.top, width: transcriptWidth, height: strip.size.height))
            calls.strip.apply(strip)
            listTop += strip.size.height
        }
        if let pinned {
            pinned.layout(width: view.bounds.width, barFoot: listTop, maxWidth: maxWidth, sides: LayoutInsets(view.safeAreaInsets))
            listTop += pinned.room
        }
        contentTop = listTop
        transcript.setViewport(frame: layout.list, insets: UIEdgeInsets(top: listTop, left: 0, bottom: layout.listBottom, right: 0), keyboard: insetMotion)
        mentions.place(card: composerFrame, top: view.safeAreaInsets.top + SlashPaletteLayout.gap, scale: traitCollection.displayScale)
        stickers.place(card: composerFrame, top: view.safeAreaInsets.top + SlashPaletteLayout.gap)
        keyboard?.refresh()
        replan()
        placeSticky()
        placeUnavailable(unavailable)
    }

    /// The day pill held at the top: the day of the rows there, 8 under the
    /// header, pushed up by the next day's pill as it comes; hidden at the
    /// top of the transcript and while that day's own pill shows there.
    private func placeSticky() {
        typealias M = MessagingMetrics
        let rest = contentTop + M.stickyTop
        let inset = (M.separatorRow - M.pillHeight) / 2
        var current: (id: String, isDay: Bool, top: CGFloat)?
        var next: CGFloat?
        for (id, frame) in transcript.loadedRowFrames(in: view).sorted(by: { $0.frame.minY < $1.frame.minY }) {
            let isDay = id.hasPrefix(ChannelChat.dayPrefix)
            let top = isDay ? frame.minY + inset : frame.minY
            if top <= rest { current = (id, isDay, top) } else if isDay { next = top; break }
        }
        guard let current, let label = dayOf[current.id], !(current.isDay && current.top > rest - M.pillHeight) else {
            sticky.isHidden = true
            return
        }
        if stickyLabel.text != label { stickyLabel.text = label }
        let layout = SeparatorPillLayout(width: transcriptWidth, maxWidth: ContentWidth.maxWidth, label: stickyLabel.sizeThatFits(CGSize(width: transcriptWidth, height: M.pillHeight)))
        let y = SeparatorPillLayout.stickyY(rest: rest, next: next)
        sticky.setLayoutFrame(layout.pill.offsetBy(dx: 0, dy: y - layout.pill.minY))
        stickyLabel.setLayoutFrame(layout.label.offsetBy(dx: -layout.pill.minX, dy: -layout.pill.minY))
        sticky.isHidden = false
    }

    private var keyboardRiders: [UIView] { [card, replyBar, composerScrim, mentions.list, stickers.offer] }

    /// What the reply bar takes over the composer's card; none without one.
    private func replyRoom(_ width: CGFloat) -> CGFloat {
        attached == nil ? 0 : replyBar.layout(width: width).room
    }

    /// The card and the reply bar over it.
    private var composerFrame: CGRect { attached == nil ? card.frame : card.frame.union(replyBar.frame) }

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
        placeSticky()
        readLinkPreviews()
        if transcript.distanceFromOldest < 200 { loadOlder() }
        // Read on as the reader scrolls down, not as the list settles on the message opened.
        if transcript.list.isTracking || transcript.list.isDecelerating { loadNewerIfNear() }
        markReadIfAtFoot()
    }

    @objc private func becameActive() { markReadIfAtFoot() }

    /// The cards of the web links in the messages near the screen are read,
    /// as an agent conversation reads them.
    private func readLinkPreviews() {
        guard !links.isEmpty else { return }
        let now = Date()
        var urls: [String] = []
        for id in transcript.planIDsNearScreen {
            guard let url = links[id] else { continue }
            if let asked = linksAsked[url], now.timeIntervalSince(asked) < LinkPreviewCache.retryAfter { continue }
            linksAsked[url] = now
            urls.append(url)
        }
        guard !urls.isEmpty else { return }
        let store = session.store
        Task { await store.readLinkPreviews(urls) }
    }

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
        stickers.textChanged()
        if !restoringDraft {
            draftEdited(card.text)
            typing?.edited(card.text)
        }
    }

    func agentInputCardDidChangeSelection(_ card: AgentInputCardView) {
        mentions.update(units: card.textUnits, selection: card.selectedRange)
    }

    func agentInputCardDidInvalidateHeight(_ card: AgentInputCardView) {
        guard card.animatesHeightChange else { view.setNeedsLayout(); return }
        composerResized()
    }

    /// The composer grows or shrinks, the transcript riding its edge.
    private func composerResized(_ alongside: @escaping () -> Void = {}) {
        let ultra = transcript.list
        insetMotion = .init(transition: .easeInOut(0.2), compensates: !(ultra.isTracking || ultra.isDragging || ultra.isDecelerating))
        defer { insetMotion = nil }
        UIView.animate(withDuration: 0.2) { alongside(); self.view.setNeedsLayout(); self.view.layoutIfNeeded() }
    }

    func agentInputCardDidChangeFocus(_ card: AgentInputCardView) { stickers.focusChanged() }
    func agentInputCardDidPressEmoji(_ card: AgentInputCardView) { stickers.toggle() }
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
        let hasContent = forward != nil || !pictures.images.isEmpty || !card.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        var configuration = card.configuration
        configuration.primaryAction = AgentInputPrimaryAction.resolve(
            hasComposerContent: hasContent, isSendBlocked: false, isSendDisabled: false, showAbortButton: false, canAbort: false, canRecord: true
        )
        configuration.isPrimaryBusy = committing
        // A sent file's ring is on its tile in the transcript, as the agent
        // chat's is: the composer doesn't hold it too, so it doesn't shrink
        // and move the transcript when the upload ends.
        configuration.attachments = pictures.images.map { AgentInputAttachmentPreview($0) }
        guard configuration != card.configuration else { return }
        card.configuration = configuration
    }

    /// The agent chat's microphone in send's place while the card is
    /// empty: what is said goes as the next message, or, stopped while
    /// locked, waits typed in; thrown away, the card is as it was.
    private func setUpRecord() {
        record.bar = { [weak self] in
            guard let self, card.window != nil else { return nil }
            let button = record.convert(record.bounds, to: nil)
            let leading = card.convert(card.actionRowFrame, to: nil).minX
            return RecordBar(frame: RecordOverlayLayout.capsule(button: button, leading: leading), cornerRadius: button.height / 2, ground: .grown)
        }
        record.onResult = { [weak self] result in self?.dictated(result) }
        record.onRecording = { [weak self] recording in
            guard let self else { return }
            if recording { dictationOriginal = (card.text, card.selectedRange) }
            card.isDictating = recording
        }
        record.onTranscript = { [weak self] finalized, volatile in
            let words = finalized.isEmpty || volatile.isEmpty ? finalized + volatile : finalized + " " + volatile
            self?.showDictation(words, volatileLength: (volatile as NSString).length)
        }
        record.onDiscard = { [weak self] in self?.discardDictation() }
        record.multilingual = { [weak self] in self?.session.localSettings.multilingualDictation ?? true }
        record.binSpot = { [weak self] in RecordBinSpot(icon: self?.card.addControl) }
        card.recordButton = record
    }

    private func dictated(_ result: RecordButton.Result) {
        let words: String
        switch result {
        case .send(let said), .draft(let said): words = said
        }
        showDictation(words, volatileLength: 0)
        dictationOriginal = nil
        card.recordEnded()
        switch result {
        case .send: send()
        case .draft: card.focus()
        }
    }

    private func showDictation(_ words: String, volatileLength: Int) {
        guard let original = dictationOriginal else { return }
        let separator = original.text.isEmpty || original.text.last?.isWhitespace == true || words.isEmpty ? "" : " "
        card.setDictatedText(original.text + separator + words, volatileLength: volatileLength)
    }

    private func discardDictation() {
        guard let original = dictationOriginal else { return }
        dictationOriginal = nil
        if card.text != original.text { card.setText(original.text, selection: original.selection) }
        card.recordEnded()
    }

    private func restoreDraft() {
        let (store, id) = (session.drafts, channelId)
        Task { [weak self] in
            guard let draft = await store.channel(id), let self, lastDraftEdit == 0 else { return }
            restoringDraft = true
            lastDraftEdit = draft.updatedAt
            picked = draft.mentions ?? [:]
            pickedChannel = draft.mentionsChannel == true
            // Kept as Markdown: its places' links show as "@Name" and "#name".
            let shown = Mentions.shown(draft.text)
            placeLinks = shown.links
            card.setText(shown.text, selection: NSRange(location: (shown.text as NSString).length, length: 0), animatesHeight: false)
            restoringDraft = false
            updatePrimary()
            if let forward = draft.forward {
                guard attached == nil, lastDraftEdit == draft.updatedAt else { return }
                show(reply: nil, forward: forward, animated: false)
            } else if let answered = draft.replyTo {
                await feed.refer(to: answered)
                // Its newest copy: it may have been deleted since.
                let held = await feed.current.quoted(answered.id) ?? answered
                guard attached == nil, lastDraftEdit == draft.updatedAt, held.isAnswerable else { return }
                show(reply: held, forward: nil, animated: false)
            }
        }
    }

    private func draftEdited(_ text: String) {
        let at = max((Date().timeIntervalSince1970 * 1000).rounded(), lastDraftEdit + 1)
        lastDraftEdit = at
        let text = Mentions.markdown(text, links: placeLinks)
        let (store, id, mentions, everyone, answered, forward) = (session.drafts, channelId, picked, pickedChannel, replyTo, forward)
        Task { await store.keepChannel(id, text: text, mentions: mentions, mentionsChannel: everyone, replyTo: answered, forward: forward, at: at) }
    }

    // MARK: Replies and forwards

    /// The next message answers `message`, kept with the draft.
    private func replyAction(_ message: MessagingWire.Message) -> MenuItem? {
        guard message.isAnswerable, joined != nil, session.home.serves("channelReplies") else { return nil }
        return MenuItem(title: Strings.Messaging.reply, icon: "arrow-undo-outline") { [weak self] in self?.reply(to: message) }
    }

    private func reply(to message: MessagingWire.Message) {
        guard message.id != replyTo?.id else { return card.focus() }
        show(reply: message, forward: nil, animated: true)
        draftEdited(card.text)
        // Kept for its bar though the history may let it go.
        Task { [feed] in await feed.refer(to: message) }
        card.focus()
        UIAccessibility.post(notification: .layoutChanged, argument: replyBar)
    }

    /// Send to… chose this channel while it is open: `prefill` goes into
    /// the composer as it stands, kept as the draft, the keyboard up.
    func append(_ prefill: ChatPrefill) {
        let text = prefill.applied(to: card.text).text
        card.setText(text, selection: NSRange(location: (text as NSString).length, length: 0), animatesHeight: false)
        updatePrimary()
        card.focus()
    }

    /// The next send forwards `forward`, after what is typed.
    func attach(_ forward: MessageForward) {
        show(reply: nil, forward: forward, animated: true)
        draftEdited(card.text)
        card.focus()
        UIAccessibility.post(notification: .layoutChanged, argument: replyBar)
    }

    /// Closed: the next message answers and forwards nothing.
    private func detach(animated: Bool = true) {
        guard attached != nil else { return }
        show(reply: nil, forward: nil, animated: animated)
        draftEdited(card.text)
    }

    private func show(reply: MessagingWire.Message?, forward next: MessageForward?, animated: Bool) {
        replyTo = reply
        forward = next
        stickers.forwards = next != nil
        let shows = attached != nil
        updateReplyBar()
        updatePrimary()
        guard isViewLoaded, view.window != nil, animated else {
            replyBar.alpha = shows ? 1 : 0
            view.setNeedsLayout()
            return
        }
        composerResized { [replyBar] in replyBar.alpha = shows ? 1 : 0 }
    }

    private func updateReplyBar() {
        replyBar.accessibilityElementsHidden = attached == nil
        guard let message = attached else { return }
        readForwardFiles()
        for file in message.attachments where channelMedia.files[file.digest] == nil { channelMedia.files[file.digest] = file }
        if let forward {
            replyBar.show(forwarding: forward, references: references, agent: channelAgent.name) { [people] in people[$0]?.name }
        } else {
            replyBar.show(answering: message, references: references, agent: channelAgent.name) { [people] in people[$0]?.name }
        }
    }

    /// The files of messages on their way here are read where those are.
    private func readForwardFiles() {
        for forward in feedState.pending.compactMap(\.forward) + [forward].compactMap({ $0 }) where forward.message.channelId != channelId {
            guard case .channel = forward.source else { continue }
            for file in forward.message.attachments {
                channelMedia.files[file.digest] = file
                channelMedia.origins[file.digest] = forward.message.channelId
            }
            for case .genui(_, let media) in forward.message.embeds {
                for one in media {
                    channelMedia.cardPictures.insert(one.digest)
                    channelMedia.origins[one.digest] = forward.message.channelId
                }
            }
        }
    }

    /// Says once that a message to be forwarded was deleted; the feed let it go.
    private func sayForwardDeleted() {
        guard let reason = feedState.forwardRefusal, visible, presentedViewController == nil else { return }
        Task { [feed] in await feed.saidForwardDeleted() }
        Alerts.show(Strings.Messaging.notSent, reason, on: self)
    }

    /// The message being answered as it is now: edited, its bar says so;
    /// deleted, there is nothing to answer.
    private func followReply() {
        if let forward {
            // Forwarded where it stands, it is followed as it changes.
            guard case .channel = forward.source, forward.message.channelId == channelId, let now = feedState.quoted(forward.message.id) else { return updateReplyBar() }
            guard now.isAnswerable else {
                detach()
                return Alerts.show(Strings.Messaging.forward, Strings.Messaging.messageDeleted, on: self)
            }
            self.forward?.message = now
            return updateReplyBar()
        }
        guard let answered = replyTo else { return }
        let now = feedState.quoted(answered.id) ?? answered
        guard now.isAnswerable else {
            return detach()
        }
        replyTo = now
        updateReplyBar()
    }

    /// Says once why a reply wasn't sent: it stays, with its words, to be
    /// sent again on its own or discarded.
    private func sayReplyDeleted() {
        let refused = Set(feedState.pending.filter { $0.replyDeleted == true }.map(\.id))
        guard let said = saidReplyDeleted else {
            if feedState.loaded { saidReplyDeleted = refused }
            return
        }
        guard !refused.isSubset(of: said), presentedViewController == nil else { return }
        saidReplyDeleted = said.union(refused)
        Alerts.show(Strings.Messaging.notSent, Strings.Messaging.replyDeleted, on: self)
    }

    /// Everyone on the server, as the newest bootstrap named them.
    private func readServerPeople() {
        let engine = session.engine
        Task { [weak self] in
            let teammates = await engine.teammates()
            guard let self, teammates != serverPeople else { return }
            serverPeople = teammates
            updateMentionPeople()
        }
    }

    /// A member picked for the `@` word at the caret: "@Name" in the text,
    /// and their ID sent with it while that stays. A Surface, conversation
    /// or channel shows as "@Name" or "#name" and is sent as its link.
    private func mentioned(_ person: ComposerSuggestion) {
        if case .place = person.kind {
            let shown = Mentions.shown(person)
            placeLinks[shown.text] = shown.link
            let result = Mentions.apply(person, to: card.text, selection: card.selectedRange)
            card.setText(result.text, selection: NSRange(location: result.cursor, length: 0))
            return
        }
        // Happy: `@happy` in the text, which summons the writer's own agent; no one is mentioned.
        if case .happy = person.kind {
            let result = Mentions.apply(person, to: card.text, selection: card.selectedRange)
            card.setText(result.text, selection: NSRange(location: result.cursor, length: 0))
            return
        }
        // Everyone: `@channel` in the text, sent as `mentionsChannel` while it stays.
        if case .channel = person.kind {
            pickedChannel = true
            let result = Mentions.apply(person, to: card.text, selection: card.selectedRange)
            card.setText(result.text, selection: NSRange(location: result.cursor, length: 0))
            return
        }
        guard case .person(let teammate) = person.kind else { return }
        // Someone outside the channel is named by their link: the server
        // takes only members in a message's mentions.
        guard isMember(teammate.id) else {
            let shown = Mentions.shown(person)
            placeLinks[shown.text] = shown.link
            let result = Mentions.apply(person, to: card.text, selection: card.selectedRange)
            card.setText(result.text, selection: NSRange(location: result.cursor, length: 0))
            return
        }
        picked[teammate.id] = teammate.name
        let result = Mentions.apply(person, to: card.text, selection: card.selectedRange)
        card.setText(result.text, selection: NSRange(location: result.cursor, length: 0))
    }

    private func send() {
        let typed = card.text
        // Places go as their links, so only people's "@Name" are left to mention.
        let text = Mentions.markdown(typed.trimmingCharacters(in: .whitespacesAndNewlines), links: placeLinks)
        guard !committing, forward != nil || !text.isEmpty || !pictures.images.isEmpty || pictures.isPreparing else { return }
        committing = true
        updatePrimary()
        typing?.stopped()
        let mentioned = MessagingRules.mentions(in: text, picked: picked.filter { isMember($0.key) })
        let everyone = MessagingRules.mentionsChannel(in: text, picked: pickedChannel)
        let original = pictures.images.map(\.id)
        let (answered, forwarded) = (replyTo, forward)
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
            guard selection.count == original.count, forwarded != nil || !text.isEmpty || !selection.isEmpty else { transcript.flight = nil; return }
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
                await feed.send(id: id, text: text, mentions: mentioned, mentionsChannel: everyone, files: files, replyTo: answered, forward: forwarded)
                ShareExtensionFeed.current?.sent(to: .channel(channelId), on: session.accountID)
                if let sent = forwarded?.message ?? answered, attached?.id == sent.id, (forward == nil) == (forwarded == nil) { detach(animated: false) }
                // Text the person typed during file preparation is still their draft.
                if card.text == typed {
                    picked = [:]
                    pickedChannel = false
                    placeLinks = [:]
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

    /// A sticker goes at once as a message of its own, answering what the
    /// bar over the composer shows; the draft and what is attached stay.
    private func send(_ sticker: Sticker) {
        guard forward == nil else { return }
        typing?.stopped()
        holdsUnread = false
        Haptics.play(.send)
        transcript.revealNextSend(animated: true)
        let answered = replyTo
        detach()
        Task { [feed] in await feed.send(text: "", mentions: [], sticker: sticker, replyTo: answered) }
    }

    // MARK: Messages

    /// The same, for the harness and tests.
    func heldActions(_ id: String) -> [MenuItem] { actions(id) }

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
        let link = CopyLinkItem.message(.init(conversation: .channel(channelId), messageId: message.id), in: session)
        let pin = message.isService || message.isCall ? nil : pinned?.item(for: message.id)
        let info = message.isOwn(session.home.userId) && !message.isCall
            ? receipts?.infoItem(message.id, host: self) { [weak self] userId in self?.openProfile(userId) } : nil
        // The reader's own agent's message: its conversation, which only they may open.
        let happy = message.isAgent && message.agent?.ownerUserId == session.home.userId
            ? MenuItem(title: Strings.Messaging.openMyHappy(channelAgent.name), icon: "chatbubbles-outline") { [weak self] in self?.openMyHappy(message.agent?.agentId) } : nil
        // Answered where the reader may post; forwarded from a preview too.
        let reply = replyAction(message)
        let forward = forwardItem(id)
        // The pack of a sticker anybody may look at.
        let pack = stickerPackItem(message.attachments.lazy.compactMap { $0.isSticker ? $0.sticker?.packId : nil }.first, session: session)
        return [reply, forward, pack, happy, shareItem(id) ?? link, pin, info].compactMap { $0 } + ownActions(message)
    }

    /// Forward on message `id`, held or in the picture viewer.
    private func forwardItem(_ id: String) -> MenuItem? {
        guard session.home.serves("channelForwards"), let message = feedState.messages.first(where: { $0.id == id }), message.isAnswerable else { return nil }
        return MenuItem(title: Strings.Messaging.forward, icon: "arrow-redo-outline") { [weak self] in
            guard let self else { return }
            // Only a public channel is previewed.
            let isPublic = joined.map { $0.channel.kind == .channel && $0.channel.visibility == .public } ?? true
            let url = CopyLinkItem.link(.message(.init(conversation: .channel(channelId), messageId: id)), in: session)
            ShareSending.forward(MessageForward(message, isPublic: isPublic), link: url, session: session, from: self)
        }
    }

    /// Its Share… (Share's sheet), its link the message's; none for one
    /// that is still on its way.
    private func shareItem(_ id: String) -> MenuItem? {
        guard feedState.messages.contains(where: { $0.id == id && $0.status == .active }) else { return nil }
        return ShareActions.holdItem(ShareSubject(.message(.init(conversation: .channel(channelId), messageId: id)),
                                                  title: Strings.Shares.messageIn(title ?? "")), session: session, from: self)
    }

    /// The reader's own @happy agent's conversation here: `agentId` when a
    /// message of its names it, else the one the server says is theirs;
    /// none until they first summoned it.
    func openMyHappy(_ agentId: String? = nil) {
        let (routes, channelId) = (library.routesForScreens, channelId)
        Task { @MainActor [weak self] in
            let found: String?
            if let agentId { found = agentId } else {
                do { found = try await routes.channelAgent(channelId) }
                catch {
                    if let self { Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self) }
                    return
                }
            }
            guard let self else { return }
            guard let found else { return Alerts.show(Strings.Messaging.noHappyYet(channelAgent.name), Strings.Messaging.noHappyYetBody(channelAgent.name), on: self) }
            navigationController?.pushViewController(ChatViewController(session: session, agentId: found, title: channelAgent.name, spaceId: nil, intro: nil), animated: true)
        }
    }

    /// What a held message's reaction bar offers, where the server takes
    /// reactions: the quick emoji the message still admits.
    private func liftReactions(_ id: String) -> LiftReactions? {
        guard session.home.serves("reactions"), let message = feedState.messages.first(where: { $0.id == id }),
              message.status == .active, !message.isService, !message.isCall else { return nil }
        let held = message.heldReactions ?? MessageReactions()
        let emoji = MessageReactions.quick.filter(held.admits)
        guard !emoji.isEmpty else { return nil }
        return LiftReactions(emoji: emoji, mine: Set(held.mine)) { [weak self] emoji in self?.react(message.id, emoji: emoji) }
    }

    /// The reader's reaction `emoji` on `messageId` added, or taken back
    /// when it is theirs: at once, then as the server answers.
    private func react(_ messageId: String, emoji: String) {
        guard session.home.serves("reactions") else { return }
        Haptics.play(.pick)
        Task { [weak self, feed] in
            do { try await feed.react(messageId, emoji: emoji) }
            catch {
                guard let self else { return }
                Alerts.show(Strings.Chat.reactionFailed, ChatViewController.describeReaction(error), on: self)
            }
        }
    }

    private func ownActions(_ message: MessagingWire.Message) -> [MenuItem] {
        let me = session.home.userId
        let admin = joined?.membership.role == .admin && joined?.channel.kind == .channel
        let owner = session.permissions?.owner == true && joined?.channel.kind == .channel
        // A service message is never unread, edited or answered: only
        // the channel's admins and the server's owners may delete it.
        if message.isService {
            guard admin || owner else { return [] }
            return [MenuItem(title: Strings.Messaging.delete, icon: "trash", destructive: true) { [weak self] in self?.delete(message) }]
        }
        var actions = [MenuItem(title: Strings.Messaging.markUnreadFromHere, icon: "mail-outline") { [weak self] in self?.markUnread(from: message) }]
        // A forwarded message holds someone else's words, and a sticker none: nobody edits either.
        if message.isOwn(me), !message.isCall, message.forwardedFrom == nil, !message.attachments.contains(where: \.isSticker) {
            actions.append(MenuItem(title: Strings.Messaging.edit, icon: "pencil") { [weak self] in self?.edit(message) })
        }
        if message.isOwn(me) || admin || owner {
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
            do { try await feed.edit(message.id, text: trimmed, mentions: MessagingRules.mentions(in: trimmed, picked: kept.filter { isMember($0.key) })) }
            catch { Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self) }
        }
    }

    private func delete(_ message: MessagingWire.Message) {
        Task { @MainActor [weak self] in
            // A call message takes its call, and the call's recording, with it.
            let (title, body) = message.isCall ? (Strings.HappyCalls.deleteCall, Strings.HappyCalls.deleteCallBody) : (Strings.Messaging.deleteMessage, Strings.Messaging.deleteMessageBody)
            guard let self, await Alerts.confirm(title, body, confirmTitle: Strings.Messaging.delete, destructive: true, on: self) else { return }
            do {
                try await feed.delete(message.id)
                if let callId = message.call?.callId { calls.messageDeleted(callId: callId) }
            }
            catch { Alerts.show(Strings.Messaging.failed, Store.describe(error), on: self) }
        }
    }

    /// An attachment opened as the agent chat opens its media: a document
    /// in Quick Look, a recording in the system's player once it can play
    /// (its tile's ring spinning till then), and a picture in the viewer
    /// that swipes through the channel's pictures, zooms, shares and saves.
    private func open(_ key: String) {
        guard presentedViewController == nil else { return }
        if channelMedia.isDocument(key), let file = channelMedia.file(key) {
            let preview = FilePreview(loader: channelMedia, media: ChannelChat.media(file))
            self.preview = preview
            Task { [weak self] in
                guard let controller = await preview.controller() else {
                    if let self { Alerts.show(Strings.Messaging.attach, Strings.Messaging.attachmentOpenFailed, on: self) }
                    return
                }
                self?.present(controller, animated: true)
            }
            return
        }
        if channelMedia.isVideo(key) {
            let media = channelMedia
            VideoOpening.shared.open(boardKey: media.download(key)?.boardKey, from: self, failed: { [weak self] in
                if let self { Alerts.show(Strings.Messaging.attach, Strings.Messaging.attachmentOpenFailed, on: self) }
            }) { media.player(key) }
            return
        }
        var pictures = Picture.all(in: shownItems)
        if !pictures.contains(where: { $0.key == key }) { pictures = [Picture(key: key, thumbhash: nil, label: Strings.picture)] }
        let index = pictures.firstIndex { $0.key == key } ?? 0
        let viewer = PictureViewController(source: channelMedia, pictures: pictures, index: index)
        viewer.messageActions = { [weak self] picture in
            guard let self, let id = picture.itemId else { return [] }
            return [forwardItem(id), shareItem(id)].compactMap { $0 }
        }
        present(viewer, animated: true)
    }

    /// A person's profile, as the directory and home open one, where the
    /// server has profiles.
    private func openProfile(_ userId: String) {
        guard UserProfileViewController.offered(session) else { return }
        let user = people[userId] ?? TeamUser(id: userId, name: "")
        navigationController?.pushViewController(UserProfileViewController(session: session, user: user), animated: true)
    }

    /// The channel's page: its members, topic and settings.
    private func openSettings() {
        let settings = ChannelSettingsViewController(session: session, channelId: channelId, receipts: receipts)
        settings.openMyHappy = { [weak self] in self?.openMyHappy() }
        navigationController?.pushViewController(settings, animated: true)
    }
}

extension ChannelViewController: ChatMediaProviding, ChatFaceProviding {
    var chatMedia: ChatMediaSource? { channelMedia }
    var faceImages: Images? { session.images }
}

/// The transcript asks the screen what a row shows and what a tap or a
/// hold on one means, as an agent's conversation is asked.
extension ChannelViewController: MessageFocusing {
    func focus(_ message: HappyLink.Message) -> Bool {
        guard case .channel(let id) = message.conversation, id == channelId else { return false }
        unavailable.hide()
        focusMessageId = message.messageId
        focusIfReady()
        return true
    }
}

extension ChannelViewController: NoAccessSaying {
    func sayNoAccess() { sayUnavailable(unavailable, Strings.Chat.conversationNoAccess) }
}

extension ChannelViewController: AgentChatTranscriptHost {
    func show(_ plan: ChatRowPlan, in view: ChatPlanView) {
        view.apply(plan)
        placedChunks(of: plan, in: view)
    }

    /// A message reads as its words, then each picture, recording or file.
    func placedChunks(of plan: ChatRowPlan, in view: ChatPlanView) {
        view.accessibilityLabel = plan.accessibilityLabel
        let selects = plan.selection.flatMap { $0.hasWords ? $0 : nil }.map { selection in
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
        case .openMedia(let key), .openFile(let key):
            open(key)
        case .toggleDownload(let key):
            // Here already: the ring is gone, so the tap opens it.
            if channelMedia.isDownloaded(key) { open(key) } else { channelMedia.toggleDownload(key) }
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
        case .openPerson(let userId):
            openProfile(userId)
        case .openCall(let callId):
            calls.open(callId)
        case .react(let messageId, let emoji):
            react(messageId, emoji: emoji)
        case .openArtifact(let artifact):
            openArtifact(artifact, session: session)
        case .openSpace(let id, let title):
            guard presentedViewController == nil else { return }
            present(SpaceViewController(session: session, id: id, preview: false, title: title.isEmpty ? nil : title), animated: true)
        case .openReply(let messageId):
            _ = focus(HappyLink.Message(conversation: .channel(channelId), messageId: messageId))
        case .openForwarded(let message):
            openMessage(message, rows: rows, session: session)
        default:
            break
        }
    }

    /// A link in a message: a Happy link (a tag's, `happy://`, a share or
    /// web link of this server) opens what it names in the app, as in an
    /// agent conversation; any other address on the web in Safari.
    func transcriptOpened(_ url: String) {
        if openHappyLink(url, references: references, rows: rows, session: session) { return }
        guard let url = URL(string: url), url.scheme == "https" || url.scheme == "http" else { return }
        UIApplication.shared.open(url)
    }

    /// A message lifts, the agent chat's way, with Copy and Select and the
    /// channel's own actions; held on a picture, recording or file, with
    /// what that offers as a file under them.
    func transcriptHeld(_ action: ChatRowAction, in view: UIView, frame: CGRect, at point: CGPoint) {
        guard let plan = (view as? ChatPlanView)?.plan else { return }
        let actions = actions(plan.id)
        var selection = plan.selection
        var fileActions: [MenuItem] = []
        if case .openMedia(let key) = action, let offered = channelMedia.exportOffered(key) {
            let media = channelMedia
            fileActions = MediaExport.menuItems(offered, host: self, source: view, rect: frame) { await media.shareable(key) }
            selection = plan.lifting(held: frame)
        }
        if let selection, let window = view.window {
            let transcript = transcript
            let reactions = liftReactions(plan.id)
            // A sticker with nothing to offer isn't lifted.
            if !selection.hasWords, actions.isEmpty, fileActions.isEmpty, reactions == nil { return }
            let source = MessageLiftSource(
                plan: plan, selection: selection,
                canvas: { [weak transcript] in transcript?.canvas(forPlan: plan.id) },
                setLifted: { [weak transcript] lifted in transcript?.liftedId = lifted ? plan.id : nil },
                host: self, actions: actions, fileActions: fileActions, reactions: reactions
            )
            if MessageLiftOverlay.present(source, in: window) != nil { return }
        }
        guard !(actions + fileActions).isEmpty else { return }
        let sheet = UIAlertController(title: nil, message: nil, preferredStyle: .actionSheet)
        for item in actions + fileActions {
            sheet.addAction(UIAlertAction(title: item.title, style: item.destructive ? .destructive : .default) { _ in item.run() })
        }
        sheet.addAction(UIAlertAction(title: Strings.cancel, style: .cancel))
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = frame
        present(sheet, animated: true)
    }
}
#endif
