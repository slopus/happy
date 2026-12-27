#if canImport(UIKit)
import AVKit
import HappyAnalytics
import HappyCore
import HappyLayout
import HappyWire
import QuickLook
import SafariServices
import UIKit
import UniformTypeIdentifiers

/// One V2 conversation, simplified from desktop's: the work's
/// intro at the top (the clay icon it was given, over
/// "Say what it is — it’ll find its place."), what the person wrote and
/// what the agent said with the pictures and recordings it presented, and
/// a composer that sends photos too. Tool calls are never shown.
///
/// New work opens here before the daemon has made it: what it will be (Task
/// or Bot, and a name) in the middle (`NewWorkPanel`) and the composer with
/// the keyboard, up as the screen comes in; a first message makes it and
/// waits for it to exist.
///
/// Previewing, it is what a hold on the row shows over the sidebar, as
/// Telegram previews a chat: the newest messages under the name in a
/// capsule, nothing to type in or tap, and nothing marked read.
final class ChatViewController: UIViewController, ComposeHosting, KeyboardPushed {
    typealias Intro = IntroView.Mark

    private let session: Session
    private let conversation: Conversation
    /// A conversation read ahead (`WarmChats`), held while this
    /// screen shows it; nil for new work, which has its own.
    private let warm: (chat: WarmChats.Chat, token: UUID)?
    /// When its row was tapped, to time how soon it showed.
    private let tappedAt: CFTimeInterval?
    /// What the push's first frame had: the transcript, or nothing yet.
    private var firstFrame: Bool?
    private let spaceId: String?
    /// Opened with no name, as a link or a tapped notification opens it
    /// (they name only the agent): home's row names it, wherever it is.
    private let unnamed: Bool
    private let opensFocused: Bool
    /// New work brings the keyboard up as it opens (`NewWork` says when).
    var focusesOnOpen = true
    /// Opened on the "+" sheet: the first thing added brings the keyboard up, once.
    var focusesAfterPick = false
    /// What this phone kept of new work's draft (`NewWork`): in the composer
    /// before the first layout. The conversation's own, the same or newer,
    /// takes over once it is read.
    var openingDraft: Draft?
    /// The keyboard new work opens with, not yet asked for.
    private var focusPending = false
    /// The ask a screen opened this conversation with (Settings' rename
    /// and avatar), put in the composer unsent once the draft it already
    /// had has arrived.
    private let prefill: ChatPrefill?
    /// The ask has been put in: it goes in once, however many drafts
    /// arrive afterwards.
    private(set) var prefilled = false
    /// Told once the ask is in the composer.
    var onPrefilled: (() -> Void)?
    /// Its prefill is kept as the draft at once, as if typed: an agent's
    /// (`ClientToolScreens`), which the person never asked for here and
    /// would lose by leaving.
    var keepsPrefill = false
    /// A new task on its way to the screen from this one's compose.
    private var composing = false
    private let previewing: Bool
    private let previewPill = GlassCapsuleView()
    /// The card's ground over the messages above the list, fading out under the capsule.
    private let previewFade = PreviewFadeView()
    private let previewTitle = UILabel()
    private var intro: Intro?
    private let planner: ChatPlanner
    private let media: MediaLoader
    private let pictures: ComposerImagePicker
    private var acceptingSend = false

    /// The transcript, on UltraList: the rows the library keeps near the
    /// screen, each drawn from its plan. A preview reads it too, from the
    /// start of the newest message.
    private let ultra = AgentChatUltraList()
    private lazy var transcriptHeaderScrim = HeaderScrimView()
    private let introView = IntroView()
    /// New work's Task or Bot and name, until its first message shows.
    private let newWorkPanel: NewWorkPanel?
    /// The panel has gone, or is going, for good.
    private var newWorkPanelGone = false
    /// The server's home cards, in the panel's place while there are any
    /// (`HomeCardsView`); new work's only.
    private let homeCardsView: HomeCardsView?
    private var homeCardsWatch: (@MainActor () -> Void)?
    /// The card being started and the task ID it goes under, kept so a
    /// second try of the same card answers the same task.
    private var cardStart: (cardId: String, taskId: String, mutationId: String)?
    /// The proposal cards each row on screen hosts.
    private var rowCards: [String: Set<String>] = [:]
    private(set) var plans: [ChatRowPlan] = []
    private var plansById: [String: ChatRowPlan] = [:]
    /// The composer's scrim, in its frame and always there: one that came
    /// and went with the content under it flashed as a short transcript
    /// bounced off its top.
    private let composerScrim = HeaderScrimView(edge: .bottom)
    /// Desktop's way back to the newest message.
    private let jump = ChatJumpButton()
    private var jumpShown = false
    let card = AgentInputCardView(configuration: AgentInputCardConfiguration(placeholder: Strings.Composer.inputPlaceholder), metrics: .glass)
    /// The question the agent waits on, on the card, while one tap answers it.
    private let questionDock = QuestionDockView()
    /// The GenUI Forms waiting in this conversation, above the composer.
    private let formTray = FormTrayView()
    /// The agent's slash commands over the card, while the draft is one.
    private lazy var slash = SlashPalette(images: session.images)
    /// The teammates an `@` at the caret offers, over the card.
    private lazy var mentions = MentionPalette(images: session.images)
    private lazy var mentionPlaces = MentionPlacesFeed(session: session)
    /// The smiley's panel and the stickers offered over the card, where the
    /// server has stickers.
    lazy var stickers: StickerComposer = {
        let stickers = StickerComposer(session: session, card: card, host: self)
        stickers.onSend = { [weak self] sticker in self?.send(sticker) }
        stickers.onChange = { [weak self] in self?.view.setNeedsLayout() }
        stickers.isAssistant = { [weak self] in
            guard let self else { return false }
            return media.agentId == ChiefOfStaffAsk.agentId(session: session, snapshot: session.snapshot)
        }
        return stickers
    }()
    /// The links of the mentions the composer shows, by their "@Name".
    private var mentionLinks: [String: String] = [:]
    /// New work's `/` before its agent is made: the connection's enabled,
    /// ready global skills, read as the screen opens and again on each
    /// `skills.updated`.
    private var globalSkills: [AgentWire.SlashCommand] = []
    private var skillsFollow: Task<Void, Never>?
    private let keyboardTracker = UIView()
    /// The keyboard's top as its notifications last said (down: past any
    /// screen), which the composer rides on the keyboard's own curve. The
    /// guide (`keyboardTracker`) moves a layout pass ahead of them, so it
    /// is followed only while a finger may be dragging the keyboard down:
    /// from a drag's start until they say where it went.
    private var keyboardTop = CGFloat.greatestFiniteMagnitude
    private var fingerOnKeyboard = false
    /// The reader scrolled the preview: it opens where they left it.
    private var previewDragged = false
    /// What waits for the first rows to show (`holdWhenShown`), and the
    /// frames it is looked for on.
    private var shownWaiters: [() -> Void] = []
    private var shownWatch: CADisplayLink?
    private var shownSince: CFTimeInterval?
    /// The keyboard as the transcript's list has it while the screen is
    /// shown (`ChatUltraKeyboard`, as the sessions' chat has): a finger
    /// dragging the transcript down carries it, and every show and hide
    /// moves the list's inset on the keyboard's spring, which the card and
    /// what rides it follow. None in a preview.
    private(set) var ultraKeyboard: ChatUltraKeyboard?

    private var chat = ChatSnapshot()
    /// The tool calls opened from here (`AgentToolViewController`).
    private let toolScreens = NSHashTable<AgentToolViewController>.weakObjects()
    private var following: Task<Void, Never>?
    private var planning: Task<Void, Never>?
    private var planned: (items: [ChatItem], key: ChatPlanner.Key, copied: String?, opened: Set<String>, proposals: [String: ProposalShown], widgets: [String: WidgetShown], queued: Set<String>)?
    /// The steering waiting under the working line, as of the plans on
    /// screen: read with them, never with a snapshot they don't show yet.
    private var plansQueued = Set<String>()
    /// Other agents' messages, and the person's long ones, opened to read,
    /// for this screen's life.
    private var opened = Set<String>()
    /// Finished turns opened on their work ("View traces"), by run, for
    /// this screen's life: every other finished turn is folded.
    private var expandedTurns = Set<String>()
    /// Settings › Appearance › Group tool calls, as this screen last read it.
    private lazy var groupsToolCalls = session.localSettings.groupsToolCalls
    /// Settings › Appearance › Always use bubbles, as this screen last read it.
    private lazy var bubbles = session.localSettings.alwaysBubbles
    /// The picture the rows were last planned with (`Session.agentFace`).
    private var agentFace: Row.Mark?
    /// The channels' wallpaper under the transcript, with Always use bubbles.
    private let wallpaper = ChannelWallpaperView()
    /// The tool sections this screen saw end and the questions it saw
    /// waiting (`ToolSections`): what a row shows, never how tall it is.
    private var sections = ToolSections.Memory()
    /// A turn was opened or folded: the next apply moves rows in place,
    /// the rows the reader sees staying where they are.
    private var foldMoved = false
    /// Each waiting question's ticked options, by question and prompt.
    private var picks: [String: [String: [String]]] = [:]
    /// The sidebar proposals the transcript shows, and their cards by row.
    private let proposals: SidebarProposals
    private var proposalViews: [String: SidebarProposalView] = [:]
    /// The proposals as the rows on screen were planned with them.
    private var shownProposals: [String: ProposalShown] = [:]
    private var sidebarRows: [Row] = []
    /// What the references messages make read as and open.
    private var references = References()
    /// The messages' words looked through for references not read yet, by
    /// item, and what references read as then.
    private var scanned = Scanned(references: References())
    /// Each row's making looked into for the proposals it shows.
    private var proposalsLooked: [String: UInt64] = [:]

    private struct Scanned {
        var references: References
        /// Each row's making last looked into, and its words then.
        var revisions: [String: UInt64] = [:]
        var texts: [String: String] = [:]
        /// The artifacts rows show, read until their cards' pictures, and
        /// whether they are apps, are known.
        var pages: Set<String> = []
        /// The web link each person's message shows a card for, by row.
        var links: [String: String] = [:]
    }
    /// When each web link was last asked about from here: asked again only
    /// once a failed read may be retried (`LinkPreviewCache.retryAfter`).
    private var linksAsked: [String: Date] = [:]
    /// The references with this conversation's own subagents, which the
    /// sidebar's lists never hold.
    private var subagentReferences: References {
        var known = references
        known.subagents = chat.subagentTitles
        known.instanceId = session.instanceId
        known.server = HappyCloud.serverName(session.server)
        known.contextAgentId = session.client.workspaceless ? media.agentId : nil
        known.closedFiles = closedFiles
        // Only the work of what the messages link shows: another agent
        // starting or stopping plans nothing again.
        known.busy = references.busy.union(homeBusy).intersection(linkedAgents)
        return known
    }
    /// The agents home's rows show at work.
    private var homeBusy: Set<String> = []
    /// The agents the messages name, by tag or link.
    private var linkedAgents: Set<String> = []
    /// File links found not to open here, read as their words.
    private var closedFiles: Set<String> = []
    /// Only one launch may reach Safari while this chat is visible.
    private var openingPreview: Task<Void, Never>?
    /// File links being read, so a second tap waits for the first.
    private var openingFiles: Set<String> = []
    private var watch: Watch?
    private var modelsWatch: Watch?
    /// Holds the accounts' readings followed while this screen shows.
    private var usageWatch: Watch?
    private var headerWatch: Watch?
    private var accessWatch: Watch?
    private var homeGateWatch: Watch?
    /// In the composer's place where the person's role can't write here
    /// (`RoleGate`): a cloud viewer; or where its task takes nothing
    /// (`TaskAccess`): archived for good, or being archived.
    private let readOnlyNote = UILabel()
    /// Whether the composer shows: nil until the gate is first read.
    private var mayWrite: Bool?
    /// What this conversation's task is to the person, as home last said;
    /// nil for no task's.
    private var taskAccess: TaskAccess?
    /// Remember the opening even when already a member. Leaving this
    /// conversation or a refusal must not trigger another join.
    private var openedTask: TaskAccess?
    private var readingTask: Task<Void, Never>?
    /// The join or restore on its way: a send waits for it.
    private var bringing: Task<Bool, Never>?
    private var headerState: Strings.HeaderStatus.State = .connecting
    private var copied: (id: String, until: Task<Void, Never>)?
    /// The newest row is in view: what arrives keeps it there.
    private var followsNewest = true {
        didSet {
            if followsNewest != oldValue {
                tellReadsNewest(moving: ultra.list.isTracking || ultra.list.isDecelerating)
            }
        }
    }
    /// What the conversation was last told by `tellReadsNewest`.
    private var toldReadsNewest: Bool?
    /// The steering last drawn under the working line.
    private var queuedShown = Set<String>()
    /// The composer's text full screen, while it is up.
    private weak var editor: ComposerEditorViewController?
    /// The draft arrivals set here so far (`LegacyChatSnapshot.draftArrivals`);
    /// none yet, so the first snapshot's draft shows, however a conversation
    /// read ahead came by it.
    private var draftArrivals = -1
    /// Set while a draft from elsewhere goes into the composer: not typing.
    private var showingDraft = false
    /// The last keystroke's stamp, never going back.
    private var lastDraftEdit: Double = 0
    /// The channel message the next send forwards, under its bar over the
    /// composer; kept on this phone beside the draft.
    private var forward: MessageForward?
    private var reply: AgentReply?
    private var hasQuote: Bool { forward != nil || reply != nil }
    private let quoteBar = ComposerReplyBar()
    private var forwardRefusals = 0
    private var channelNames: [String: String] = [:]
    private var channelsLooked: Set<String> = []
    /// Opened to send something on: the keyboard comes up with it.
    var startsWriting = false
    /// Opened in place of a conversation the person was typing in.
    var startsTyping = false
    #if DEBUG
    private var probe: ScrollProbe?
    private var composeTrace: ComposeTrace?
    #endif
    /// The computer was reachable when last heard: pictures that failed
    /// while it wasn't are asked for again when it is back.
    private var live = true
    private var preview: FilePreview?
    /// The title in the navigation bar: the name, and the agent's status,
    /// on a glass capsule between the bar's own glass buttons.
    private let header = ChatHeaderView()

    /// Desktop's side panel as pages beside the chat (`ChatPage`), swiped
    /// between, the tab bar under the composer; none for a preview or new
    /// work, and only with Settings › Agents › Chat pages on.
    private lazy var pagesOn = !previewing && newTask == nil && !isReduced && session.localSettings.chatPages
    private let pager = ChatPagerView()
    private let tabs = ChatPagesTabBar()
    private let awayStrip = ChatAwayStrip()
    private var awayShown = false
    private let activityPage = ChatActivityViewController()
    private var changesPage: WorkspaceChangesViewController?
    private var browserPage: UIViewController = ChatBrowserPlaceholderViewController()
    private var page = ChatPage.chat
    /// The items the chat had when it was swiped away: replies since are unread.
    private var seenAway: Set<String>?
    /// The back swipe its pages wait for: its stack's, which may change.
    private weak var popAwaited: UIGestureRecognizer?
    private var titleView: ChatTitleView { header.titleView }
    /// Who else has this conversation open, floating under the title so
    /// the title keeps the bar's middle; a new task gets it once the
    /// computer has made it.
    private var viewers: ViewersFloat?
    /// An automaton's conversation: Share in the header, and the automaton
    /// named to the viewers stream while on screen.
    private var automatonShare: AutomatonShare?
    /// Whether this is an automation's conversation, which shows its
    /// replies alone, whatever opened it; nil for new work, which is a task.
    private let kind: ConversationKindFollower?
    /// Its canvas and the header's switch, once it is one (not in a preview).
    private var automaton: AutomatonScreen?
    /// An automation's chat, or one that may yet be: none of an agent's own
    /// controls (its model, its details, its commands, Stop).
    private var isReduced: Bool { kind.map { $0.kind != .agent } ?? false }
    /// The conversation's pinned messages, under the bar where the
    /// server keeps them.
    private var pinned: PinnedMessages?
    /// How far each of the reader's own messages has been read, where
    /// the server keeps read receipts.
    private var receipts: ReceiptsFollower?
    /// The reader's own messages the server holds, by row, as last shown:
    /// what receipts are asked about when their rows are on screen.
    private var ownMessages: [String: String] = [:]
    /// Those of them still waiting for the agent, as last shown.
    private var ownWaiting: Set<String> = []
    private var typing: TypingFollower?
    /// What it is beside, for a conversation opened from a thing of the
    /// server's: it names it, and says what to ask while it is empty.
    var about: ChatAbout? {
        didSet {
            guard about != oldValue, isViewLoaded else { return }
            // One that turned out to be beside something shares as that does.
            if (oldValue == nil) != (about == nil) { showHeader(animated: false) }
            applyTitle()
            showAbout()
        }
    }
    /// Told as it is laid out and as it appears, for what it is beside to
    /// place it anew (`ServerDocumentPage`).
    var placed: () -> Void = {}
    private var aboutView: ChatAboutView?
    private var appeared = false
    /// Over a conversation opened as a plain one whose task has content,
    /// until that takes its place.
    private var cover: UIView?
    /// Shown as a plain conversation: one that becomes a document's then
    /// opens in its sidebar, with what was being written.
    private var shownPlain = false
    private var switchWaits = false

    init(session: Session, agentId: String, title: String, spaceId: String?, intro: Intro?, newTask: NewTask? = nil, prefill: ChatPrefill? = nil, saying: String? = nil, previewing: Bool = false,
         focusing messageId: String? = nil, about: ChatAbout? = nil) {
        self.session = session
        self.about = about
        focusMessageId = previewing ? nil : messageId
        self.saying = previewing ? nil : saying
        self.spaceId = spaceId
        unnamed = title.isEmpty
        self.intro = intro
        self.previewing = previewing
        self.prefill = previewing ? nil : prefill
        self.newTask = newTask
        // No bot is made here for now, on any server (Kirill): new work is a task.
        newWorkPanel = newTask == nil || previewing ? nil : NewWorkPanel(mode: .work, offersBot: false)
        homeCardsView = newWorkPanel == nil ? nil : HomeCardsView()
        opensFocused = newTask != nil
        // An ask typed in for the person brings the keyboard up too, so
        // they only have to finish the sentence.
        focusPending = newTask != nil || (prefill != nil && !previewing)
        kind = newTask == nil ? ConversationKindFollower(session: session, agentId: agentId) : nil
        if newTask == nil {
            let held = session.warm.hold(agentId)
            warm = held
            conversation = held.chat.conversation
            // A preview lays out at its card's width: its own planner, so
            // the full width's rows stay cached.
            planner = previewing ? ChatPlanner(syntax: session.syntax) : held.chat.planner
        } else {
            warm = nil
            conversation = Conversation(client: session.client, store: session.store, agentId: agentId, newTask: newTask, mode: session.newWorkMode, persistence: session.engine)
            planner = ChatPlanner(syntax: session.syntax)
        }
        tappedAt = previewing ? nil : session.warm.takeTap(agentId)
        proposals = SidebarProposals(client: session.client, store: session.store)
        media = MediaLoader(client: session.client, agentId: agentId, library: session.media)
        let files = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("Agents", isDirectory: true)
        pictures = ComposerImagePicker(staging: ComposerAttachmentStaging(filesDirectory: files), maxFileBytes: AttachmentRules.maxFileBytes,
                                       maxPhotoBytes: AttachmentRules.maxImageBytes)
        super.init(nibName: nil, bundle: nil)
        self.title = title
        if newTask == nil, about == nil, !title.isEmpty { card.configuration.placeholder = Strings.Composer.reply(to: title) }
        titleView.text = title
        header.resize()
        navigationItem.titleView = header
        navigationItem.largeTitleDisplayMode = .never
        if newTask == nil, !previewing {
            followViewers(agentId)
        }
        // A new task's media is under the ID the computer gives it, once
        // its first message has made it; from then on its row on home
        // names this screen, as the task names itself.
        if let newTask {
            creating = true
            made = Task { [weak self, engine = session.engine] in
                guard let id = try? await newTask.made() else { return }
                self?.media.agentId = id
                // Made, it is visited as any conversation opened (`SidebarVisits`).
                self?.sidebarVisited(.conversation(agentId: id), session: self?.session)
                self?.creating = false
                if let self {
                    followViewers(id)
                    followPins()
                    followReceipts()
                    followTyping()
                    showHeader(animated: true)
                }
                self?.skillsFollow?.cancel()
                for await home in await engine.snapshots() {
                    guard let self, !Task.isCancelled else { return }
                    guard let row = home.allRows.first(where: { $0.agentId == id && $0.depth == 0 }) else { continue }
                    rowName = (row.label, true, false)
                    applyTitle()
                }
            }
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        // However it was opened, its bot or task is in the sidebar (`SidebarVisits`).
        sidebarVisited(previewing || newTask != nil ? nil : .conversation(agentId: shownAgentId), session: session)
        NotificationCenter.default.addObserver(self, selector: #selector(cancelOpeningPreview), name: UIApplication.willResignActiveNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(reportFailures), name: UIApplication.didBecomeActiveNotification, object: nil)
        view.insertSubview(wallpaper, at: 0)
        showGround()
        introView.accessibilityIdentifier = "intro"
        ultra.host = self
        pager.leave.require(toFail: ultra.replySwipe)
        ultra.replySwipe.targetAt = { [weak self] id in
            guard let self, presentedViewController == nil, let item = chat.items.first(where: { $0.id == id }),
                  let action = replyItem(forPlan: id) else { return nil }
            switch item.role {
            case .agent, .user, .collaborator, .own: break
            default: return nil
            }
            let mine = item.role == .user && (item.author == nil || item.author == session.home.userId)
            return .init(own: mine, reply: { action.run() })
        }
        ultra.onReachedOldest = { [weak self] in self?.loadOlder() }
        ultra.onRowShown = { [weak self] id in
            self?.reportFailure(id)
            self?.wantReceipts()
        }
        card.subtlePrimary = session.localSettings.subtleSendButton
        card.usesGlass = true
        // The card's glass reads what is under it: no ground fading in
        // behind it.
        composerScrim.alpha = 0
        if pagesOn { setUpPages() } else { view.addSubview(ultra) }
        if !previewing {
            // The header's own edge: the ground at the top, easing out
            // through the bar's foot (`HeaderScrim`).
            transcriptHeaderScrim.presence = 0
            view.addSubview(transcriptHeaderScrim)
            if let viewers { view.addSubview(viewers.slot) }
        }
        followPins()
        followReceipts()
        followTyping()
        // Back, the title, and Compose alone, a glass circle as Back is:
        // the permission mode is on the detail the title opens. New work
        // has Back alone until its first send.
        showHeader(animated: false)
        card.configuration.showsAdd = true
        card.configuration.showsExpand = true
        card.configuration.addAccessibilityLabel = Strings.addPicture
        card.delegate = self
        if !previewing {
            // Telegram's microphone in send's place while the composer is
            // empty: what is said goes as the next message, or, stopped
            // while locked, waits typed in. Its bar stretches out of it
            // across the action row; the text above stays in sight.
            // Over a draft it lies unseen over Send: held, it goes on with
            // the draft at the caret. While the agent works it records
            // nothing, but still takes the press over Stop and Send, so a
            // hold there does nothing and only a tap stops or sends.
            record.bar = { [weak self] in
                guard let self, card.window != nil else { return nil }
                let button = record.convert(record.bounds, to: nil)
                let leading = card.convert(card.actionRowFrame, to: nil).minX
                return RecordBar(frame: RecordOverlayLayout.capsule(button: button, leading: leading), cornerRadius: button.height / 2, ground: .grown)
            }
            record.onResult = { [weak self] result in self?.dictated(result) }
            // The words come into the composer as they are said, at the
            // caret; thrown away, it is as it was.
            record.onRecording = { [weak self] recording in
                guard let self else { return }
                // Begun twice, the first one's place holds: the text has its
                // words in it by now.
                if recording, dictationPlace == nil {
                    picturesChangedWhileTranscribing = false
                    forwardWhenPressed = forward
                    replyWhenPressed = reply
                    privateWhenPressed = newWorkPanelGone ? taskRow?.isPrivate == true : newWorkPanel?.isPrivate ?? (taskRow?.isPrivate == true)
                    if card.hasMarkedText { card.textView.unmarkText() }
                    dictationPlace = DictationInsertion(text: card.text, selection: card.selectedRange)
                    dictationViaService = record.recordsForService
                }
                card.isDictating = recording
            }
            record.onTranscript = { [weak self] finalized, volatile in
                // A space between them, as `DictationTranscript.text` joins them.
                let words = finalized.isEmpty || volatile.isEmpty ? finalized + volatile : finalized + " " + volatile
                self?.showDictation(words, volatileLength: (volatile as NSString).length)
            }
            record.onDiscard = { [weak self] in self?.discardDictation() }
            // Not while the agent works or may, nor into a message on its
            // way out: its text goes once taken.
            record.canRecord = { [weak self] in
                guard let self else { return false }
                return !acceptingSend && agentIsIdle
            }
            // As `DictationInsertion.continuesDraft`: a lone line break counts.
            record.continuesDraft = { [weak self] in self.map { !$0.card.isEmpty } ?? false }
            record.multilingual = { [weak self] in self?.session.localSettings.multilingualDictation ?? true }
            // Settings › Agents › Dictation: a service, when chosen there.
            record.service = { DictationSettings.shared.active }
            record.serviceSends = { DictationSettings.shared.sendsRightAway }
            record.onTranscribing = { [weak self] transcribing in self?.showTranscribing(transcribing) }
            record.isShown = { [weak self] in self?.isFrontmost ?? false }
            // A cancel's bin stands in for add, as Telegram's for attach.
            record.binSpot = { [weak self] in RecordBinSpot(icon: self?.card.addControl) }
            card.recordButton = record
        }
        card.textView.accessibilityIdentifier = "composer"
        card.accessibilityIdentifier = "input"
        // A long press's Paste attaches a copied picture.
        card.textView.onPasteAttachment = { [weak self] in self?.pictures.paste() }
        pictures.host = { [weak self] in self }
        pictures.onChange = { [weak self] in
            guard let self else { return }
            card.configuration.attachments = pictures.images.map { AgentInputAttachmentPreview($0) }
            updatePrimary()
        }
        if newWorkPanel != nil { followGlobalSkills() }
        if let newWorkPanel, let newTask {
            newWorkPanel.choice = newTask.choice
            // A bot chosen where none is offered is a task.
            if !newWorkPanel.offersBot, newTask.choice.kind == .bot { newTask.choice = NewTask.Choice(kind: .task) }
            newWorkPanel.onChange = { [newTask] choice in
                let told = newTask.choice
                newTask.choice = choice
                // A draft is made as it opens: a timer chosen later goes to it.
                if choice.selfDestructAfterMs != told.selfDestructAfterMs { Task { try? await newTask.settlePrivacy() } }
            }
            newWorkPanel.onReturn = { [weak self] in self?.card.focus() }
            view.addSubview(newWorkPanel)
            offerPrivate()
        }
        if let homeCardsView {
            homeCardsView.images = session.images
            homeCardsView.onStart = { [weak self] card in self?.start(card) }
            // Open, the list wants the room the keyboard takes.
            homeCardsView.onExpand = { [weak self] expanded in if expanded { self?.view.endEditing(true) } }
            view.addSubview(homeCardsView)
            homeCardsWatch = session.homeCards.watch { [weak self] cards in self?.showHomeCards(cards) }
        }
        if let openingDraft, !openingDraft.text.isEmpty {
            // The conversation's first snapshots, from before its draft is
            // read, don't empty it.
            lastDraftEdit = openingDraft.updatedAt
            showDraft(openingDraft.text)
        }
        followDeletion()
        view.addSubview(composerScrim)
        jump.isHidden = true
        jump.alpha = 0
        jump.addTarget(self, action: #selector(jumpToLatest), for: .touchUpInside)
        view.addSubview(jump)
        if pagesOn { view.addSubview(awayStrip) }
        // Anchored at its foot: a change of shape springs its height from
        // there and never moves its position, which the keyboard's ride
        // alone carries (`ChatComposerMotion`), so the two never add up.
        card.layer.anchorPoint = CGPoint(x: 0.5, y: 1)
        view.addSubview(card)
        quoteBar.alpha = 0
        quoteBar.isHidden = previewing
        quoteBar.accessibilityElementsHidden = true
        quoteBar.onClose = { [weak self] in self?.attach(nil) }
        view.addSubview(quoteBar)
        restoreQuote()
        if pagesOn { view.addSubview(tabs) }
        questionDock.isHidden = true
        questionDock.onPick = { [weak self] option in self?.answerDocked(option) }
        view.addSubview(questionDock)
        formTray.isHidden = true
        formTray.onResize = { [weak self] in self?.trayChanged() }
        formTray.onAnswer = { [weak self] form, action, values, secret in
            await self?.answerForm(form, action: action, values: values, secret: secret) ?? .failed
        }
        view.addSubview(formTray)
        session.forms.watch(self) { [weak self] in self?.formsChanged() }
        session.forms.load(agentId: media.agentId)
        slash.onPick = { [weak self] command in self?.picked(command) }
        slash.onChange = { [weak self] in self?.placeSlash() }
        view.addSubview(slash.list)
        mentions.onPick = { [weak self] person in self?.mentioned(person) }
        mentions.onChange = { [weak self] in self?.placeMentions() }
        mentions.feed = mentionPlaces
        mentions.onStart = { [weak self] in self?.readTeammates() }
        view.addSubview(mentions.list)
        view.addSubview(stickers.offer)
        if !previewing { stickers.start() }
        readTeammates()
        // A member's name and face, once known, are drawn on their messages.
        session.viewerPeople.watch(self) { [weak self] in self?.nameQuote(); self?.replan() }
        showsDetail()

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
        // Bent or straightened, the system moves the keyboard to or from
        // the lower half unannounced: the card follows the layout guide.
        fold.changed = { [weak self] in
            guard let self else { return }
            ultraKeyboard?.bent = fold.bent
            guard isViewLoaded, view.window != nil else { return }
            view.setNeedsLayout()
        }
        fold.watch(view)
        NotificationCenter.default.addObserver(self, selector: #selector(keyboardDidShow), name: UIResponder.keyboardDidShowNotification, object: nil)
        // Made after the screen's own observer, so a notification has set
        // where the keyboard rests before the list's keyboard moves.
        if !previewing {
            ultraKeyboard = ChatUltraKeyboard(
                list: ultra.list, view: view,
                accessoryHeight: { [weak self] in self?.heightAboveKeyboard ?? 0 },
                hasInput: { [weak self] in self?.hasKeyboard ?? false },
                changed: { [weak self] change in self?.followUltraKeyboard(change) }
            )
            ultraKeyboard?.bent = fold.bent
        }

        // A tap away from a form's field lets its keyboard go, heard beside
        // the rows' own taps.
        formTap.addTarget(self, action: #selector(tappedAwayFromField(_:)))
        formTap.cancelsTouchesInView = false
        formTap.delegate = self
        ultra.addGestureRecognizer(formTap)

        if previewing { setUpPreview() }
        #if DEBUG
        if !previewing, let mode = ProcessInfo.processInfo.environment["HAPPY_CHAT_PROBE"] { probe = ScrollProbe(self, relayout: mode == "relayout") }
        if !previewing, newTask != nil, ComposeTrace.isOn { composeTrace = ComposeTrace(self) }
        #endif
        applyIntro()
        proposals.onChange = { [weak self] in self?.replan() }
        if !previewing {
            readOnlyNote.text = Strings.readOnlyConversation
            readOnlyNote.font = .preferredFont(forTextStyle: .footnote)
            readOnlyNote.adjustsFontForContentSizeCategory = true
            readOnlyNote.textColor = UIColor(Palette.textSecondary)
            readOnlyNote.textAlignment = .center
            readOnlyNote.numberOfLines = 0
            readOnlyNote.accessibilityIdentifier = "read-only-note"
            readOnlyNote.isHidden = true
            view.addSubview(readOnlyNote)
        }
        // The note is in place before the first watch can show it.
        watch = session.watch { [weak self] snapshot in self?.follow(snapshot); self?.applyGate() }
        homeWatch = session.watchHome { [weak self] home in self?.follow(home) }
        if !previewing {
            accessWatch = session.watchAccess { [weak self] in self?.applyGate() }
            homeGateWatch = session.watchHome { [weak self] _ in self?.applyGate(); self?.followTask() }
            applyGate()
            followTask()
        }
        headerWatch = session.watchHeader { [weak self] state in
            guard let self else { return }
            headerState = state
            updateHeaderStatus()
        }
        // Left scrolled up: it opens where the reader was.
        if !previewing, focusMessageId == nil { ultra.opensAt = session.scrollPlaces[shownAgentId] }
        if let warm {
            // Read ahead: what it has shows on the first frame.
            session.warm.watch(warm.chat, token: warm.token) { [weak self] snapshot in self?.apply(snapshot) }
            if warm.chat.snapshot.loaded { apply(warm.chat.snapshot) }
        } else {
            let updates = conversation.updates
            following = Task { [weak self] in
                for await snapshot in updates {
                    guard let self else { return }
                    self.apply(snapshot)
                }
            }
            let conversation = conversation
            Task { await conversation.start() }
        }
        if !previewing {
            let conversation = conversation
            let drafts = session.drafts
            let me = session.home.userId
            Task {
                await conversation.setMe(me)
                await conversation.useDrafts(drafts)
            }
        }
        // A failure card names the models it offers from the catalog.
        modelsWatch = session.models.watch { [weak self] in self?.reconcileMode(); self?.updateChips(); self?.replan() }
        session.models.load()
        updateChips()
        kind?.changed = { [weak self] in self?.kindChanged() }
        if kind?.kind.automaton != nil { kindChanged() } else { noteOrdinary() }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        // A preview is only looked at: what it shows stays unread.
        if previewing { return }
        #if DEBUG
        composeTrace?.event("willAppear window=\(view.window != nil)")
        #endif
        // What the keyboard did while another screen was over this one
        // went unheard: down, unless it is still this composer's.
        fingerOnKeyboard = false
        if !hasKeyboard { keyboardTop = .greatestFiniteMagnitude }
        // Group tool calls turned on or off on a screen over this one.
        if session.localSettings.groupsToolCalls != groupsToolCalls {
            groupsToolCalls = session.localSettings.groupsToolCalls
            replan()
        }
        // Always use bubbles likewise.
        if session.localSettings.alwaysBubbles != bubbles {
            bubbles = session.localSettings.alwaysBubbles
            showGround()
            replan()
        }
        ultraKeyboard?.activate()
        // Back from a screen over this one, or a swipe back let go of.
        updateBar(animated: animated)
        let conversation = conversation
        // Show thinking as Settings has it now, turned on or off on a screen
        // over this one included: the rows are made again only on a flip.
        let thinking = session.localSettings.showsThinking
        Task {
            await conversation.showThinking(thinking)
            await conversation.setVisible(true)
        }
        // The model chip warns as its account runs low, so the readings are
        // followed while the composer shows.
        if usageWatch == nil { usageWatch = session.models.followUsage() }
        toldReadsNewest = nil
        tellReadsNewest(moving: false)
    }

    /// In the window as the push starts: new work's keyboard comes up with
    /// the push, as Messages' compose does, not after it.
    override func viewIsAppearing(_ animated: Bool) {
        super.viewIsAppearing(animated)
        if previewing { return }
        #if DEBUG
        composeTrace?.event("isAppearing window=\(view.window != nil)")
        #endif
        // Pushed with the keyboard already coming (`KeyboardPush`), the
        // composer takes it once the push is over, not inside it.
        if !keyboardPushed { takeOpeningFocus() }
        sendSaid()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        appeared = true
        if belongsBeside(chat) { return }
        placed()
        if startsTyping {
            startsTyping = false
            card.focus()
        }
        focusIfReady()
        if startsWriting {
            startsWriting = false
            card.focus()
        }
        sayForwardRefused()
        automatonShare?.appeared()
        // The edge's swipe is always back's, on every page.
        if pagesOn, let pop = navigationController?.interactivePopGestureRecognizer, pop !== popAwaited {
            popAwaited = pop
            pager.panGestureRecognizer.require(toFail: pop)
            pager.leave.require(toFail: pop)
            // UltraList's pan begins for sideways motion too: it waits for
            // the swipe off the chat, which only a swipe to the left begins.
            for pan in Self.pans(in: ultra) {
                pan.require(toFail: pager.leave)
            }
        }
        if !previewing { Analytics.shared.conversationViewed(shownAgentId, in: session.snapshot) }
        #if DEBUG
        composeTrace?.appeared()
        #endif
        // In its window now, which a later layout may not follow.
        ultraKeyboard?.refresh()
        reportFailures()
        guard !previewing, let navigationController else { return }
        _ = navigationController
        // New work: the keyboard comes up now if it couldn't with the push,
        // or the composer takes it from the push's stand-in.
        takeOpeningFocus()
        keyboardPushed = false
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        cancelOpeningPreview()
        if !previewing, ReviewRequests.isComplete(chat) {
            ReviewRequests.shared.leaving(self)
        }
        // A recording for a transcription service, or its wait, ends with
        // the chat: its words never land elsewhere.
        card.recordButton?.hostWillDisappear()
        MessageLiftOverlay.putBack(from: self)
        typing?.stopped()
        #if DEBUG
        probe?.observePop()
        composeTrace?.event("willDisappear interactive=\(transitionCoordinator?.isInteractive == true)")
        #endif
        // A finger or a release holding the keyboard lets it go at once.
        if ultraKeyboard?.isDriving == true { ultraKeyboard?.dismissImmediately() }
        // A swipe back let go of: the composer rides the keyboard where it
        // is, not where the swipe's notifications left it.
        transitionCoordinator?.animate(alongsideTransition: nil) { [weak self] context in
            guard context.isCancelled, let self else { return }
            self.keyboardStayed()
        }
        picker?.close(animated: false)
        giveBarBack(animated: animated)
        if !previewing {
            let conversation = conversation
            Task { await conversation.flushDraft() }
        }
        // Where the reader is, to open on again. One still to open on, its
        // rows never shown, stays as it was kept.
        if !previewing, !creating, ultra.opensAt == nil { session.scrollPlaces[shownAgentId] = ultra.place }
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        unavailable.hide(animated: false)
        automatonShare?.disappeared()
        #if DEBUG
        composeTrace?.event("didDisappear")
        if isMovingFromParent || navigationController == nil { composeTrace?.stop() }
        #endif
        let conversation = conversation
        Task { await conversation.setVisible(false) }
        usageWatch?.invalidate()
        usageWatch = nil
        // Covered or gone: the keyboard isn't this screen's to follow, and
        // nothing its motion carried keeps moving.
        if let keyboard = ultraKeyboard, keyboard.isActive {
            keyboard.deactivate()
            landKeyboardRiders()
        }
        if ScreenMoves.closes(self) {
            ultraKeyboard?.invalidate()
            ultraKeyboard = nil
            following?.cancel()
            made?.cancel()
            skillsFollow?.cancel()
            #if DEBUG
            probe?.link.invalidate()
            #endif
            planning?.cancel()
            watch?.invalidate()
            modelsWatch?.invalidate()
            headerWatch?.invalidate()
            proposals.stop()
            kind?.stop()
            automaton?.stop()
            pinned?.stop()
            receipts?.stop()
            typing?.stop()
            // The list lets go of its rows, and of this screen with them.
            ultra.deactivate()
            // Read ahead, it stays read for a quick way back.
            if let warm {
                session.warm.release(warm.chat, token: warm.token, opened: !previewing)
            } else {
                Task { await conversation.stop() }
            }
        }
    }

    // MARK: Pages

    private var pages: [ChatPage] { [.chat, .activity] + (changesPage == nil ? [] : [.changes]) + [.browser] }

    /// The tab bar's height from the screen's foot; none without pages.
    private var tabBarHeight: CGFloat {
        guard pagesOn else { return 0 }
        return tabs.height(safeBottom: view.safeAreaInsets.bottom)
    }

    private func setUpPages() {
        view.addSubview(pager)
        pager.addSubview(ultra)
        addPage(activityPage)
        addPage(browserPage)
        activityPage.onOpen = { [weak self] id in self?.act(.openMessage(id)) }
        pager.onPage = { [weak self] index in self?.turned(to: index) }
        pager.onScroll = { [weak self] in self?.followPager() }
        tabs.onPick = { [weak self] page in self?.show(page, animated: true) }
        tabs.show(pages)
        awayStrip.isHidden = true
        awayStrip.alpha = 0
        awayStrip.addTarget(self, action: #selector(backToChat), for: .touchUpInside)
    }

    private static func pans(in view: UIView) -> [UIPanGestureRecognizer] {
        (view.gestureRecognizers ?? []).compactMap { $0 as? UIPanGestureRecognizer } + view.subviews.flatMap { pans(in: $0) }
    }

    private func addPage(_ controller: UIViewController) {
        addChild(controller)
        pager.addSubview(controller.view)
        controller.didMove(toParent: self)
    }

    private func removePage(_ controller: UIViewController) {
        controller.willMove(toParent: nil)
        controller.view.removeFromSuperview()
        controller.removeFromParent()
    }

    private func controller(for page: ChatPage) -> UIViewController? {
        switch page {
        case .chat: nil
        case .activity: activityPage
        case .changes: changesPage
        case .browser: browserPage
        }
    }

    /// The workspace's changes get their page once the workspace is known.
    func showChanges(workspaceId: String) {
        guard pagesOn, isViewLoaded, changesPage == nil else { return }
        let changes = WorkspaceChangesViewController(session: session, workspaceId: workspaceId)
        changesPage = changes
        addPage(changes)
        tabs.show(pages)
        view.setNeedsLayout()
        view.layoutIfNeeded()
        if let index = pages.firstIndex(of: page) { pager.show(index, animated: false) }
    }

    /// A page on the agent's computer, on the browser's page in place of
    /// the one it had.
    func openOnPage(_ url: URL) {
        removePage(browserPage)
        browserPage = BrowserViewController(url: url, session: session, agentID: media.agentId)
        addPage(browserPage)
        view.setNeedsLayout()
        view.layoutIfNeeded()
        show(.browser, animated: true)
    }

    func show(_ page: ChatPage, animated: Bool) {
        guard let index = pages.firstIndex(of: page) else { return }
        pager.show(index, animated: animated)
    }

    @objc private func backToChat() { show(.chat, animated: true) }

    /// The tabs' pill goes where the pages are, as they move.
    private func followPager() {
        guard pager.bounds.width > 0 else { return }
        tabs.progress = pager.contentOffset.x / pager.bounds.width
    }

    #if DEBUG
    /// The harness's still of a swipe: the pager `fraction` of a page on.
    func holdPages(at fraction: CGFloat) {
        pager.contentOffset = CGPoint(x: ChatPagesLayout.offset(page: 1, width: pager.bounds.width) * fraction, y: 0)
    }
    #endif

    private func turned(to index: Int) {
        let pages = pages
        guard pages.indices.contains(index), pages[index] != page else { return }
        page = pages[index]
        if page == .chat { seenAway = nil } else if seenAway == nil { seenAway = Set(chat.items.map(\.id)) }
        followAway(animated: true)
    }

    private func followPages() {
        guard pagesOn else { return }
        activityPage.show(chat)
        followAway(animated: true)
    }

    /// The agent's replies since the chat was swiped away.
    private var unread: Int {
        guard let seenAway else { return 0 }
        return chat.items.filter { $0.role == .agent && !seenAway.contains($0.id) }.count
    }

    /// The first line of the agent's latest reply.
    private var lastReply: String? {
        for item in chat.items.reversed() where item.role == .agent {
            for piece in item.pieces {
                if case .sticker(let sticker) = piece { return StickerRules.excerpt(sticker.item.sticker) }
                guard case .text(let text) = piece else { continue }
                let line = text.split(whereSeparator: \.isNewline).first.map(String.init)?.trimmingCharacters(in: .whitespaces)
                if let line, !line.isEmpty { return line }
            }
        }
        return nil
    }

    /// The strip over the composer while the chat is away, and the chat
    /// tab's count.
    private func followAway(animated: Bool) {
        let unread = unread
        tabs.setUnread(unread)
        awayStrip.show(unread: unread, last: unread > 0 ? lastReply : nil)
        updateJump()
        let shows = page != .chat && awayStrip.says
        guard shows != awayShown else { return view.setNeedsLayout() }
        awayShown = shows
        if shows {
            awayStrip.isHidden = false
            awayStrip.transform = CGAffineTransform(translationX: 0, y: 12)
        }
        view.setNeedsLayout()
        view.layoutIfNeeded()
        UIView.animate(withDuration: animated ? 0.25 : 0, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.awayStrip.alpha = shows ? 1 : 0
            self.awayStrip.transform = shows ? .identity : CGAffineTransform(translationX: 0, y: 12)
        } completion: { _ in
            if !self.awayShown { self.awayStrip.isHidden = true }
        }
    }

    private func layoutPages(card: CGRect, listBottom: CGFloat) {
        let pages = pages
        let size = view.bounds.size
        let layout = ChatPagesLayout(size: size, count: pages.count, tabBarHeight: tabBarHeight)
        pager.count = pages.count
        if pager.frame != view.bounds {
            pager.frame = view.bounds
            pager.contentOffset = CGPoint(x: ChatPagesLayout.offset(page: pager.page, width: size.width), y: 0)
        }
        pager.pagesSize = layout.contentSize
        if ultra.frame != layout.pages[0] { ultra.frame = layout.pages[0] }
        let strip = ChatAwayStripLayout(card: card, count: awayStrip.countWidth)
        if !awayStrip.isHidden { awayStrip.place(strip) }
        // The other pages end over the strip, or the card.
        let foot = awayShown ? strip.pagesBottom(height: size.height) : listBottom
        let bottom = max(0, foot - view.safeAreaInsets.bottom)
        for (index, page) in pages.enumerated() {
            guard let controller = controller(for: page) else { continue }
            if controller.view.frame != layout.pages[index] { controller.view.frame = layout.pages[index] }
            if controller.additionalSafeAreaInsets.bottom != bottom { controller.additionalSafeAreaInsets.bottom = bottom }
        }
        if tabs.frame != layout.tabBar { tabs.frame = layout.tabBar }
        tabs.column = (card.minX, card.width)
        followPager()
    }

    // MARK: Deleted

    /// A private task deleted for good (`task.deleted`, by its owner here
    /// or elsewhere, or by its timer): its conversation closes.
    private func followDeletion() {
        guard !previewing else { return }
        NotificationCenter.default.addObserver(self, selector: #selector(taskDeleted(_:)), name: Store.taskDeleted, object: nil)
    }

    /// Posted off the main thread, by the store.
    @objc nonisolated private func taskDeleted(_ note: Notification) {
        guard let agentId = note.userInfo?["agentId"] as? String else { return }
        Task { @MainActor [weak self] in
            guard let self, agentId == media.agentId else { return }
            close()
        }
    }

    /// Back to the screen under it, with whatever is over it (its detail).
    private func close() {
        guard let navigationController, let index = navigationController.viewControllers.firstIndex(of: self), index > 0 else { return }
        navigationController.popToViewController(navigationController.viewControllers[index - 1], animated: true)
    }

    // MARK: Detail

    /// The conversation shown: empty for new work until the daemon made it.
    var shownAgentId: String { media.agentId }

    /// The conversation's detail, over it: its numbers, its family and its
    /// activity, and its rename. New work has none until the daemon made it.
    private func openDetail() {
        guard !previewing, !creating, !isReduced, !media.agentId.isEmpty else { return }
        let agentId = media.agentId
        card.blur()
        let detail = SessionDetailViewController(session: session, agentId: agentId, title: title ?? "", spaceId: spaceId)
        detail.permissionChoice = { [weak self] in self?.permissionChoice }
        detail.receipts = receipts
        navigationController?.pushViewController(detail, animated: true)
    }

    // MARK: Keyboard

    /// The transcript follows the layout guide while the finger can move
    /// the keyboard, until its next frame notification takes over.
    private func beginKeyboardDrag() {
        fingerOnKeyboard = true
        tellReadsNewest(moving: true)
    }

    private func endKeyboardDrag() {
        // A drag that never moved the keyboard receives no frame notification.
        if !hasKeyboard || abs(keyboardTracker.frame.minY - min(keyboardTop, view.bounds.maxY)) < 1 {
            fingerOnKeyboard = false
        }
    }

    /// The swipe back was let go of and the keyboard is back with the
    /// screen: where it rests is read off the layout guide, which the
    /// swipe's notifications may have left behind (the hide the swipe
    /// started may end after the keyboard is back up).
    private func keyboardStayed() {
        guard isViewLoaded, view.window != nil else { return }
        ultraKeyboard?.resyncWithGuide()
        view.setNeedsLayout()
        view.layoutIfNeeded()
        // Resting on the safe area, the guide covers nothing.
        let guideTop = keyboardTracker.frame.minY
        keyboardTop = guideTop < view.bounds.maxY - view.safeAreaInsets.bottom - 0.5 ? guideTop : .greatestFiniteMagnitude
        fingerOnKeyboard = false
        updateBar(animated: false)
        view.setNeedsLayout()
    }

    /// The keyboard a form's field brought up has landed: the field is
    /// shown clear of the composer it carried up, unless a finger holds
    /// the transcript.
    @objc private func keyboardDidShow() {
        guard revealsFormField else { return }
        revealsFormField = false
        guard let formField, formField.isFirstResponder, ultraKeyboard?.isDriving != true,
              !ultra.list.isTracking, !ultra.list.isDragging else { return }
        genUIReveal(formField, above: formFieldAbove)
    }

    /// The composer goes with the keyboard: to the same place, in the same
    /// time, on the same curve.
    @objc private func keyboardWillChange(_ note: Notification) {
        guard !previewing, let screen = view.window?.screen,
              let end = (note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? NSValue)?.cgRectValue else { return }
        let duration = (note.userInfo?[UIResponder.keyboardAnimationDurationUserInfoKey] as? NSNumber)?.doubleValue ?? 0.25
        let curve = (note.userInfo?[UIResponder.keyboardAnimationCurveUserInfoKey] as? NSNumber)?.uintValue ?? 7
        let local = view.convert(end, from: screen.coordinateSpace)
        // An undocked keyboard (an iPad's floating or split one) covers
        // nothing, as the layout guide reads it with
        // `followsUndockedKeyboard` off.
        let docked = local.maxY >= view.bounds.maxY - 1
        let top = !docked || local.minY >= view.bounds.maxY || local.isEmpty ? CGFloat.greatestFiniteMagnitude : local.minY
        keyboardTop = top
        fingerOnKeyboard = false
        guard duration > 0 else {
            updateBar(animated: false)
            return view.setNeedsLayout()
        }
        if ultraKeyboard?.isActive == true {
            // The list's keyboard hears this next and lays the screen out
            // on its own motion (`followUltraKeyboard`). Sideways, the bar
            // goes or comes back in the keyboard's time.
            UIView.animate(withDuration: duration, delay: 0, options: [UIView.AnimationOptions(rawValue: curve << 16), .beginFromCurrentState, .allowUserInteraction]) {
                self.updateBar(animated: false)
            }
            return
        }
        // UltraList moves only on its own transitions, never inside a UIView
        // animation: the transcript's inset goes on the keyboard's spring,
        // started in the same transaction as the card's, so the newest row
        // rides the card. Rows a finger or a fling holds stay where they are.
        let list = ultra.list
        let held = list.isTracking || list.isDragging || list.isDecelerating
        insetMotion = ChatUltraKeyboard.Change(transition: .keyboard(duration), compensates: !held)
        defer { insetMotion = nil }
        UIView.animate(withDuration: duration, delay: 0, options: [UIView.AnimationOptions(rawValue: curve << 16), .beginFromCurrentState, .allowUserInteraction]) {
            // The bar goes or comes back in the keyboard's time, so the
            // transcript moves once.
            self.updateBar(animated: false)
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
        }
        keyboardHeading(top >= view.bounds.maxY ? .down : .up)
    }

    /// The keyboard is headed away or back: the card folds as it leaves
    /// with the text focused, and opens again if it comes back.
    private func keyboardHeading(_ heading: ChatUltraKeyboard.Change.Heading?) {
        guard let heading else { return }
        let leaving = heading == .down && card.isTextFocused
        guard leaving != keyboardLeaving else { return }
        keyboardLeaving = leaving
        reshapeCard()
    }

    /// The move the screen is being laid out in (the keyboard's, the card
    /// growing): the transcript takes its inset on it, so its rows go with
    /// the card. UltraList never moves inside a UIView animation.
    private var insetMotion: ChatUltraKeyboard.Change?

    /// The inset's move for a layout inside a UIView animation of
    /// `duration` on its default curve. Rows a finger or a fling holds stay
    /// where they are.
    private func insetMotion(easingIn duration: TimeInterval) -> ChatUltraKeyboard.Change {
        let list = ultra.list
        return ChatUltraKeyboard.Change(transition: .easeInOut(duration), compensates: !(list.isTracking || list.isDragging || list.isDecelerating))
    }

    /// How far above the keyboard's top the card reaches, the gap under it
    /// included: what UltraView's keyboard controller carries on the
    /// keyboard as a finger drags it.
    private var heightAboveKeyboard: CGFloat {
        max(0, view.bounds.maxY - (ultraKeyboard?.height ?? 0) - composerFrame.minY)
    }

    /// What rides the keyboard: placed from its top, so carried with it.
    private var keyboardRiders: [UIView] { [card, quoteBar, questionDock, formTray, jump, composerScrim, slash.list, mentions.list, stickers.offer, awayStrip] + (newWorkPanel.map { [$0] } ?? []) }

    /// The list's keyboard moved: the screen takes its new layout at once,
    /// the list's inset moving on `change`, and what rides the keyboard is
    /// carried there from where it is drawn now, on the motion the inset
    /// just started (UltraView's `applyViewportMotion`), as the sessions'
    /// chat carries its dock. The scrim reaches from the card to the
    /// bottom, so its height moves too.
    private func followUltraKeyboard(_ change: ChatUltraKeyboard.Change) {
        guard isViewLoaded, view.window != nil else { return }
        ChatComposerMotion.follow(list: ultra.list, riders: keyboardRiders, scrim: composerScrim, finishes: change.finishes) {
            insetMotion = change
            defer { insetMotion = nil }
            view.setNeedsLayout()
            view.layoutIfNeeded()
        }
        // The card rides the keyboard in its old shape; its fold or open
        // then plays over that ride, so the two start together. A keyboard
        // put straight back up (a swipe back let go) has no heading: up is
        // where it is.
        keyboardHeading(change.heading ?? ((ultraKeyboard?.height ?? 0) > 0 ? .up : nil))
    }

    /// The screen has gone or the keyboard is done with: nothing the list's
    /// motion carried keeps moving.
    private func landKeyboardRiders() {
        ChatComposerMotion.land(list: ultra.list, riders: keyboardRiders, scrim: composerScrim)
    }

    // MARK: The bar sideways

    /// The safe area's top as it is with the bar showing, kept while this
    /// screen hides it: what the card's shape is decided against, so
    /// hiding the bar can't change the shape that hid it.
    private var barSafeTop: CGFloat?

    /// The card's shape for where the keyboard rests (never the finger
    /// dragging it), from the full card with one line.
    private var compacts: Bool {
        var safeArea = LayoutInsets(view.safeAreaInsets)
        if let barSafeTop { safeArea.top = barSafeTop }
        return ChatScreenLayout.compacts(size: view.bounds.size, safeArea: safeArea, keyboardTop: keyboardTop, maxContentWidth: ContentWidth.maxWidth, tabBar: tabBarHeight, placement: .glass) { [card] width in
            card.restingHeight(fitting: width)
        }
    }

    /// Focus, text or pictures open the phone's one-row card into the
    /// full one; an iPad or an open iPhone Duo
    /// keeps the full card.
    private func compactCard(short: Bool) -> Bool {
        ChatScreenLayout.compactCard(
            short: short,
            large: traitCollection.userInterfaceIdiom == .pad || ChatScreenLayout.isLarge(view.bounds.size),
            // Coming in with the keyboard, it has the focus from its first
            // frame, so it doesn't open again once the push is over.
            focused: card.isTextFocused && !keyboardLeaving || keyboardPushed && focusPending && focusesOnOpen,
            hasContent: !card.isEmpty || !card.configuration.attachments.isEmpty
        )
    }

    /// The keyboard is on its way down while the text still has focus
    /// (a finger let it go, or it was told to go): the card folds now, with
    /// the keyboard, not once focus has gone after it.
    private var keyboardLeaving = false
    /// How long the card's fold and open take (`ComposerMorph`); the
    /// harness's `-morphDuration` sets it.
    var morphDuration = ComposerMorph.duration
    var morphBounce = ComposerMorph.bounce


    /// Steve's OK, in the conversation of 2026-10-30 (AGENTS.md rule 9):
    /// a phone held sideways with the keyboard up and the card compact
    /// hides the navigation bar, which gives the transcript its room back.
    /// It comes back as the keyboard goes down, the phone turns upright,
    /// or another screen comes over this one or back from it. The bar is
    /// the standard one, only hidden; the swipe back stays
    /// (`PopGestureDelegate`), and the status bar is the system's.
    private func updateBar(animated: Bool) {
        guard !previewing, let navigationController, navigationController.topViewController === self else { return }
        let hides = ChatScreenLayout.hidesBar(
            compact: compacts,
            sideways: traitCollection.verticalSizeClass == .compact && traitCollection.userInterfaceIdiom == .phone,
            keyboardUp: keyboardTop < view.bounds.maxY
        )
        guard hides != navigationController.isNavigationBarHidden else { return }
        if hides { barSafeTop = view.safeAreaInsets.top }
        navigationController.setNavigationBarHidden(hides, animated: animated)
        if !hides { barSafeTop = nil }
    }

    /// The screen under (or over) this one keeps its bar.
    private func giveBarBack(animated: Bool) {
        guard barSafeTop != nil else { return }
        barSafeTop = nil
        guard let navigationController, navigationController.isNavigationBarHidden else { return }
        navigationController.setNavigationBarHidden(false, animated: animated)
    }

    override func viewWillTransition(to size: CGSize, with coordinator: any UIViewControllerTransitionCoordinator) {
        super.viewWillTransition(to: size, with: coordinator)
        // Turning upright with the keyboard up: the bar is back with the turn.
        coordinator.animate(alongsideTransition: { [weak self] _ in self?.updateBar(animated: false) }) { [weak self] _ in
            self?.updateBar(animated: false)
        }
    }

    // MARK: New work

    /// The keyboard new work opens with: asked for once, as the screen comes
    /// in. The composer takes it, as desktop's does; the name is a tap away.
    /// Off screen still, it waits for the screen.
    func takeOpeningFocus() {
        guard focusPending, view.window != nil else { return }
        focusPending = false
        guard focusesOnOpen else { return }
        card.focus()
        #if DEBUG
        composeTrace?.event("focus composer=\(card.textView.isFirstResponder)")
        #endif
    }

    /// Pushed by `KeyboardPush`: the keyboard comes up with the push, held
    /// by a stand-in until the push is over.
    private var keyboardPushed = false

    func keyboardPushWillStart(keyboardUp: Bool) {
        keyboardPushed = true
        // Laid out with the keyboard down; its notification, heard once
        // the screen is in the window, carries the card up with it.
        if !keyboardUp { ultraKeyboard?.startsDown = true }
    }

    /// Already heard: this screen's observers come after the push's.
    func keyboardPushStarted(_ keyboard: Notification) {}

    /// The keyboard is this screen's: the composer's or the name's.
    private var ownsKeyboard: Bool {
        card.textView.isFirstResponder || newWorkPanel?.name.isFirstResponder == true
    }

    /// The keyboard is this screen's, or a form's field in its transcript
    /// has it: a drag down the transcript carries it away all the same.
    private var hasKeyboard: Bool {
        ownsKeyboard || formField?.isFirstResponder == true
    }

    /// The form's field that last took the keyboard (`genUIFieldBeganEditing`),
    /// and the room over it its label takes.
    private weak var formField: UIView?
    private var formFieldAbove: CGFloat = 0
    /// The field is shown again once the keyboard it brought up has
    /// carried the composer up (`keyboardDidShow`).
    private var revealsFormField = false
    private let formTap = UITapGestureRecognizer()

    /// The panel centred between the bar's foot and the card's top, so it
    /// moves with the card, in the same animation, as the keyboard comes
    /// and goes. Short of room it gives way between the two, its picture
    /// first (`NewWorkLayout`): never over the bar's controls or the card.
    private func layoutNewWorkPanel(above card: CGRect) {
        guard let newWorkPanel, !newWorkPanelGone else { return }
        let layout = newWorkPanel.layout(width: view.bounds.width, sides: LayoutInsets(view.safeAreaInsets), top: view.safeAreaInsets.top, bottom: card.minY)
        newWorkPanel.place(layout)
        if let homeCardsView {
            if homeCardsView.frame != view.bounds { homeCardsView.frame = view.bounds }
            homeCardsView.room = (view.safeAreaInsets.top, card.minY, LayoutInsets(view.safeAreaInsets))
        }
    }

    // MARK: Home cards

    /// The server's cards, in the panel's place; none, or a private task
    /// (which a card doesn't start), shows the panel as ever.
    private func showHomeCards(_ cards: [HomeCard]) {
        guard let homeCardsView, !newWorkPanelGone else { return }
        homeCardsView.cards = cards
        applyHomeCards()
    }

    private func applyHomeCards() {
        guard let homeCardsView, let newWorkPanel, !newWorkPanelGone else { return }
        let shows = !homeCardsView.cards.isEmpty && !newWorkPanel.isPrivate
        if !shows, homeCardsView.isExpanded { homeCardsView.setExpanded(false, animated: false) }
        homeCardsView.isHidden = !shows
        newWorkPanel.isHidden = shows
        view.setNeedsLayout()
    }

    /// The task's own row on home, never a Surface's kept for it.
    private var taskRow: Row? {
        session.home.allRows.first { $0.targetKind == "task" && ($0.agentId == media.agentId || (newTask != nil && $0.targetId == newTask?.identity.taskId)) }
    }

    /// The words are its owner's alone to read: as home has the task, and
    /// for new work as its page says too. A draft may be shared from
    /// another device, which its page here never hears of: one home doesn't
    /// list (yet) isn't known to be private. Work made by its first message
    /// is as its page says.
    private var isPrivateNow: Bool {
        let listed = taskRow?.isPrivate
        guard let newWorkPanel, let newTask, !newWorkPanelGone else { return listed == true }
        return newWorkPanel.isPrivate && (listed ?? !newTask.isDraft)
    }

    /// A card's action: the server makes the task, its context and prompt
    /// unseen, and its conversation opens in this one's place, the agent's
    /// reply on its way.
    private func start(_ card: HomeCard) {
        guard let homeCardsView, homeCardsView.starting == nil else { return }
        guard let mode else { return startFailed(nil) }
        if cardStart?.cardId != card.id { cardStart = (card.id, ClientID.make(), ClientID.make()) }
        guard let ids = cardStart else { return }
        homeCardsView.starting = card.id
        let client = session.client
        Task { @MainActor [weak self] in
            let result = await Task.detached(priority: .userInitiated) { () -> Result<String, any Error> in
                do { return .success(try await client.startHomeCard(card.id, mode: mode, taskId: ids.taskId, mutationId: ids.mutationId)) }
                catch { return .failure(error) }
            }.value
            guard let self else { return }
            homeCardsView.starting = nil
            switch result {
            case .success(let agentId):
                cardStart = nil
                let chat = ChatViewController(session: session, agentId: agentId, title: card.title, spaceId: nil, intro: nil)
                ComposeNavigation.replace(self, with: chat)
            case .failure(let error):
                startFailed(error)
            }
        }
    }

    private func startFailed(_ error: (any Error)?) {
        let message = error.map { Store.describe($0) } ?? Strings.HomeCards.noModel
        let alert = UIAlertController(title: Strings.HomeCards.startFailed, message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.HomeCards.ok, style: .default))
        present(alert, animated: true)
    }

    /// The first message is in: the panel fades, and the conversation is
    /// an ordinary one. The keyboard, wherever it was, stays up in the
    /// composer.
    private func dismissNewWorkPanel() {
        guard let newWorkPanel, !newWorkPanelGone else { return }
        newWorkPanelGone = true
        // The composer takes the keyboard before the name is shut, so it
        // never goes down in between.
        if newWorkPanel.name.isFirstResponder { card.focus() }
        newWorkPanel.dismiss()
        homeCardsWatch?()
        homeCardsWatch = nil
        if let homeCardsView, !homeCardsView.isHidden {
            UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
                homeCardsView.alpha = 0
            } completion: { _ in
                homeCardsView.isHidden = true
            }
        }
        showHeader(animated: true)
        // A conversation now: Back leads past the New Tab page.
        ComposeNavigation.arrived(at: self)
    }

    /// New work's Shared | Private, at the bar's right until its first
    /// send, where the server makes private tasks.
    private lazy var privateItem: TaskModeItem = {
        let item = TaskModeItem()
        item.onChange = { [weak self] on in self?.privateChanged(on) }
        return item
    }()
    private var offersPrivate = false

    /// Shared or Private picked: the panel shows it, and the task, a draft made
    /// already, is told (its first message waits for that, `NewTask`).
    private func privateChanged(_ on: Bool) {
        guard let newWorkPanel, let newTask, !newWorkPanelGone else { return }
        newWorkPanel.setPrivate(on)
        newTask.choice = newWorkPanel.choice
        applyHomeCards()
        Task { try? await newTask.settlePrivacy() }
    }

    /// Asks the server whether it makes private tasks: Private comes to
    /// new work's bar if it does.
    private func offerPrivate() {
        guard newWorkPanel != nil, !previewing else { return }
        let client = session.client
        // Known already, as it nearly always is: there from the first frame.
        if let known = client.knownToServePrivateTasks {
            guard known else { return }
            offersPrivate = true
            newWorkPanel?.offersPrivate = true
            privateItem.isPrivate = newTask?.choice.isPrivate == true
            showHeader(animated: false)
            return
        }
        Task { @MainActor [weak self] in
            guard await client.servesPrivateTasks(), let self, !newWorkPanelGone else { return }
            offersPrivate = true
            newWorkPanel?.offersPrivate = true
            privateItem.isPrivate = newTask?.choice.isPrivate == true
            showHeader(animated: true)
        }
    }

    /// New work's header is Back alone until its first send
    /// (`ConversationHeader`); every other conversation's has its name.
    /// Compose is home's alone (Steve), never a conversation's.
    private func showHeader(animated: Bool) {
        var items: [HeaderBar.Trailing: UIBarButtonItem] = [:]
        if !previewing, let share = automatonShare?.barItem(from: self) ?? (media.agentId.isEmpty || about != nil ? nil : conversationShare) { items[.share] = share }
        if let automaton, automaton.hasCanvas { items[.canvas] = automaton.toggleItem }
        let pending: [UIBarButtonItem] = offersPrivate && !newWorkPanelGone ? [privateItem] : []
        ConversationHeader.show(headerShown, title: header, items: HeaderBar.trailing(items), pending: pending, on: navigationItem, animated: animated)
        updateViewers(animated: animated)
    }

    private var headerShown: Bool { newTask == nil || newWorkPanelGone }

    /// Every other conversation's Share: its link, sent or copied, saying
    /// what it is as its row does (a task, a bot, a subtask).
    private lazy var conversationShare: UIBarButtonItem? = {
        ShareActions.barItem(identifier: "chat-share", session: session, from: self) { [weak self] in
            guard let self, !media.agentId.isEmpty else { return nil }
            let agentId = media.agentId
            let row = sidebarRows.first { ($0.kind == .space || $0.kind == .session) && $0.agentId == agentId }
            return ShareSubject(.reference(.init(kind: .agent, id: agentId)), as: row.flatMap { HappyShareLink.Role($0) }, title: title ?? "")
        }
    }()

    /// The viewers of `agentId`, over the header's edge, under the
    /// screen's other floating parts.
    private func followViewers(_ agentId: String) {
        let share = AutomatonShare(session: session, agentId: agentId)
        share.changed = { [weak self] in self?.showHeader(animated: true) }
        automatonShare = share
        if viewIfLoaded?.window != nil { share.appeared() }
        let viewers = ViewersFloat(session: session, target: .agent(agentId), ground: UIColor(Palette.surface))
        viewers.changed = { [weak self] in self?.updateViewers(animated: true) }
        self.viewers = viewers
        guard isViewLoaded else { return }
        view.insertSubview(viewers.slot, aboveSubview: transcriptHeaderScrim)
        view.setNeedsLayout()
    }

    /// The pins bar, once the conversation exists on a server that keeps pins.
    private func followPins() {
        guard pinned == nil, !previewing, isViewLoaded, !media.agentId.isEmpty, session.home.serves("messagePins") else { return }
        let agentId = media.agentId
        let pinned = PinnedMessages(session: session, conversation: .agent(agentId))
        pinned.host = self
        pinned.open = { [weak self] messageId in _ = self?.focus(HappyLink.Message(conversation: .agent(agentId), messageId: messageId)) }
        pinned.changed = { [weak self] in self?.view.setNeedsLayout() }
        self.pinned = pinned
        view.insertSubview(pinned.bar, aboveSubview: transcriptHeaderScrim)
        pinned.start()
    }

    /// Read receipts, once the conversation exists on a server that keeps them.
    private func followReceipts() {
        guard receipts == nil, !previewing, isViewLoaded, !media.agentId.isEmpty, session.home.serves("readReceipts") else { return }
        let receipts = ReceiptsFollower(session: session, conversation: .agent(media.agentId))
        receipts.changed = { [weak self] in self?.replan() }
        self.receipts = receipts
        receipts.start()
        replan()
    }

    /// The reader's own messages among `items`: asked after on screen, and
    /// asked after again soon when one joins a run.
    private func noteOwnMessages(_ items: [ChatItem]) {
        guard let receipts else { return }
        var own: [String: String] = [:]
        var waiting = Set<String>()
        for item in items where item.receipt != nil {
            let messageId = String(item.id.prefix { $0 != "/" })
            own[item.id] = messageId
            if item.delivery == .pending { waiting.insert(messageId) }
        }
        let taken = !ownWaiting.subtracting(waiting).isDisjoint(with: own.values)
        ownMessages = own
        ownWaiting = waiting
        if taken { receipts.nudge() }
        wantReceipts()
    }

    /// Asks after the reader's own messages on screen.
    private func wantReceipts() {
        guard let receipts else { return }
        let shown = ultra.onScreen.ids
        receipts.want(Array(Set(ownMessages.filter { shown.contains($0.key) }.values)).sorted())
    }

    /// Who else is typing, in the header, once the conversation exists
    /// on a server that relays it.
    private func followTyping() {
        guard typing == nil, !previewing, isViewLoaded, !media.agentId.isEmpty, session.home.serves("typing") else { return }
        let typing = TypingFollower(session: session, conversation: .agent(media.agentId))
        typing.changed = { [weak self] in self?.updateHeaderStatus() }
        self.typing = typing
        typing.start()
    }

    /// The faces fade in under the title while someone is here or was
    /// lately, and out with the header.
    private func updateViewers(animated: Bool) {
        guard let viewers else { return }
        let shown = viewers.shown && headerShown && navigationController?.isNavigationBarHidden != true
        viewers.slot.accessibilityElementsHidden = !shown
        let alpha: CGFloat = shown ? 1 : 0
        guard viewers.slot.alpha != alpha else { return }
        let slot = viewers.slot
        UIView.animate(withDuration: animated && slot.window != nil ? ConversationHeader.fadeDuration : 0, delay: 0,
                       options: [.curveEaseOut, .beginFromCurrentState, .allowUserInteraction]) { slot.alpha = alpha }
    }

    /// Nothing typed or picked.
    var composerIsEmpty: Bool { card.text.isEmpty && pictures.images.isEmpty }

    /// The bar's compose: a new task in this conversation's place, so Back
    /// still leads home and the stack grows no deeper. Nothing is made
    /// until its first message; when the task compose opens is this one,
    /// it only takes the keyboard. What is typed here stays in its draft.
    func compose() {
        guard !previewing, !composing, mayWrite == true, let navigationController, navigationController.topViewController === self else { return }
        composing = true
        let store = session.store
        let session = session
        Task { @MainActor in
            defer { composing = false }
            let task = await store.newTask(drafts: session.drafts)
            let chat = task === newTask ? nil : await NewWork.chat(session, task: task)
            guard self.navigationController?.topViewController === self else { return }
            Haptics.play(.newWork)
            guard let chat else {
                card.focus()
                return
            }
            // New work opens with the keyboard down (`NewWork`).
            ComposeNavigation.replace(self, with: chat, keyboard: false)
        }
    }

    // MARK: State

    /// The row's name and mark as the sidebar has them: Prioritizing's name
    /// lands here too, and so does the clay icon it chose.
    private func follow(_ snapshot: Snapshot) {
        if snapshot.live, !live {
            media.retryFailed()
            proposals.reconnected()
        }
        live = snapshot.live
        // A proposal's rows name the spaces as the sidebar does now, folded
        // ones too.
        // References in messages read as the names they have now.
        if snapshot.references != references {
            let shown = subagentReferences
            if snapshot.references.linkPreviews != references.linkPreviews { ultra.keepNewest() }
            references = snapshot.references
            if subagentReferences != shown { replan() }
        }
        if snapshot.allRows != sidebarRows {
            sidebarRows = snapshot.allRows
            proposals.spacesChanged()
            // The Chief of Staff's picture, once known or changed, is beside its bubbles.
            if bubbles, session.agentFace(media.agentId) != agentFace { replan() }
        }
        if let workspaceId = SidebarRows.row(agentId: media.agentId, spaceId: spaceId, in: snapshot.allRows)?.workspaceId {
            showChanges(workspaceId: workspaceId)
        }
        guard let spaceId, let row = snapshot.allRows.first(where: { $0.spaceId == spaceId }) else { return }
        rowName = (row.label, row.titled, row.isPlaceholder)
        applyTitle()
        let next: Intro? = switch row.mark {
        case .clay(let slug): .clay(slug)
        default: intro
        }
        if next != intro {
            intro = next
            applyIntro()
        }
    }

    /// The row's name as the sidebar has it, and whether it is one of its own.
    private var rowName: (label: String, titled: Bool, placeholder: Bool)?
    private var homeWatch: Watch?
    /// The server's widgets as last heard, which presented ones are drawn from.
    private var widgetsHeld: WidgetLibrary.State?

    /// The name home gives this conversation's row, as it changes: a bot
    /// or task the agent renames is renamed here too, on a computer whose
    /// sidebar is the account's bootstrap rather than the spaces document.
    /// A conversation opened with no name takes its row's, a project's
    /// session too, whenever home has it: from a closed app that is after
    /// this screen is up.
    private func follow(_ home: HomeSnapshot) {
        if home.widgets != widgetsHeld {
            widgetsHeld = home.widgets
            replan()
        }
        followPins()
        followReceipts()
        followTyping()
        if belongsBeside(chat) { return }
        let busy = References.busy(in: home.allRows)
        if busy != homeBusy {
            let shown = subagentReferences
            homeBusy = busy
            if subagentReferences != shown { replan() }
        }
        let agentId = media.agentId
        let spaceId = spaceId
        let matches = { (row: Row) in spaceId.map { row.spaceId == $0 } ?? (row.agentId == agentId && row.depth == 0) }
        let found = home.allRows.first(where: matches)
        // A private task wears its lock; one its agent made private gets it as that comes.
        if let found, titleView.isPrivate != found.isPrivate {
            titleView.isPrivate = found.isPrivate
            header.resize()
        }
        guard let row = found
                ?? (unnamed && spaceId == nil ? home.allRows.first { $0.agentId == agentId } : nil),
              rowName.map({ $0.label != row.label || $0.titled != row.titled || $0.placeholder != row.isPlaceholder }) ?? true else { return }
        rowName = (row.label, row.titled, row.isPlaceholder)
        applyTitle()
    }
    /// Each failure card on screen in the conversation the person is
    /// looking at: the rows the transcript reports visible, as one comes on
    /// and as the screen comes to the front.
    @objc private func reportFailures() {
        for id in ultra.onScreen.ids { reportFailure(id) }
    }

    private func reportFailure(_ id: String) {
        guard !previewing, viewIfLoaded?.window != nil, UIApplication.shared.applicationState == .active,
              navigationController?.topViewController === self,
              // A sheet over it is in front instead.
              presentedViewController == nil, navigationController?.presentedViewController == nil,
              case .failure(let failure)? = chat.items.first(where: { $0.id == id })?.role else { return }
        Analytics.shared.failureCardShown(failure, agentId: media.agentId, in: session.snapshot)
    }

    /// The row's name, or, while it has none ("New"), the conversation's
    /// own title once the daemon has written one, as desktop's header reads it.
    private func applyTitle() {
        let own = chat.title.flatMap { $0.isEmpty ? nil : $0 }
        // Opened with no name and on no row (an agent newer than the home
        // this phone has read, from a push or a link): its own title.
        guard let label = about?.title ?? rowName.map({ $0.titled ? $0.label : own ?? $0.label }) ?? (unnamed ? own : nil) else { return }
        // A draft's "New Tab" is a placeholder: italic, muted, never a name.
        let placeholder = about == nil && own == nil && rowName?.placeholder == true && rowName?.titled == false
        if titleView.isPlaceholder != placeholder { titleView.isPlaceholder = placeholder; header.resize() }
        if title != label { title = label }
        if newTask == nil { setPlaceholder(placeholder || about != nil ? Strings.Composer.inputPlaceholder : Strings.Composer.reply(to: label)) }
        if titleView.text != label { titleView.text = label; header.resize() }
        if previewing, previewTitle.text != label {
            previewTitle.text = label
            previewPill.accessibilityLabel = label
            view.setNeedsLayout()
        }
    }

    /// In place of a conversation its server doesn't have
    /// (`ChatSnapshot.notFound`: an agent since gone, or one a push or a
    /// link made up): that it could not be loaded, over the server's own
    /// words. Made the first time there is one to say it of.
    private var missing: ChatPlaceholderView?

    private func showMissing() {
        guard chat.notFound, chat.items.isEmpty, !previewing else {
            missing?.isHidden = true
            return
        }
        let said = chat.error.flatMap { $0.isEmpty ? nil : $0 }
        let placeholder = missing ?? {
            let view = ChatPlaceholderView()
            view.isUserInteractionEnabled = false
            view.isAccessibilityElement = true
            view.accessibilityIdentifier = "chat-not-found"
            self.view.insertSubview(view, aboveSubview: ultra)
            missing = view
            return view
        }()
        placeholder.show(.notFound(said))
        placeholder.accessibilityLabel = [Strings.Chat.loadFailed, said].compactMap { $0 }.joined(separator: ". ")
        placeholder.isHidden = false
        view.setNeedsLayout()
    }

    /// An empty conversation beside something says what may be asked of it.
    private func showAbout() {
        guard let about, chat.items.isEmpty, chat.loaded, !chat.notFound else {
            aboutView?.isHidden = true
            return
        }
        let shown = aboutView ?? {
            let view = ChatAboutView()
            view.onPick = { [weak self] words in self?.ask(words) }
            self.view.insertSubview(view, aboveSubview: ultra)
            aboutView = view
            return view
        }()
        shown.show(about, enabled: mayWrite != false)
        shown.isHidden = false
        view.setNeedsLayout()
    }

    /// A suggestion, sent as if typed; what was being typed stays.
    private func ask(_ words: String) {
        guard mayWrite != false, !acceptingSend else { return }
        let typed = card.text
        guard typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            card.focus()
            return
        }
        Haptics.play(.pick)
        saying = words
        sendSaid()
    }

    private func applyIntro() {
        showIntro()
        if let intro { introView.configure(intro, settled: settled(chat)) }
        view.setNeedsLayout()
    }

    /// The intro shows with what is under it: not alone, where an empty
    /// conversation has it, while history is read or its rows are first
    /// planned. A send into an empty one keeps it up.
    private func showIntro() {
        introView.isHidden = intro == nil || reading(chat) || (!chat.items.isEmpty && !planShown)
    }

    /// A task its first message makes, which hasn't been sent yet: it has
    /// no detail to open.
    private var creating = false
    /// The task this conversation's first message makes, when it is one.
    private let newTask: NewTask?
    /// Words said into home's microphone for new work, sent as it opens.
    private var saying: String?
    /// The microphone in the composer (`RecordButton`).
    private let record = RecordButton(style: .composer)
    private let fold = FoldWatch()
    /// Where the recording under way writes into the composer, from the
    /// press to its result; nil otherwise, so what comes late or twice
    /// changes nothing.
    private var dictationPlace: DictationInsertion?
    /// The forward attached at the press. One that comes or goes since
    /// (`restoreForward`) was never said to go: the words wait as a draft.
    private var forwardWhenPressed: MessageForward?
    /// The message answered at the press, likewise.
    private var replyWhenPressed: AgentReply?
    /// The words were said in private: they never go to those the task was
    /// shared with since. One made private since has no new readers.
    private var privateWhenPressed = false
    /// Dictation is writing into the composer: that change is no edit.
    private var writingDictation = false
    /// The composer's placeholder before it said "Transcribing…".
    private var placeholderBeforeTranscribing: String?
    /// The recording under way goes to a transcription service: a cancel
    /// leaves the composer's text as it is now.
    private var dictationViaService = false
    /// The composer's pictures differ, when a service's words come back,
    /// from when the wait began: the words then come as a draft, even with
    /// Send Right Away, so nothing goes that wasn't said to go. Its text
    /// counts from the press (`dictated`). An edit undone meanwhile leaves
    /// nothing extra to send and doesn't count.
    private var picturesChangedWhileTranscribing = false
    private var attachmentsBeforeTranscribing: [AgentInputAttachmentPreview] = []
    /// Waits for it to be made, then names this screen after its row.
    private var made: Task<Void, Never>?

    /// A plan has been shown, if only an empty one.
    private var planShown = false

    /// History still being read: nothing shows yet, not the intro alone
    /// where an empty conversation has it, nor the computer's default model.
    /// New work has none to read.
    private func reading(_ chat: ChatSnapshot) -> Bool { !chat.loaded && !opensFocused }

    /// The intro's "say what it is" line is for work with nothing in it yet.
    private func settled(_ chat: ChatSnapshot) -> Bool { reading(chat) || !chat.items.isEmpty }

    private func apply(_ snapshot: ChatSnapshot) {
        // Never the whole transcript for an automation's, nor for one that
        // may be: it waits, as one still being read does, until that is known.
        kind?.hear(snapshot)
        guard shows(snapshot) else { return }
        automaton?.showLog(snapshot.log)
        // A new measurement alone, as each turn streams: nothing shows it.
        var measured = chat
        measured.context = snapshot.context
        if snapshot.context != chat.context, measured == snapshot {
            chat = snapshot
            return
        }
        if belongsBeside(snapshot) {
            chat = snapshot
            return
        }
        uncover()
        if snapshot.loaded, viewIfLoaded?.window != nil { shownPlain = true }
        let wasSettled = settled(chat)
        let modeChanged = chat.mode != snapshot.mode
        chat = snapshot
        if modeChanged { reconcileMode() }
        updateToolScreens()
        applyTitle()
        if picked == snapshot.mode { picked = nil }
        media.register(snapshot.items)
        if snapshot.draftArrivals != draftArrivals {
            draftArrivals = snapshot.draftArrivals
            // Typed here since, on its way to the conversation: that stands.
            if snapshot.draftUpdatedAt >= lastDraftEdit { showDraft(snapshot.draft) }
        }
        if snapshot.localDraftLoaded { showPrefill() }
        nameChannels()
        sayForwardRefused()
        var wanted: [String] = []
        for item in snapshot.items where item.revision == 0 || proposalsLooked[item.id] != item.revision {
            proposalsLooked[item.id] = item.revision
            wanted += item.proposalIds
        }
        proposals.want(wanted)
        updateHeaderStatus()
        if wasSettled != settled(snapshot), let intro { introView.configure(intro, settled: settled(snapshot)) }
        showIntro()
        showMissing()
        showAbout()
        if !snapshot.items.isEmpty { dismissNewWorkPanel() }
        updatePrimary()
        updateChips()
        updateSlash()
        followPages()
        replan()
        view.setNeedsLayout()
    }

    /// The conversation of a task with content (`ServerDocument`) opens
    /// that instead, however it was opened, with this in its sidebar
    /// (`ServerDocumentScreens.replace`): at once where it already had it,
    /// and live where it was made one while it was open here.
    @discardableResult
    private func belongsBeside(_ snapshot: ChatSnapshot) -> Bool {
        guard about == nil, !previewing, !creating, snapshot.about?.id == media.agentId, let ref = session.home.shows(snapshot.about) else { return false }
        // On a phone, or wherever a sidebar has no room, this screen is that
        // conversation already: the content goes under it, and nothing here
        // is touched, not the keyboard nor what is being written.
        if shownPlain, appeared, view.window != nil, transitionCoordinator == nil,
           ServerDocumentScreens.put(ref, under: self, session: session) { return false }
        // What only this screen holds is not left behind: it goes on as the
        // conversation it is until that is sent, or put away.
        guard !holdsBack else {
            uncover()
            waitToSwitch()
            return false
        }
        if !shownPlain, cover == nil {
            let cover = UIView(frame: view.bounds)
            cover.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            cover.backgroundColor = view.backgroundColor
            view.addSubview(cover)
            self.cover = cover
        }
        guard appeared, view.window != nil, navigationController?.topViewController === self, transitionCoordinator == nil else {
            waitToSwitch()
            return !shownPlain
        }
        var opening: ServerDocumentPage.Opening?
        let words = Mentions.markdown(card.text, links: mentionLinks)
        if shownPlain || focusMessageId != nil || !words.isEmpty {
            opening = .init(messageId: focusMessageId, draft: words.isEmpty ? nil : Draft(text: words, updatedAt: lastDraftEdit, synced: false), typing: card.isTextFocused)
        }
        ServerDocumentScreens.replace(self, with: ref, opening, session: session)
        return true
    }

    /// Pictures waiting to be sent, a message on its way or being spoken,
    /// words not yet put in, or something open over the conversation.
    private var holdsBack: Bool {
        !pictures.images.isEmpty || acceptingSend || card.isDictating || dictationPlace != nil || saying != nil || (prefill != nil && !prefilled) || presentedViewController != nil
    }

    private func uncover() {
        cover?.removeFromSuperview()
        cover = nil
    }

    private func waitToSwitch() {
        guard !switchWaits else { return }
        switchWaits = true
        Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(400))
            guard let self else { return }
            switchWaits = false
            // Out of sight, it is looked at again as it comes back.
            guard viewIfLoaded?.window != nil else { return }
            belongsBeside(chat)
        }
    }

    // MARK: Model

    /// What the next message goes with: the conversation's, else what the
    /// person's new sessions start on.
    private var mode: AgentWire.Mode? {
        picked ?? chat.mode ?? session.newWorkMode
    }
    /// A pick made here, until the conversation's own mode says it back.
    private var picked: AgentWire.Mode?
    /// The "+" menu and what it opens, as the legacy chat's composer has them.
    private lazy var attach: AttachMenuPresenter = {
        let presenter = AttachMenuPresenter(pictures: pictures, composer: .init(
            textView: { [weak self] in self?.card.textView },
            focus: { [weak self] in self?.card.focus() },
            addControl: { [weak self] in self?.card.addControl }
        ))
        presenter.onSettled = { [weak self] added, keyboardWasUp in self?.settleFocus(added: added, keyboardWasUp: keyboardWasUp) }
        return presenter
    }()
    /// The model or effort list while it is open.
    private(set) var picker: PickerPresenter?
    /// On Happy Cloud, the account this chat runs on, as last read.
    private var cloudAccount: CloudChatAccount?
    /// The permission modes for the detail over this screen, a pick going
    /// the way the header's More menu sent it (`choose`); nil until the
    /// catalog is in.
    var permissionChoice: PermissionModeChoice? {
        guard let menus else { return nil }
        return PermissionModeChoice(menu: ModelPickers.permissionMenu(menus)) { [weak self] key in self?.choose(key) }
    }

    private var menus: ModelMenus? {
        session.models.catalog.flatMap { catalog in mode.map { ModelMenus(catalog: catalog, selection: $0) } }
    }

    private func updateChips() {
        if isReduced || (reading(chat) && picked == nil) {
            card.configuration.model = nil
            card.configuration.effort = nil
        } else {
            ModelPickers.configure(card, menus: menus, usage: session.models.usage)
            picker?.pools = session.models.pools
            picker?.update(menus: menus, usage: session.models.usage)
        }
    }

    /// The "+" menu over `host`: new work for a picture opens it over this
    /// screen as the screen comes in. As Telegram's attachment menu, it
    /// takes the keyboard down while it is up; the draft and what already
    /// waits in the composer stay. What it adds waits in the composer,
    /// which then takes the keyboard, as does closing it with nothing.
    func presentAttach(from host: UIViewController) {
        guard attach.sheet == nil else { return }
        if session.models.catalog == nil { session.models.load() }
        attach.present(from: host)
    }

    /// The mode the next message runs with, by its name.
    private var permissionName: String {
        Strings.permissionName(mode?.permissionMode ?? session.models.catalog?.defaultPermissionMode ?? "auto")
    }

    /// What the "+" sheet started is over: the keyboard comes up if it was
    /// up before, or, for new work opened on the sheet, once something is
    /// in it. Either way it is owed no longer.
    private func settleFocus(added: Bool, keyboardWasUp: Bool) {
        let focuses = keyboardWasUp || (added && focusesAfterPick)
        focusesAfterPick = false
        guard focuses, view.window != nil else { return }
        card.focus()
    }

    /// Both the catalog and a restored draft can arrive last. Keep the next
    /// send aligned with the effort shown on the chip in either order.
    private func reconcileMode() {
        guard let catalog = session.models.catalog, let mode else { return }
        var next = catalog.reconcileEffort(mode)
        if picked != nil || (opensFocused && chat.items.isEmpty) { next = catalog.reconcileSpeed(next) }
        guard next != mode else { return }
        picked = next
        let conversation = conversation
        Task { await conversation.setMode(next) }
    }

    /// A pick from the model control or the "+" sheet's permission.
    private func choose(_ key: String) {
        let conversation = conversation
        ModelPickers.choose(key, state: session.models, mode: mode) { [weak self] next in
            // Held here at once, so the chips read it before the conversation says so.
            self?.picked = next
            self?.updateChips()
            // A failure card offers to continue on what was picked.
            self?.replan()
            Task { await conversation.setMode(next) }
        }
    }

    /// The transcript's width: the screen less the safe area's sides
    /// (`ChatScreenLayout.list`), which its rows are planned at.
    private var transcriptWidth: CGFloat {
        ChatScreenLayout.transcript(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets)).width
    }

    private var planKey: ChatPlanner.Key {
        var key = ChatPlanner.Key(width: transcriptWidth, maxContentWidth: ContentWidth.maxWidth, environment: traitCollection.textEnvironment, references: subagentReferences, subagentTitles: chat.subagentTitles)
        key.server = session.server
        key.agentId = media.agentId
        // Only a failure card reads the composer's model; without one the
        // key stays the warm chat's, so its rows planned ahead are taken.
        if chat.items.contains(where: { if case .failure = $0.role { true } else { false } }) {
            key.switchTarget = switchTarget
            key.actionable = mayWrite == true
            key.modelNames = Dictionary((session.models.catalog?.models ?? []).map { ($0.id, $0.name) }, uniquingKeysWith: { first, _ in first })
        }
        // Likewise only a configuration change names the computer's models.
        if chat.items.contains(where: { if case .configuration = $0.role { true } else { false } }) {
            key.catalog = session.models.catalog
        }
        key.people = teammates
        key.bubbles = bubbles
        if bubbles { key.agentFace = session.agentFace(media.agentId) }
        key.author = kind?.kind.automaton?.author
        return key
    }

    /// The screen's ground: with Always use bubbles, every message is a
    /// bubble, so they lie on the channels' wallpaper, whose ground the
    /// header's and the composer's edges fade into, as a channel's do.
    private func showGround() {
        // A preview's card fades out into the plain ground (`PreviewFadeView`).
        let papered = bubbles && !previewing
        let ground = UIColor(papered ? Palette.channelGround : Palette.surface)
        view.backgroundColor = ground
        wallpaper.isHidden = !papered
        transcriptHeaderScrim.ground = ground
        composerScrim.ground = ground
    }

    /// On a team's computer, the people whose messages are another
    /// member's: each drawn as desktop draws it, at the left under their
    /// name and beside their face. Nil when every message is the
    /// reader's own (or outside a team), so the key stays the warm chat's.
    private var teammates: ChatPeople? {
        guard let me = session.home.userId else { return nil }
        var others: Set<String> = []
        for item in chat.items where item.role == .user {
            if let author = item.author, author != me { others.insert(author) }
        }
        // Those whose words were forwarded here are only named.
        let origins = chat.items.compactMap(\.forwarded)
        let answers = chat.items.compactMap { $0.replyTo?.author }
        guard !others.isEmpty || !origins.isEmpty || !answers.isEmpty else { return nil }
        let people = session.viewerPeople
        let quoted = Set(origins.map(\.author)).union(answers)
        people.want(Array(others.union(quoted)))
        var names: [String: String] = [:]
        var marks: [String: Row.Mark] = [:]
        for id in others {
            let user = people.user(id)
            if let name = user?.name { names[id] = name }
            marks[id] = ChannelChat.mark(id, photo: user?.photo?.thumbhash, has: user?.photo != nil)
        }
        for id in quoted { if let name = people.user(id)?.name { names[id] = name } }
        return ChatPeople(me: me, names: names, marks: marks, showsAuthors: !others.isEmpty, channels: channelNames)
    }

    /// The names of the public channels messages were forwarded here from,
    /// read once one shows.
    private func nameChannels() {
        let wanted = Set(chat.items.compactMap { $0.forwarded?.channelId }).subtracting(channelsLooked)
        guard !wanted.isEmpty else { return }
        channelsLooked.formUnion(wanted)
        let messaging = session.engine.messaging
        Task { [weak self] in
            let known = await messaging.current.channels.filter { wanted.contains($0.id) }.compactMap { joined in joined.channel.name.map { (joined.id, $0) } }
            guard let self, !known.isEmpty else { return }
            channelNames.merge(known) { _, last in last }
            replan()
        }
    }

    /// The composer's model, named as its picker names it.
    private var switchTarget: ChatPlanner.SwitchTarget? {
        guard let mode else { return nil }
        return ChatPlanner.SwitchTarget(mode: mode, label: session.models.catalog?.model(mode)?.name ?? mode.modelId)
    }

    /// A failure card's action: the turn again, or continued on the
    /// composer's model. What went wrong doing it is said, not swallowed.
    private func resolveFailure(_ failure: Failure) {
        guard mayWrite == true, let action = ChatPlanner.action(failure, target: switchTarget) else { return }
        let conversation = conversation
        let mode: AgentWire.Mode? = if case .switchTo(let target) = action { target.mode } else { nil }
        Analytics.shared.failureActionClicked(failure, switchingModel: mode != nil)
        Task { [weak self] in
            do { try await conversation.resolveFailure(failure.messageId, switchTo: mode) }
            catch {
                let alert = UIAlertController(title: Strings.Common.error, message: Store.describe(error), preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default))
                self?.present(alert, animated: true)
            }
        }
    }

    /// The conversation as the transcript shows it: each run of tool calls
    /// one line under Group tool calls, each finished turn folded unless
    /// opened, a waiting question with what is ticked.
    private var shownItems: [ChatItem] {
        var items = chat.items
        // A docked question is answered on the card, not in the transcript.
        if let docked = dockedQuestion { items.removeAll { $0.id == docked.ask.question.id } }
        if !picks.isEmpty {
            for index in items.indices {
                guard case .question(var ask) = items[index].role, let picked = picks[ask.question.id] else { continue }
                ask.picked = picked
                items[index].role = .question(ask)
            }
        }
        if !previewing, session.forms.isOn { items = Self.recording(items, forms: session.forms, agentId: media.agentId) }
        var shown = TurnFold.shown(items, working: chat.working, queued: chat.queued, grouped: groupsToolCalls, expanded: expandedTurns, memory: &sections, spaces: references.servesSpaces)
        if let receipts {
            let me = session.home.userId
            for index in shown.indices {
                let item = shown[index]
                guard case .user = item.role, item.author == nil || item.author == me, !AgentWire.Message.isLocal(item.id),
                      item.delivery == .sent || item.delivery == .pending else { continue }
                shown[index].receipt = receipts.receipt(String(item.id.prefix { $0 != "/" }))
            }
        }
        return shown
    }

    /// The question waiting on the person, with what is ticked.
    private var waitingQuestion: ChatItem.Ask? {
        for item in chat.items.reversed() {
            guard case .question(var ask) = item.role, ask.phase != .answered else { continue }
            ask.picked = picks[ask.question.id] ?? [:]
            return ask
        }
        return nil
    }

    /// The waiting question when one tap answers it: one prompt, one tick,
    /// a few options. It shows on the composer's card instead of the transcript.
    private var dockedQuestion: (ask: ChatItem.Ask, kind: QuestionDockLayout.Buttons)? {
        guard !previewing, mayWrite != false, trayForms.isEmpty, let ask = waitingQuestion, let prompt = ask.question.questions.first,
              let kind = QuestionDockLayout.buttons(prompts: ask.question.questions.count, multiSelect: prompt.multiSelect ?? false, options: prompt.options?.count ?? 0)
        else { return nil }
        return (ask, kind)
    }

    /// The forms waiting here, in tray order; none in a preview.
    private var trayForms: [FormRequest] {
        previewing ? [] : session.forms.pending(agentId: media.agentId)
    }

    /// With GenUI Forms on, `items` with their forms' records: a tool call
    /// that raised one (`formRef`) is its one-line record in place of its
    /// card, from the form as the inbox last heard it (who answered, when,
    /// where) or else from what the call says; none while it waits, when
    /// it is the tray's. A form resolved here that no call shown raised is
    /// a record of its own, where it was resolved.
    static func recording(_ items: [ChatItem], forms: FormInbox, agentId: String) -> [ChatItem] {
        var raised = Set<String>()
        var recorded: [ChatItem] = []
        for item in items {
            guard case .tool(let tool) = item.role, let ref = tool.presentation?.formRef else {
                recorded.append(item)
                continue
            }
            raised.insert(ref.formId)
            let form = forms.form(ref.formId, agentId: agentId)
            let record = form.map { $0.isPending ? nil : FormRecord($0) } ?? FormRecord(ref, at: item.time ?? 0)
            guard let record else { continue }
            var row = item
            row.role = .formRecord(record)
            row.pieces = []
            recorded.append(row)
        }
        let others = forms.all(agentId: agentId).filter { !raised.contains($0.id) }.compactMap { form in
            FormRecord(form).map { ChatItem(id: "form:\($0.formId)", role: .formRecord($0), pieces: [], delivery: .sent, time: $0.at) }
        }
        return placing(others, in: recorded)
    }

    /// `records` among `items` by when each was resolved.
    static func placing(_ records: [ChatItem], in items: [ChatItem]) -> [ChatItem] {
        var items = items
        for record in records.sorted(by: { ($0.time ?? 0) < ($1.time ?? 0) }) {
            let index = items.firstIndex { ($0.time ?? 0) > (record.time ?? 0) } ?? items.endIndex
            items.insert(record, at: index)
        }
        return items
    }

    /// The inbox changed: the tray and the transcript's records follow.
    private func formsChanged() {
        let forms = trayForms
        formTray.show(forms)
        updateDock()
        view.setNeedsLayout()
        replan()
    }

    /// The tray is laid out (`trayShown`), and comes in or goes on its way.
    private var trayShown = false
    private var placesTrayNow = false
    private var trayMovePending = false

    /// The tray's height or its forms changed: the screen follows on the
    /// next turn of the run loop, once, however many said so.
    private func trayChanged() {
        guard !trayMovePending else { return }
        trayMovePending = true
        DispatchQueue.main.async { [weak self] in
            self?.trayMovePending = false
            self?.moveTray()
        }
    }

    /// The tray comes in (rising and fading in), goes (sinking and fading
    /// out) or takes its new height, on UIKit's spring; the transcript's
    /// foot moves on the same curve (`FormMotion`), so its rows go with
    /// the tray's top. With Reduce Motion: a short fade, nothing travels.
    private func moveTray() {
        let shown = !formTray.forms.isEmpty
        let appearing = shown && !trayShown
        let leaving = !shown && trayShown
        trayShown = shown
        guard isViewLoaded, view.window != nil, !previewing else {
            formTray.isHidden = !shown
            view.setNeedsLayout()
            return
        }
        let calm = UIAccessibility.isReduceMotionEnabled
        if appearing {
            formTray.isHidden = false
            formTray.alpha = 0
            formTray.transform = calm ? .identity : CGAffineTransform(translationX: 0, y: FormMotion.rise)
        }
        let list = ultra.list
        let held = list.isTracking || list.isDragging || list.isDecelerating
        insetMotion = ChatUltraKeyboard.Change(transition: calm ? .easeInOut(FormMotion.calm) : FormMotion.list, compensates: !held)
        placesTrayNow = appearing
        defer { insetMotion = nil; placesTrayNow = false }
        let changes = {
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
            if appearing {
                self.formTray.alpha = 1
                self.formTray.transform = .identity
            }
            if leaving {
                self.formTray.alpha = 0
                if !calm { self.formTray.transform = CGAffineTransform(translationX: 0, y: FormMotion.rise / 2) }
            }
        }
        let done: (Bool) -> Void = { _ in
            guard !self.trayShown else { return }
            self.formTray.isHidden = true
            self.formTray.alpha = 1
            self.formTray.transform = .identity
        }
        if calm { UIView.animate(withDuration: FormMotion.calm, delay: 0, options: [.beginFromCurrentState], animations: changes, completion: done) }
        else { UIView.animate(springDuration: FormMotion.spring, bounce: 0, initialSpringVelocity: 0, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction], animations: changes, completion: done) }
    }

    /// `frame`, through the view's bounds and centre, which hold while it
    /// is transformed.
    private func place(_ view: UIView, _ frame: CGRect) {
        let frame = PixelGrid.snap(frame, scale: max(1, traitCollection.displayScale))
        let bounds = CGRect(origin: view.bounds.origin, size: frame.size)
        let center = CGPoint(x: frame.midX, y: frame.midY)
        let apply = {
            if view.bounds != bounds { view.bounds = bounds }
            if view.center != center { view.center = center }
        }
        // A new width (the screen's first layouts, a turn) is taken at
        // once; only the height and the place spring.
        if abs(view.bounds.width - bounds.width) > 0.5 { UIView.performWithoutAnimation(apply) } else { apply() }
    }

    /// For the harness: the tray's page `index`, counted from 1.
    func pageFormsForHarness(_ index: Int) {
        formTray.turn(to: index)
        view.setNeedsLayout()
    }

    /// For the harness: the tray's form answered, as a tap would.
    func answerFormForHarness() { formTray.answerForHarness() }
    func showFormChangesForHarness() { formTray.showChangesForHarness() }
    func turnFormsForHarness(_ by: Int) { formTray.turnForHarness(by) }
    func scrollFormForHarness() { formTray.scrollForHarness() }
    func focusFormFieldForHarness() { formTray.focusFieldForHarness() }

    /// Sends a form's answer from the tray.
    private func answerForm(_ form: FormRequest, action: String, values: [String: JSONValue], secret: String?) async -> FormReply {
        await session.forms.answer(form, FormAnswer(action: action, values: values, secret: secret, device: FormDevice.current))
    }

    /// Shows the docked question as it now stands, laying the screen out
    /// again when it comes, goes or changes size.
    private func updateDock() {
        let docked = dockedQuestion
        if let docked { questionDock.show(docked.ask, kind: docked.kind) }
        let height = docked.map { _ in questionDock.layout(width: card.bounds.width).size.height }
        if questionDock.isHidden != (docked == nil) || (height != nil && height != questionDock.bounds.height) {
            questionDock.isHidden = docked == nil
            view.setNeedsLayout()
        }
    }

    /// The docked question's option `index` tapped: ticked and sent.
    private func answerDocked(_ index: Int) {
        guard let ask = dockedQuestion?.ask, let prompt = ask.question.questions.first else { return }
        pick(questionId: ask.question.id, promptId: prompt.id, option: index)
        Haptics.play(.send)
        submit(questionId: ask.question.id)
    }

    /// The harness's `-openTraces`: a finished turn already open on its
    /// work when the chat first shows, as "View traces" leaves it.
    func openTurnForHarness(_ turn: String) { expandedTurns.insert(turn) }

    /// Opens a finished turn on its work, or folds it again, the rows the
    /// reader is looking at staying where they are.
    private func toggleTurn(_ turn: String) {
        if expandedTurns.remove(turn) == nil { expandedTurns.insert(turn) }
        followsNewest = false
        ultra.holdPlace()
        foldMoved = true
        replan()
    }

    /// Ticks or unticks an option of the waiting question.
    private func pick(questionId: String, promptId: String, option: Int) {
        guard let ask = waitingQuestion, ask.question.id == questionId, ask.phase != .submitting,
              let options = ask.question.questions.first(where: { $0.id == promptId })?.options, options.indices.contains(option) else { return }
        let label = options[option].label
        UISelectionFeedbackGenerator().selectionChanged()
        picks[questionId] = ask.picking(label, in: promptId)
        replan()
    }

    /// Sends what is ticked; the answer stands once the computer takes it.
    private func submit(questionId: String) {
        guard let ask = waitingQuestion, ask.question.id == questionId, ask.complete else { return }
        let conversation = conversation
        Task { await conversation.answer(ask.picked) }
    }

    /// The width changed (a rotation, the sidebar, a window drag): the rows
    /// near the screen are planned again at the new width while the main
    /// thread waits, within UltraView's in-place time limit, so the frame
    /// that shows the new width shows them at it. The rest follow with the
    /// whole transcript's plans, which take these.
    private func planInPlace() {
        let width = transcriptWidth
        guard let planned, width > 0, abs(planned.key.width - width) > 0.5 else { return }
        let ids = ultra.planIDsNearScreen
        guard !ids.isEmpty else { return }
        let started = CACurrentMediaTime()
        let plans = planner.plansInPlace(ids, width: width, until: .now() + ultra.list.inPlaceResizeTimeLimit)
        ultra.showInPlace(plans)
        inPlaceMilliseconds = (CACurrentMediaTime() - started) * 1000
        inPlaceRows = plans.count
    }

    /// The last width change's wait for the rows near the screen, for the
    /// tests: main-thread milliseconds, and the rows planned in time.
    private(set) var inPlaceMilliseconds: Double = 0
    private(set) var inPlaceRows = 0

    /// Plans the rows off the main thread, then shows them in one frame.
    private func replan() {
        var key = planKey
        // Nothing is planned from history not yet read.
        guard key.width > 0, !reading(chat) else { return }
        agentFace = key.agentFace
        // Ticks outlive only the question they were for.
        if !picks.isEmpty {
            let waiting = waitingQuestion?.question.id
            picks = picks.filter { $0.key == waiting }
        }
        updateDock()
        let items = shownItems
        noteOwnMessages(items)
        // A turn that just ended folds its work away in place.
        if let before = planned?.items {
            let ended = Set(before.compactMap { if case .turnEnd = $0.role { $0.id } else { nil } })
            let newest = items.last { $0.turn != nil }?.turn
            if items.contains(where: { if case .turnEnd = $0.role { !ended.contains($0.id) && $0.turn == newest } else { false } }) { foldMoved = true }
        }
        // Only words not looked through yet, as of what references read as
        // now: a long conversation isn't read again on every layout pass.
        var settled = references
        settled.busy = []
        if scanned.references != settled { scanned = Scanned(references: settled) }
        // A row is looked into once per making of it (`ChatItem.revision`):
        // its words aren't joined and compared again on every word that
        // lands in another row.
        var changed: [ChatItem] = []
        for item in items where item.revision == 0 || scanned.revisions[item.id] != item.revision {
            scanned.revisions[item.id] = item.revision
            changed.append(item)
        }
        var fresh: [ChatItem] = []
        for item in changed {
            let text = item.text
            guard scanned.texts[item.id] != text else { continue }
            scanned.texts[item.id] = text
            fresh.append(item)
        }
        // The agents they link, whose work their links show.
        // Share links count only as addressed to this computer, as `subagentReferences` knows it.
        let known = subagentReferences
        let linked = linkedAgents.union(fresh.flatMap { known.agents(in: $0.text) })
        if linked != linkedAgents {
            linkedAgents = linked
            key = planKey
        }
        // A person's message's first web link, whose card is read once it is near the screen.
        if session.client.signsIn {
            for item in fresh where item.role == .user {
                scanned.links[item.id] = item.deleted ? nil : LinkPreview.url(in: item.text, happy: known.happyPreviews)
            }
        }
        // Artifacts the messages name are read for their titles, once each.
        let unread = fresh.flatMap { references.unread(in: $0.text) }
        if !unread.isEmpty {
            let store = session.store
            Task { await store.readArtifacts(unread) }
        }
        // An artifact a call shows is read for its card's picture, and for
        // whether it is an app, whose card opens it full screen.
        for piece in changed.lazy.flatMap(\.pieces) {
            if case .artifact(let artifact) = piece { scanned.pages.insert(artifact.id) }
        }
        let pages = scanned.pages.filter { references.artifacts[$0] == nil }
        if !pages.isEmpty {
            let store = session.store
            Task { await store.readArtifacts(Array(pages)) }
        }
        // So are the names of the people they mention.
        let people = fresh.flatMap { references.unknownUsers(in: $0.text) }
        if !people.isEmpty {
            let store = session.store
            Task { await store.readUsers(people) }
        }
        // And the agents they name, or were forwarded from, that the lists don't hold.
        let agents = fresh.flatMap { known.unreadAgents(in: $0.text) } + references.unreadAgents(of: items.compactMap { $0.forwarded?.origin })
        if !agents.isEmpty {
            let store = session.store
            Task { await store.readAgents(agents) }
        }
        let copiedId = copied?.id
        let shown = proposals.shown
        let widgetsHeld = widgetsHeld
        let shownWidgets = Dictionary(items.flatMap(\.widgetIds).map { ($0, WidgetShown.of($0, in: widgetsHeld)) }, uniquingKeysWith: { first, _ in first })
        let opened = opened
        let queued = Set(items.suffix(chat.queued).map(\.id))
        if let planned, planned.items == items, planned.key == key, planned.copied == copiedId, planned.opened == opened, planned.proposals == shown, planned.widgets == shownWidgets {
            // Only where the steering stands moved: the rows are the same.
            if planned.queued != queued, planning == nil {
                self.planned?.queued = queued
                plansQueued = queued
                view.setNeedsLayout()
            } else {
                self.planned?.queued = queued
            }
            return
        }
        planned = (items, key, copiedId, opened, shown, shownWidgets, queued)
        planning?.cancel()
        // Rows as they stand untouched are shared with the warm chat: taken
        // from it as it laid them out ahead, and left with it for the next open.
        let untouched = !previewing && copiedId == nil && opened.isEmpty && shown.isEmpty && shownWidgets.isEmpty && expandedTurns.isEmpty && picks.isEmpty
        if untouched, let ahead = warm?.chat.plans(for: items, key: key) {
            planning = nil
            shownProposals = shown
            plansQueued = queued
            return show(ahead)
        }
        let planner = planner
        let warmChat = untouched ? warm?.chat : nil
        planning = Task { [weak self] in
            let plans = await planner.plans(items, key: key, copied: copiedId, opened: opened, proposals: shown, widgets: shownWidgets)
            guard !Task.isCancelled, let self else { return }
            self.planning = nil
            warmChat?.keep(plans, items: items, key: key)
            self.shownProposals = shown
            // The latest word on it, which may have moved while these were planned.
            self.plansQueued = self.planned?.queued ?? queued
            self.show(plans)
        }
    }

    private func show(_ plans: [ChatRowPlan]) {
        #if DEBUG || HAPPY_FIXTURES
        GymFrameMeter.noteApply(rows: plans.count, changed: plans.filter { plan in plansById[plan.id].map { $0 !== plan } ?? false }.count)
        #endif
        self.plans = plans
        plansById = Dictionary(plans.map { ($0.id, $0) }, uniquingKeysWith: { $1 })
        planShown = true
        showIntro()
        layoutTranscript()
        timeShown()
        if drawn, let shown = onDrawn { onDrawn = nil; shown() }
        readLinkPreviews()
    }

    /// The cards of the web links in people's messages near the screen are
    /// read (desktop reads a screen's worth either side as well), never a
    /// whole long conversation's at once.
    private func readLinkPreviews() {
        guard !scanned.links.isEmpty else { return }
        let now = Date()
        var urls: [String] = []
        for id in ultra.planIDsNearScreen {
            guard let url = scanned.links[id] else { continue }
            if let asked = linksAsked[url], now.timeIntervalSince(asked) < LinkPreviewCache.retryAfter { continue }
            linksAsked[url] = now
            urls.append(url)
        }
        guard !urls.isEmpty else { return }
        let store = session.store
        Task { await store.readLinkPreviews(urls) }
    }

    /// `row` shows `plan`, and reads as it.
    private func configure(_ row: ChatPlanView, _ plan: ChatRowPlan) {
        // The same plan, with no cards that may have moved: as it was.
        if row.plan === plan, plan.proposals.isEmpty, rowCards[plan.id] == nil { return }
        row.apply(plan)
        row.accessibilityLabel = plan.accessibilityLabel
        // A long message reads whole; it opens or closes by an action.
        let id = plan.id
        var hosted = Set<String>()
        for (artifactId, layout, frame) in plan.proposals {
            guard let shown = shownProposals[artifactId] else { continue }
            let key = "\(plan.id)#\(artifactId)"
            hosted.insert(key)
            let card = proposalViews[key] ?? makeProposal(artifactId, key: key)
            if card.superview !== row { row.addSubview(card) }
            card.setLayoutFrame(frame)
            card.apply(shown, layout: layout)
        }
        for key in (rowCards[id] ?? []).subtracting(hosted) {
            proposalViews.removeValue(forKey: key)?.removeFromSuperview()
        }
        rowCards[id] = hosted.isEmpty ? nil : hosted
        reads(row, plan)
    }

    /// What VoiceOver reads of `row`: what of it is a view now, a tall
    /// row's chunks near the screen included. Its cards stay over its chunks.
    private func reads(_ row: ChatPlanView, _ plan: ChatRowPlan) {
        let id = plan.id
        #if DEBUG || HAPPY_FIXTURES
        let evidence = ProcessInfo.processInfo.environment["HAPPY_CHAT_PROBE"] == nil ? nil : "id=\(id),alpha=\(plan.alpha)"
        row.accessibilityValue = evidence
        #endif
        let toggles = plan.toggles.map { name in
            [UIAccessibilityCustomAction(name: name) { [weak self] _ in self?.toggle(id); return true }]
        }
        // A long press's actions: Copy, and Select Text on its own screen.
        let pack = packItem(plan).map { item in [UIAccessibilityCustomAction(name: item.title) { _ in item.run(); return true }] } ?? []
        let selects = plan.selection.flatMap { $0.hasWords ? $0 : nil }.map { selection in
            [
                UIAccessibilityCustomAction(name: Strings.Chat.copy) { _ in UIPasteboard.general.string = selection.whole; return true },
                UIAccessibilityCustomAction(name: Strings.TextSelection.title) { [weak self] _ in
                    self?.navigationController?.pushViewController(TextSelectionViewController(text: selection.whole), animated: true)
                    return true
                },
            ]
        }
        let answer = replyItem(forPlan: id).map { item in
            [UIAccessibilityCustomAction(name: item.title) { [weak self] _ in
                guard let action = self?.replyItem(forPlan: id) else { return false }
                action.run()
                return true
            }]
        } ?? []
        row.accessibilityCustomActions = (toggles ?? []) + answer + pack + (selects ?? [])
        let cardsHosted: [UIView] = plan.proposals.compactMap { proposalViews["\(id)#\($0.artifactId)"] }.filter { $0.superview === row }
        for card in cardsHosted { row.bringSubviewToFront(card) }
        // A row with media reads as its message, then each picture or
        // recording on its own, and each card as what it opens.
        let cards = plan.hits.sorted { $0.frame.minY < $1.frame.minY }.compactMap { hit -> UIAccessibilityElement? in
            guard let label = self.cardLabel(hit.action) else { return nil }
            let card = UIAccessibilityElement(accessibilityContainer: row)
            card.accessibilityLabel = label
            card.accessibilityTraits = .button
            card.accessibilityIdentifier = "card"
            card.accessibilityFrameInContainerSpace = hit.frame
            return card
        }
        let media: [Any] = (row.mediaViews as [Any]) + (cards as [Any]) + (cardsHosted as [Any])
        row.isAccessibilityElement = media.isEmpty
        if media.isEmpty {
            row.accessibilityElements = nil
        } else if let label = plan.accessibilityLabel, !label.isEmpty {
            // The message covers its words, never its media.
            let message = UIAccessibilityElement(accessibilityContainer: row)
            message.accessibilityLabel = label
            message.accessibilityIdentifier = "message"
            #if DEBUG || HAPPY_FIXTURES
            message.accessibilityValue = evidence
            #endif
            message.accessibilityCustomActions = (toggles ?? []) + answer
            message.accessibilityFrameInContainerSpace = plan.items.reduce(CGRect.null) { frame, item in
                item.wordsFrame.map { frame.union($0) } ?? frame
            }
            row.accessibilityElements = [message] + media
        } else {
            row.accessibilityElements = media
        }
    }

    private func makeProposal(_ artifactId: String, key: String) -> SidebarProposalView {
        let card = SidebarProposalView(images: session.images)
        proposalViews[key] = card
        // A preview is only looked at: nothing in it is decided from there.
        if previewing { return card }
        card.answerable = session.gate.allows(.contentWrite)
        let proposals = proposals
        card.onAccept = { proposals.accept(artifactId) }
        card.onDecline = { proposals.decline(artifactId) }
        card.onTurn = { [weak self] rowId in
            // The section opens under the finger, not pulled up to the newest row.
            self?.followsNewest = false
            self?.ultra.holdPlace()
            Haptics.play(.fold)
            proposals.turn(artifactId, rowId: rowId)
        }
        return card
    }

    /// The header's grey line: what the agent is at, in a word, while it is.
    private func updateHeaderStatus() {
        // Updating only until this chat's history read lands, whatever home is at.
        let state = LinkState.chat(home: headerState, historyRead: chat.synced || chat.notFound || (!session.isCloud && chat.error != nil))
        // Another person typing is said while the agent is at nothing.
        let typers = state == .online && chat.loaded && chat.activity == nil ? typing?.words : nil
        header.status = typers ?? Strings.HeaderStatus.text(state, activity: chat.activity, loaded: chat.loaded)
        // The link on its way, or the chat still catching up: said with
        // the spinner, as home's title says it.
        header.statusSpins = Strings.HeaderStatus.spins(state) || (state == .online && !chat.loaded)
        // "Thinking" and "Working" sweep while the working line's loader
        // runs; a question or a wait is said still.
        header.statusShimmers = state == .online && chat.loaded && ChatJumpButton.spins(chat.activity)
    }

    // MARK: Layout

    /// The system's controls came to a side, or left it: the pinned bar's column follows.
    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        if wallpaper.frame != view.bounds { wallpaper.frame = view.bounds }
        if previewing { return layoutPreview() }
        placed()
        placeUnavailable(unavailable)
        planInPlace()
        replan()
        if firstFrame == nil {
            firstFrame = drawn
            // The UI tests find the transcript by this.
            ultra.list.accessibilityIdentifier = "transcript"
        }
        timeShown()
        if drawn, let shown = onDrawn { onDrawn = nil; shown() }
        header.maxWidth = ChatTitleLayout.maxWidth(barWidth: transcriptWidth)
        // From where the keyboard rests, not the finger dragging it: the
        // card keeps its shape through a drag and changes once it settles.
        if ultraKeyboard?.followsGuide == true, keyboardTop < view.bounds.maxY {
            keyboardTop = keyboardTracker.frame.minY
        }
        let short = compacts
        let compact = compactCard(short: short)
        card.configuration.compact = compact
        let guideTop = keyboardTracker.frame.minY
        ultraKeyboard?.prepareLayout(guideTop: guideTop)
        let screen = ChatScreenLayout(
            size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets),
            // The list's keyboard, while the screen is shown: where it put
            // the keyboard, or the guide under the system's own dismissal.
            keyboardTop: ultraKeyboard.flatMap { $0.isActive ? $0.keyboardTop(guideTop: guideTop) : nil }
                ?? (fingerOnKeyboard ? guideTop : keyboardTop),
            maxContentWidth: ContentWidth.maxWidth,
            tabBar: tabBarHeight,
            placement: .glass
        ) { [card] width in card.height(fitting: width) + self.quoteRoom(width) }
        transcriptHeaderScrim.setLayoutFrame(screen.headerScrim)
        let pinsRoom = pinned?.room ?? 0
        pinned?.layout(width: view.bounds.width, barFoot: view.safeAreaInsets.top, maxWidth: ContentWidth.maxWidth, sides: LayoutInsets(view.safeAreaInsets))
        if let viewers {
            let frame = ChatHeaderLayout.viewers(width: view.bounds.width, barFoot: view.safeAreaInsets.top + pinsRoom, sides: ChatScreenLayout.sides(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets)))
            if viewers.slot.frame != frame { viewers.slot.frame = frame }
            updateViewers(animated: true)
        }
        // The quote bar over the card, or, put away, behind it.
        let composer = ComposerReplyLayout.split(screen.card, room: quoteRoom(screen.card.width))
        card.setLayoutFrame(composer.card)
        quoteBar.setLayoutFrame(!hasQuote ? CGRect(origin: composer.card.origin, size: quoteBar.layout(width: composer.card.width).size) : composer.bar)
        // The docked question sits on the card; the transcript ends above it.
        var dock = CGRect(x: screen.card.minX, y: screen.card.minY, width: screen.card.width, height: 0)
        if !questionDock.isHidden {
            let height = questionDock.layout(width: screen.card.width).size.height
            dock = CGRect(x: screen.card.minX, y: screen.card.minY - QuestionDockLayout.Metrics.gap - height, width: screen.card.width, height: height)
            questionDock.setLayoutFrame(dock)
        }
        // The forms' tray sits on the dock, or on the card: the composer's
        // own frame and corners, so the two share their edges exactly.
        if trayShown {
            formTray.radius = card.shellRadius
            formTray.maxHeight = FormTrayLayout.maxHeight(room: dock.minY - view.safeAreaInsets.top - pinsRoom)
            let height = formTray.layout(width: screen.card.width).size.height
            let gap = questionDock.isHidden ? FormTrayLayout.Metrics.gap : QuestionDockLayout.Metrics.gap
            dock = CGRect(x: screen.card.minX, y: dock.minY - gap - height, width: screen.card.width, height: height + gap + dock.height)
            let frame = CGRect(x: screen.card.minX, y: dock.minY, width: screen.card.width, height: height)
            // Coming in, it starts where it lands; only its fade and rise move.
            if placesTrayNow || formTray.bounds.width == 0 {
                UIView.performWithoutAnimation {
                    place(formTray, frame)
                    formTray.layoutIfNeeded()
                }
            } else { place(formTray, frame) }
        }
        let listBottom = screen.listBottom + (questionDock.isHidden && !trayShown ? 0 : screen.card.minY - dock.minY)
        if !readOnlyNote.isHidden {
            let inset = screen.card.insetBy(dx: 24, dy: 0)
            let height = readOnlyNote.sizeThatFits(CGSize(width: inset.width, height: .greatestFiniteMagnitude)).height
            readOnlyNote.frame = CGRect(x: inset.minX, y: screen.card.maxY - height - 12, width: inset.width, height: height)
        }
        placeSlash()
        placeMentions()
        stickers.place(card: screen.card, top: view.safeAreaInsets.top + SlashPaletteLayout.gap)
        layoutNewWorkPanel(above: screen.card)
        picker?.follow()
        let foot = ChatFootLayout(size: view.bounds.size, card: screen.card.union(dock))
        composerScrim.setLayoutFrame(foot.scrim)
        jump.setLayoutFrame(foot.jump)
        // The transcript starts under the navigation bar and scrolls under
        // it; its foot is the composer's edge.
        if pagesOn { layoutPages(card: screen.card.union(dock), listBottom: listBottom) }
        else if ultra.frame != view.bounds { ultra.frame = view.bounds }
        ultra.followBudget = ChatFollow.budget(body: ChatTextStyles.text, scale: traitCollection.textEnvironment?.scale ?? .standard)
        ultra.setViewport(frame: screen.list, insets: UIEdgeInsets(top: view.safeAreaInsets.top + pinsRoom, left: 0, bottom: listBottom, right: 0),
                          keyboard: insetMotion)
        // Centred in what the transcript shows of itself.
        missing?.frame = screen.list.inset(by: UIEdgeInsets(top: view.safeAreaInsets.top, left: 0, bottom: listBottom, right: 0))
        aboutView?.frame = screen.list.inset(by: UIEdgeInsets(top: view.safeAreaInsets.top, left: 0, bottom: listBottom, right: 0))
        layoutTranscript()
        updateHeaderEdge()
        ultraKeyboard?.refresh()
        if let canvas = automaton?.canvasView { place(canvas) }
    }

    // MARK: Automation

    #if DEBUG || HAPPY_FIXTURES
    var automatonScreen: AutomatonScreen? { automaton }
    #endif

    /// Whether `snapshot` is what this conversation shows (`ConversationKind`).
    private func shows(_ snapshot: ChatSnapshot) -> Bool {
        switch kind?.kind {
        case nil, .agent?, .unknown?: snapshot.display == .full
        case .automation?: snapshot.display == .automatonReplies
        case .undecided?: false
        }
    }

    /// The title opens the detail; an automation's, which has none here,
    /// its Edit where the person may change it.
    private func showsDetail() {
        guard isReduced else {
            header.onOpen = { [weak self] in self?.openDetail() }
            return
        }
        header.onOpen = editableAutomaton == nil ? nil : { [weak self] in
            guard let self, let automaton = editableAutomaton else { return }
            card.blur()
            entityIcons.editAutomaton(automaton)
        }
    }

    private lazy var entityIcons = EntityIconActions(session: session, controller: self)

    /// The automation shown, where its Edit would open; nil for one known
    /// only by a hint, or archived.
    private var editableAutomaton: Automaton? {
        guard !previewing, EntityIconActions.everywhere(session), let id = kind?.kind.automaton?.id,
              let automaton = session.home.automataListed?.first(where: { $0.id == id }) else { return nil }
        return EntityIconActions.opens(EntityIconActions.automatonSubject(automaton, session: session)) ? automaton : nil
    }

    /// What this conversation is was decided, or its automaton changed.
    private func kindChanged() {
        showsDetail()
        let conversation = conversation
        guard let automaton = kind?.kind.automaton else {
            // Any other agent's: what was read meanwhile shows now.
            if let warm, warm.chat.snapshot.loaded, warm.chat.snapshot != chat { apply(warm.chat.snapshot) }
            updateChips()
            updatePrimary()
            updateSlash()
            noteOrdinary()
            return
        }
        // Home may have no row to name it by.
        if !automaton.name.isEmpty { rowName = (automaton.name, true, false); applyTitle() }
        if let screen = self.automaton {
            screen.update(automaton)
        } else {
            if !previewing { show(AutomatonScreen(session: session, automaton: automaton)) }
            Task { await conversation.setDisplay(.automatonReplies) }
        }
        if let warm, warm.chat.snapshot.loaded, warm.chat.snapshot != chat { apply(warm.chat.snapshot) }
        updateChips()
        updatePrimary()
        updateSlash()
        applyGate()
        replan()
    }

    /// Known to be any other agent's: it opens as one offline too.
    private func noteOrdinary() {
        guard kind?.kind == .agent else { return }
        let conversation = conversation
        Task { await conversation.setOrdinary() }
    }

    private func show(_ screen: AutomatonScreen) {
        automaton = screen
        let conversation = conversation
        screen.presenter = self
        screen.onWait = { since in Task { await conversation.setReplyPending(since: since) } }
        screen.onCanvas = { [weak self] in self?.showHeader(animated: true) }
        screen.onMode = { [weak self] mode, animated in self?.showAutomaton(mode, animated: animated) }
        screen.showLog(chat.log)
        screen.start()
        let since = screen.awaitedSince
        Task { await conversation.setReplyPending(since: since) }
        showHeader(animated: false)
    }

    /// Over the whole screen, by its bounds and centre: its transform is
    /// the switch's while it animates.
    private func place(_ canvas: AutomatonCanvasView) {
        canvas.bounds = CGRect(origin: .zero, size: view.bounds.size)
        canvas.center = CGPoint(x: view.bounds.midX, y: view.bounds.midY)
        canvas.safeArea = LayoutInsets(view.safeAreaInsets)
    }

    /// The canvas over the chat, its composer and all, full-bleed under the
    /// clear bar, or the chat again: a cross-fade with the canvas settling
    /// in from a little larger, as the switch's glyph turns over.
    private func showAutomaton(_ mode: AutomatonScreen.Mode, animated: Bool) {
        let shown = mode == .canvas
        view.endEditing(true)
        if shown { card.blur() }
        guard let automaton, let canvas = automaton.canvas(in: view) else { return }
        view.bringSubviewToFront(canvas)
        place(canvas)
        canvas.accessibilityViewIsModal = shown
        let away = CGAffineTransform(scaleX: 1.04, y: 1.04)
        if shown, canvas.isHidden {
            canvas.isHidden = false
            canvas.alpha = 0
            canvas.transform = UIAccessibility.isReduceMotionEnabled ? .identity : away
        }
        let change = {
            canvas.alpha = shown ? 1 : 0
            canvas.transform = shown || UIAccessibility.isReduceMotionEnabled ? .identity : away
        }
        let done = { (_: Bool) in
            guard automaton.mode == mode else { return }
            canvas.isHidden = !shown
            canvas.transform = .identity
        }
        if animated {
            UIView.animate(withDuration: 0.35, delay: 0, usingSpringWithDamping: 0.9, initialSpringVelocity: 0, options: [.beginFromCurrentState, .allowUserInteraction],
                           animations: change, completion: done)
        } else {
            change()
            done(true)
        }
    }

    // MARK: Role

    /// The composer where the person's role may write here, and a line
    /// saying why not where it can't: never a send the server refuses. The
    /// Chief of Staff's conversation is the person's own, as any bot's.
    private func applyGate() {
        guard !previewing else { return }
        let role = session.gate.allows(.contentWrite)
        let archived = kind?.kind.automaton.map { $0.archivedAt != nil } ?? false
        let may = role && taskAccess?.writable != false && !archived
        readOnlyNote.text = !role ? Strings.readOnlyConversation : archived ? Strings.Automata.archived : taskAccess?.state == .archiving ? Strings.taskBeingArchived : Strings.taskArchivedLocked
        guard may != mayWrite else { return view.setNeedsLayout() }
        mayWrite = may
        showAbout()
        card.configuration.isEditable = may
        card.isHidden = !may
        quoteBar.isHidden = !may
        readOnlyNote.isHidden = may
        if !may { stickers.close(); card.blur(); card.textView.resignFirstResponder() }
        showHeader(animated: false)
        replan()
        view.setNeedsLayout()
    }

    // MARK: Task

    /// Opened from anywhere, the task this conversation is its or a
    /// subtask's takes the person in (`TaskAccess`): one they left joins
    /// them again, an archived one theirs to restore comes back and joins
    /// them, and one still being archived is asked again once that ends.
    /// It shows in their list meanwhile. New work is theirs already.
    private func followTask() {
        guard !previewing, newTask == nil, !media.agentId.isEmpty else { return }
        let engine = session.engine
        let agentId = media.agentId
        readingTask?.cancel()
        readingTask = Task { [weak self] in
            let access = await engine.taskAccess(agentId: agentId)
            guard !Task.isCancelled, let self, agentId == media.agentId else { return }
            if access != taskAccess {
                taskAccess = access
                applyGate()
            }
            guard let access, access.opens(after: openedTask) else { return }
            openedTask = access
            // Install the wait before suspending to write the intent. A
            // second home update can't cancel an enqueue already started.
            bringing = Task {
                let id: String
                if let pending = access.pendingID { id = pending }
                else if let intent = await engine.bringIn(access) { id = intent.id }
                else { return false }
                return await engine.settled(id, within: .seconds(15))
            }
        }
    }

    // MARK: Preview

    private func setUpPreview() {
        card.isHidden = true
        composerScrim.isHidden = true
        navigationItem.titleView = nil
        // Scrolls as the conversation does, as Telegram's held chat does;
        // a tap opens it (`HoldPreview`).
        ultra.onlyScrolls = true
        previewPill.isUserInteractionEnabled = false
        previewFade.isUserInteractionEnabled = false
        // Read from the start of the newest message, not its end.
        ultra.showsNewestFromItsStart = true
        view.accessibilityIdentifier = "preview"
        previewPill.isAccessibilityElement = true
        previewPill.accessibilityTraits = .header
        previewPill.accessibilityIdentifier = "preview-title"
        previewPill.accessibilityLabel = title
        previewTitle.text = title
        previewTitle.font = .systemFont(ofSize: 17, weight: .semibold)
        previewTitle.textColor = .label
        previewTitle.textAlignment = .center
        previewTitle.lineBreakMode = .byTruncatingTail
        previewPill.contentView.addSubview(previewTitle)
        view.addSubview(previewFade)
        view.addSubview(previewPill)
    }

    private func layoutPreview() {
        replan()
        let layout = PreviewLayout(size: view.bounds.size, titleSize: previewTitle.sizeThatFits(view.bounds.size))
        previewPill.frame = layout.pill
        previewTitle.frame = layout.title.offsetBy(dx: -layout.pill.minX, dy: -layout.pill.minY)
        ultra.frame = view.bounds
        ultra.setViewport(frame: view.bounds, insets: UIEdgeInsets(top: layout.listTop, left: 0, bottom: layout.listBottom, right: 0))
        layoutTranscript()
        previewFade.frame = CGRect(x: 0, y: 0, width: view.bounds.width, height: layout.fadeOpaque)
        previewFade.clearFrom = layout.fadeClear / max(1, layout.fadeOpaque)
        updatePreviewFade()
    }

    /// Nothing scrolled under the title: nothing to fade, and the first
    /// line stays whole.
    private func updatePreviewFade() {
        guard previewing else { return }
        previewFade.isHidden = ultra.distanceFromOldest <= 0.5
    }

    private func layoutTranscript() {
        var introLayout: MakeStuffIntroLayout?
        if intro != nil { introLayout = introView.layout(width: transcriptWidth) }
        // Steering the turn hasn't taken waits under the newest settled
        // row, as next in the queue (desktop's
        // `conversationPendingSteering`). What the agent is at is the
        // header's (`header.status`): the transcript keeps no working line
        // of its own.
        let queuedIds = plansQueued
        let settled = plans.filter { !queuedIds.contains($0.id) }
        let waiting = plans.filter { queuedIds.contains($0.id) }
        // Steering taken up goes into the transcript above the queue,
        // easing there.
        let wasTaken = !queuedShown.subtracting(queuedIds).isEmpty && view.window != nil
        queuedShown = queuedIds
        var opening: (view: UIView, height: CGFloat)?
        if let introLayout {
            introView.place(introLayout)
            opening = (view: introView, height: introLayout.size.height)
        }
        let folds = foldMoved && view.window != nil
        foldMoved = false
        ultra.apply(settled + waiting, intro: opening, animated: wasTaken, moves: folds, streaming: chat.working, queued: waiting.count)
        updateJump()
        if jumpsOnReturn, chat.windowAround == nil, chat.synced {
            jumpsOnReturn = false
            // The rows under it all changed: it lands there at once.
            ultra.scrollToNewest(animated: false)
        }
        focusIfReady()
    }

    /// A message to open on (a mention of the person, a link to it): one
    /// the history read holds is brought to the middle and lit; any other
    /// is read with the window around it (`Conversation.openAround`), the
    /// newer messages after it read as the reader scrolls down.
    private var focusMessageId: String?
    private var focusReading = false
    private var quietFocus = false
    /// Jumped to the newest out of a window: gone to again once its read lands.
    private var jumpsOnReturn = false

    private func focusIfReady() {
        guard let id = focusMessageId, chat.loaded, !focusReading, view.window != nil else { return }
        let projected = chat.display == .automatonReplies ? chat.items.first { $0.enclosingMessageId == id } : nil
        if ultra.focus(projected?.id ?? id) {
            focusMessageId = nil
            return
        }
        // Laid out but not handed to the list yet: the next pass finds it.
        if projected != nil || chat.items.contains(where: { $0.id == id || $0.id.hasPrefix(id + ":") || $0.id.hasPrefix(id + "/") }) { return }
        // Its window is held and it shows in no row.
        if chat.windowAround == id {
            focusMessageId = nil
            return focusMissed()
        }
        focusReading = true
        let conversation = conversation
        Task { [weak self] in
            let opening = await conversation.openAround(id)
            guard let self else { return }
            focusReading = false
            switch opening {
            case .opened: focusIfReady()
            case .missing: focusMessageId = nil; focusMissed()
            case .failed: focusMessageId = nil
            }
        }
    }

    /// Near the end of a window short of the newest: the next newer page.
    private func loadNewerIfNear() {
        guard chat.hasNewer, ultra.distanceFromNewest < max(ultra.viewportHeight, 400) else { return }
        let conversation = conversation
        Task { await conversation.loadNewer() }
    }

    /// The message opened on isn't here (deleted, or further back than
    /// the pages read): it says so over the transcript.
    private let unavailable = WarningToastView()
    private func focusMissed() { if !quietFocus { sayUnavailable(unavailable) } }

    /// A held message's link, to copy: its own ID, not a run of words
    /// after a tool call (`<id>/<n>`); none while it is on its way.
    private func link(forPlan id: String) -> MenuItem? {
        guard let item = chat.items.first(where: { $0.id == id }), item.delivery == .sent, !AgentWire.Message.isLocal(id),
              !media.agentId.isEmpty else { return nil }
        let messageId = item.enclosingMessageId
        return CopyLinkItem.message(.init(conversation: .agent(media.agentId), messageId: messageId), in: session)
    }

    /// A held message's Share… (Share's sheet) with its
    /// link, else its Copy link alone.
    private func share(forPlan id: String) -> MenuItem? {
        guard let item = chat.items.first(where: { $0.id == id }), item.delivery == .sent, !AgentWire.Message.isLocal(id),
              !media.agentId.isEmpty else { return nil }
        let message = HappyLink.Message(conversation: .agent(media.agentId), messageId: item.enclosingMessageId)
        return ShareActions.holdItem(ShareSubject(.message(message), title: Strings.Shares.messageIn(title ?? "")), session: session, from: self)
            ?? link(forPlan: id)
    }

    private func replyItem(forPlan id: String) -> MenuItem? {
        let agent = media.agentId
        guard !previewing, mayWrite == true, !agent.isEmpty, session.home.serves("agentReplies"),
              let item = chat.items.first(where: { $0.id == id }), item.replyMessageId != nil else { return nil }
        let speaker: String
        if case .collaborator(let other, _) = item.role { speaker = other } else { speaker = agent }
        let home = session.home
        let row = home.allRows.first { $0.agentId == speaker }
        let automation = home.automata[speaker] ?? home.automataListed?.first { $0.agentId == speaker }
        let name = automation?.name ?? (row?.targetKind == "bot" ? row?.label : nil)
        guard let reply = AgentReply(item, in: chat.items, agentId: agent, ownerUserId: row?.forwardOwnerUserId ?? home.userId, agentName: name) else { return nil }
        return MenuItem(title: Strings.Messaging.reply, icon: "arrow-undo-outline") { [weak self] in self?.answer(reply) }
    }

    /// A reader can pass a completed message on, even in a read-only chat.
    private func forwardItem(forPlan id: String) -> MenuItem? {
        let agent = media.agentId
        guard !agent.isEmpty, session.home.serves("agentMessageForwards"),
              let item = chat.items.first(where: { $0.id == id }), let messageId = item.forwardMessageId else { return nil }
        let speaker: String
        if case .collaborator(let other, _) = item.role { speaker = other } else { speaker = agent }
        let home = session.home
        let row = home.allRows.first { $0.agentId == speaker }
        // Do not reveal a private conversation's name. The server resolves
        // names for bots whose audience is not present in this snapshot.
        let automation = home.automata[speaker] ?? home.automataListed?.first { $0.agentId == speaker }
        let name = automation?.audience == nil ? automation?.name : nil
        guard let message = MessageForward(item, in: chat.items, agentId: agent, ownerUserId: row?.forwardOwnerUserId ?? home.userId,
                                           agentName: name, name: { session.viewerPeople.user($0)?.name }) else { return nil }
        return MenuItem(title: Strings.Messaging.forward, icon: "arrow-redo-outline") { [weak self] in
            guard let self else { return }
            let link = CopyLinkItem.link(.message(.init(conversation: .agent(agent), messageId: messageId)), in: session)
            ShareSending.forward(message, link: link, session: session, from: self)
        }
    }

    /// A person's profile, where the server has profiles.
    private func openPerson(_ userId: String) {
        guard UserProfileViewController.offered(session) else { return }
        let user = session.viewerPeople.user(userId) ?? TeamUser(id: userId, name: "")
        navigationController?.pushViewController(UserProfileViewController(session: session, user: user), animated: true)
    }

    /// Info on a held message of the reader's: who read it.
    private func receiptsItem(forPlan id: String) -> MenuItem? {
        guard let receipts, let messageId = ownMessages[id] else { return nil }
        return receipts.infoItem(messageId, host: self) { [weak self] userId in self?.openPerson(userId) }
    }

    /// Pin or Unpin on a held message the server holds.
    private func pinItem(forPlan id: String) -> MenuItem? {
        guard let pinned, let item = chat.items.first(where: { $0.id == id }), item.delivery == .sent, !AgentWire.Message.isLocal(id) else { return nil }
        return pinned.item(for: item.enclosingMessageId)
    }

    /// What a held message's reaction bar offers, where the server takes
    /// reactions and the message is in: the quick emoji it still admits.
    private func liftReactions(forPlan id: String) -> LiftReactions? {
        guard session.home.serves("reactions"), let item = chat.items.first(where: { $0.id == id }), item.delivery == .sent,
              !AgentWire.Message.isLocal(id), !media.agentId.isEmpty else { return nil }
        let messageId = item.enclosingMessageId
        let chips = chat.items.first { $0.reactionsOn == messageId }?.reactions ?? []
        let held = MessageReactions(reactions: chips.map { .init(emoji: $0.emoji, count: $0.count) }, mine: chips.filter(\.mine).map(\.emoji))
        let emoji = MessageReactions.quick.filter(held.admits)
        guard !emoji.isEmpty else { return nil }
        return LiftReactions(emoji: emoji, mine: Set(held.mine)) { [weak self] emoji in self?.react(messageId, emoji: emoji) }
    }

    /// The reader's reaction `emoji` on `messageId` added, or taken back
    /// when it is theirs: at once, then as the server answers.
    private func react(_ messageId: String, emoji: String) {
        guard session.home.serves("reactions") else { return }
        Haptics.play(.pick)
        let conversation = conversation
        Task { [weak self] in
            do { try await conversation.react(messageId, emoji: emoji) }
            catch {
                guard let self else { return }
                Alerts.show(Strings.Chat.reactionFailed, Self.describeReaction(error), on: self)
            }
        }
    }

    /// A refusal the person can act on: a message full of reactions says so.
    static func describeReaction(_ error: Error) -> String {
        if case .status(409, "too_many_reactions", _)? = error as? AgentClientError { return Strings.Chat.tooManyReactions }
        return Store.describe(error)
    }

    /// The transcript is up: history read and its rows, if any, laid out.
    private var drawn: Bool { chat.loaded && (chat.items.isEmpty || planShown) }
    /// Called once, when the transcript is first up (`drawn`): what covers
    /// the screen until then may go (onboarding's handoff from its chat).
    var onDrawn: (() -> Void)?

    private var timed = false
    /// What `timeShown` found, the transcript's value.
    private var timing = ""

    /// How long from the row's tap until the transcript was on screen, and
    /// whether the push's first frame had it: logged, and the transcript's
    /// value for the UI tests.
    private func timeShown() {
        guard !timed, let tappedAt, drawn, let firstFrame else { return }
        timed = true
        // Committed by the time the main queue comes back to this.
        DispatchQueue.main.async { [weak self] in
            guard let self else { return }
            let ms = Int(((CACurrentMediaTime() - tappedAt) * 1000).rounded())
            let warm = WarmChats.enabled ? "warm" : "off"
            #if DEBUG
            print("HAPPY_OPEN \(warm) first=\(firstFrame) ms=\(ms) rows=\(plans.count)")
            #endif
            timing = "first=\(firstFrame) ms=\(ms) rows=\(plans.count)"
            ultra.list.accessibilityValue = timing
            #if DEBUG
            probe?.report()
            #endif
        }
    }

    /// The way back shows while the reader is more than a third of the
    /// list's height from the newest message, as desktop's does, and
    /// shimmers while the working line spins: not on a question to the
    /// person or a scheduled wait, which show still.
    private func updateJump() {
        let away = !previewing && page == .chat && (chat.hasNewer || ChatFootLayout.showsJump(distanceFromEnd: ultra.distanceFromNewest, viewport: ultra.viewportHeight))
        // Hidden, it doesn't sweep.
        jump.working = away && ChatJumpButton.spins(chat.activity)
        guard away != jumpShown else { return }
        jumpShown = away
        if away { jump.isHidden = false }
        UIView.animate(withDuration: 0.16, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction]) {
            self.jump.alpha = away ? 1 : 0
        } completion: { _ in
            // Shown again meanwhile, it stays.
            if !self.jumpShown { self.jump.isHidden = true }
        }
    }

    /// Tells the conversation, when it changes, whether the reader is at the
    /// newest message with the scroll at rest: only then may a run's end trim
    /// the runs above (desktop's `trimHistory` on a watched session), so
    /// nothing moves under a finger or a glide.
    private func tellReadsNewest(moving: Bool) {
        // A preview is only looked at: what it shows stays unread.
        guard !previewing else { return }
        let reads = followsNewest && !moving
        guard reads != toldReadsNewest else { return }
        toldReadsNewest = reads
        let conversation = conversation
        Task { await conversation.setReadsNewest(reads) }
    }

    /// Back to the newest message, following it from there.
    @objc private func jumpToLatest() {
        // A window far back: the newest is read again, and gone to once it shows.
        if chat.hasNewer {
            jumpsOnReturn = true
            let conversation = conversation
            Task { await conversation.returnToNewest() }
        }
        followsNewest = true
        ultra.scrollToNewest(animated: true)
        tellReadsNewest(moving: false)
    }

    // MARK: Acts

    private func updatePrimary() {
        let hasText = card.hasContent
        // Both at once: the microphone never comes or goes in between.
        var configuration = card.configuration
        configuration.primaryAction = AgentInputPrimaryAction.resolve(
            hasComposerContent: hasText || !pictures.images.isEmpty || forward != nil, isSendBlocked: awaitingOriginals, isSendDisabled: false,
            showAbortButton: chat.working && !isReduced, canAbort: true, canRecord: !previewing
        )
        // Also while the agent works: `canRecord` refuses the hold then.
        configuration.resumesDictation = (hasText || !pictures.images.isEmpty || forward != nil) && !previewing
        card.configuration = configuration
    }

    /// What the microphone heard, at the caret: sent as the next message,
    /// or, as a draft, left in the composer to finish.
    private func dictated(_ result: RecordButton.Result) {
        guard dictationPlace != nil else { return }
        let words: String
        switch result {
        case .send(let said), .draft(let said): words = said
        }
        // A service writes nothing until now: over an empty composer, an
        // edit since the press was undone.
        let untouched = dictationViaService && card.text.isEmpty
        showDictation(words, volatileLength: 0)
        // A draft gone on with goes only when the person sends it. Typed
        // since the press, or attached while the service worked: that was
        // never said to go either, so it all waits as a draft. Asked once
        // the words are in, which is when the last edit is seen.
        let edited = dictationPlace.map { untouched ? $0.continuesDraft : $0.staysDraft } ?? true
        let staysDraft = edited || picturesChangedWhileTranscribing || forward != forwardWhenPressed || reply != replyWhenPressed
            || (privateWhenPressed && !isPrivateNow)
        dictationPlace = nil
        card.recordEnded()
        picturesChangedWhileTranscribing = false
        switch result {
        case .send where !staysDraft: send()
        case .send, .draft: card.focus()
        }
    }

    /// The agent is known to be idle, for what may record. The conversation
    /// says so once it has been read; until then, however slow that is,
    /// home's rows do, as last heard, their status taking in the subtasks'
    /// work too. Where neither knows, it may be at work. New work not made
    /// yet has no agent to wait for.
    private var agentIsIdle: Bool {
        if chat.working { return false }
        if chat.synced || unmadeChoice != nil { return true }
        return SidebarRows.isIdle(agentId: media.agentId, in: session.home.allRows)
    }

    /// What has been said so far, where the caret was at the press.
    private func showDictation(_ words: String, volatileLength: Int) {
        guard dictationPlace?.isAbandoned == false else { return }
        if card.hasMarkedText { card.textView.unmarkText() }
        followDictationEdit()
        guard var place = dictationPlace, !place.isAbandoned else { return }
        let before = place
        place.say(words)
        dictationPlace = place
        writingDictation = true
        card.setDictatedText(place.text, volatileLength: volatileLength, trailingLength: place.trailingLength, previousEnd: before.end,
                             moving: { place.offset($0, from: before) })
        writingDictation = false
    }

    /// The composer's text changed under a recording or its wait, taken in
    /// edit by edit: several together could no longer be told apart. The
    /// edit stays, and the words keep their place in it. A service's have
    /// written nothing yet, so they can go at the caret of a text that is
    /// another altogether. The phone's are in the text: edited themselves,
    /// or gone with it, what the person has now stands and no more words
    /// are written.
    private func followDictationEdit() {
        guard !writingDictation, var place = dictationPlace, !place.isAbandoned else { return }
        if !place.rebase(onto: card.text, caret: NSMaxRange(card.selectedRange), replaced: card.takeReplacedRange()) {
            if dictationViaService {
                place.restart(text: card.text, selection: card.selectedRange)
            } else {
                place.abandon()
                card.settleDictatedText()
            }
        }
        dictationPlace = place
    }

    /// A transcription service has the recording: the empty composer says
    /// so in its placeholder, never in its text, so no draft is saved with
    /// it. Over, anything typed meanwhile stays, and the words go into it
    /// where the recording began (`showDictation`).
    private func showTranscribing(_ transcribing: Bool) {
        if transcribing {
            picturesChangedWhileTranscribing = false
            attachmentsBeforeTranscribing = card.configuration.attachments
            placeholderBeforeTranscribing = card.configuration.placeholder
            card.configuration.placeholder = Strings.DictationService.transcribing
            return
        }
        if let before = placeholderBeforeTranscribing { card.configuration.placeholder = before }
        placeholderBeforeTranscribing = nil
        if dictationPlace != nil {
            picturesChangedWhileTranscribing = card.configuration.attachments != attachmentsBeforeTranscribing
        }
    }

    /// The reply placeholder; while a service transcribes, kept for after.
    private func setPlaceholder(_ text: String) {
        if placeholderBeforeTranscribing != nil { placeholderBeforeTranscribing = text } else { card.configuration.placeholder = text }
    }

    /// This chat is what the person sees: in a window, on top of its stack,
    /// nothing presented over it and not on its way out.
    private var isFrontmost: Bool {
        guard isViewLoaded, let window = view.window, window.windowScene?.isOnScreen == true,
              presentedViewController == nil, !isMovingFromParent, !isBeingDismissed else { return false }
        var shown: UIViewController = self
        while let parent = shown.parent, !(parent is UINavigationController) { shown = parent }
        guard let navigation = shown.navigationController ?? (shown.parent as? UINavigationController) else { return true }
        return navigation.topViewController === shown && navigation.transitionCoordinator == nil
    }

    /// Cancelled, or nothing heard: the composer as it was before the press,
    /// with what the person edited since; edited into the words, as it is.
    private func discardDictation() {
        picturesChangedWhileTranscribing = false
        guard dictationPlace != nil else { return }
        // A service's recording never wrote into the text: what is there
        // now (a draft synced meanwhile, words typed) stays.
        if !dictationViaService {
            showDictation("", volatileLength: 0)
            if let selection = dictationPlace?.selection { card.textView.selectedRange = selection }
        }
        dictationPlace = nil
        card.recordEnded()
    }

    /// New work said into home's microphone: its words go as the first
    /// message the moment the screen comes in, which makes the task.
    private func sendSaid() {
        guard let saying, !previewing else { return }
        self.saying = nil
        card.setText(saying, selection: NSRange(location: (saying as NSString).length, length: 0))
        agentInputCardDidChangeText(card)
        send()
    }

    /// A send follows the transcript the person is actually reading.
    /// A send now would fly in from the composer (`SendFollow`).
    var sendFlies: Bool { ChatSendFlight.flies(distance: ultra.distanceFromNewest) }

    // A thumbnail cannot restore a Cloud upload after a restart. Keep the
    // caption and selection in compose until every original can be staged.
    private var awaitingOriginals: Bool { session.isCloud && pictures.images.contains(where: \.preparing) }

    private func send() {
        guard !acceptingSend, !awaitingOriginals else { return }
        typing?.stopped()
        let typed = card.text.trimmingCharacters(in: .whitespacesAndNewlines)
        // The mentions shown as "@Name" go as their links.
        let text = Mentions.markdown(typed, links: mentionLinks)
        // Pictures still being read go as their thumbnails, and the message
        // waits for them (`PreviewAttachment`).
        let ready = pictures.images.filter { !$0.preparing }
        let waiting = pictures.images.filter(\.preparing)
        let picked = ready.map(\.attachment)
        let pickedIDs = ready.map(\.id)
        let previews = waiting.map {
            PreviewAttachment(id: $0.id, thumbnail: $0.attachment.fileURL, width: $0.attachment.width, height: $0.attachment.height)
        }
        let forward = forward, reply = reply
        guard !text.isEmpty || !picked.isEmpty || !previews.isEmpty || forward != nil else { return }
        // One of the agent's commands, typed out: it runs, never sent as
        // words. Pictures make it a message, and so does a forward, whose
        // comment it is.
        if !isReduced, !hasQuote, picked.isEmpty, previews.isEmpty, let invocation = SlashCommands.invocation(text, in: chat.slashCommands) {
            return run(invocation.command, arguments: invocation.arguments)
        }
        // New work's first message as one of the connection's skills: sent
        // as a skill goes in any chat, making the task as any first message.
        let skill = !hasQuote && picked.isEmpty && previews.isEmpty && offersGlobalSkills ? SlashCommands.invocation(text, in: globalSkills) : nil
        // A question waiting takes what is typed as its answer, as on
        // desktop: each prompt its ticked options, else the words. Words
        // no prompt needed still go as a message.
        if !hasQuote, let ask = waitingQuestion, ask.phase != .submitting, !text.isEmpty {
            let (answers, textUsed) = ask.answers(typed: text)
            let conversation = conversation
            Task { await conversation.answer(answers) }
            if textUsed {
                Haptics.play(.send)
                card.setText("", selection: NSRange(location: 0, length: 0))
                return
            }
        }
        acceptingSend = true
        Haptics.play(.send)
        // Telegram's send: the reader is carried to the end; at the end
        // the message flies in from the composer, from history it arrives
        // with the scroll. The transcript is never lifted.
        let id = ClientID.make()
        if sendFlies {
            ultra.flight = ChatSendFlight(source: ChatSendFlight.source(from: card, in: view), host: view, message: id)
        }
        followsNewest = true
        ultra.revealNextSend(animated: true)
        let conversation = conversation
        let store = session.store
        let staged = pictures
        let sent = Analytics.shared.agentSend(to: media.agentId, in: session.snapshot, mode: mode, catalog: session.models.catalog,
                                              newWork: chat.items.isEmpty ? newTask?.agentId : nil,
                                              attachments: picked.count + previews.count, steering: chat.working)
        automaton?.asked()
        #if DEBUG
        composeTrace?.event("send choice=\(String(describing: newTask?.choice))")
        #endif
        if newWorkPanel?.name.isFirstResponder == true { card.focus() }
        newWorkPanel?.isLocked = true
        Task {
            await store.attentionInput()
            // Include the first home read if the person sent immediately.
            await readingTask?.value
            _ = await bringing?.value
            // New work's first message is drawn at once; the task is made
            // behind it, and a refusal leaves it failed, to retry.
            let accepted = if let skill {
                await conversation.sendFirstSkill(id: id, skill.command, arguments: skill.arguments)
            } else {
                await conversation.send(id: id, text: text, attachments: picked, previews: previews, forward: forward, replyTo: reply)
            }
            acceptingSend = false
            if !accepted, !newWorkPanelGone { newWorkPanel?.isLocked = false }
            if accepted {
                sent()
                ShareExtensionFeed.current?.sent(to: .agent(media.agentId), on: session.accountID)
                if card.text.trimmingCharacters(in: .whitespacesAndNewlines) == typed {
                    card.setText("", selection: NSRange(location: 0, length: 0))
                }
                if (forward != nil || reply != nil), self.forward == forward, self.reply == reply { attach(nil, animated: false) }
                staged.removeSent(pickedIDs)
                let handed = staged.handOff(waiting.map(\.id))
                guard !handed.isEmpty else { return }
                // The rest go once they are read, as one message.
                var read: [String: OutgoingAttachment] = [:]
                for pick in handed {
                    if let picture = await pick.picture.value { read[pick.id] = picture }
                }
                await conversation.prepared(id, read)
                staged.discard(read.values.map(\.fileURL))
                // The transcript may still draw a thumbnail a moment longer.
                try? await Task.sleep(for: .seconds(5))
                staged.discard(handed.map(\.thumbnail))
            } else {
                automaton?.unasked()
                let message = L.native_chat_saveFailed
                let alert = UIAlertController(title: Strings.Common.error, message: message, preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default))
                present(alert, animated: true)
            }
        }
    }

    // MARK: Replies and forwards

    /// What the quote bar takes over the composer's card; none without one.
    private func quoteRoom(_ width: CGFloat) -> CGFloat { !hasQuote ? 0 : quoteBar.layout(width: width).room }

    /// The card and the quote bar over it.
    private var composerFrame: CGRect { !hasQuote ? card.frame : card.frame.union(quoteBar.frame) }

    /// The next send takes `next` along, in place of any other; nil lets it
    /// go. What is typed stays.
    func attach(_ next: MessageForward?, animated: Bool = true) {
        guard next != forward || reply != nil else { return }
        let (drafts, agentId) = (session.drafts, media.agentId)
        Task { await drafts.attach(next, toAgent: agentId) }
        show(forward: next, animated: animated)
        if next != nil { focusQuote(animated: animated) }
    }

    func answer(_ next: AgentReply) {
        guard mayWrite == true else { return }
        let (drafts, agentId) = (session.drafts, media.agentId)
        Task { await drafts.attach(reply: next, toAgent: agentId) }
        show(forward: nil, reply: next, animated: true)
        focusQuote(animated: true)
    }

    private func focusQuote(animated: Bool) {
        // An automation's canvas would stand over the composer it waits on.
        automaton?.show(.chat, animated: animated)
        card.focus()
        UIAccessibility.post(notification: .layoutChanged, argument: quoteBar)
    }

    private func show(forward next: MessageForward?, reply: AgentReply? = nil, animated: Bool) {
        self.reply = reply
        forward = next
        stickers.forwards = next != nil
        if let next {
            for file in next.message.attachments {
                guard case .channel = next.source else { break }
                var one = Media(channelFile: file)
                one.origin = .init(channelId: next.message.channelId, file: file)
                media.register(one)
            }
            session.viewerPeople.want([next.author.userId])
        }
        if let author = reply?.quote.author { session.viewerPeople.want([author]) }
        nameQuote()
        quoteBar.accessibilityElementsHidden = !hasQuote
        updatePrimary()
        guard isViewLoaded, view.window != nil, animated else {
            quoteBar.alpha = hasQuote ? 1 : 0
            if isViewLoaded { view.setNeedsLayout() }
            return
        }
        insetMotion = insetMotion(easingIn: 0.2)
        defer { insetMotion = nil }
        UIView.animate(withDuration: 0.2) {
            self.quoteBar.alpha = self.hasQuote ? 1 : 0
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
        }
    }

    /// The bar, by its author's name once that is known.
    private func nameQuote() {
        let people = session.viewerPeople
        if let forward {
            quoteBar.show(forwarding: forward, references: references) { people.user($0)?.name }
        } else if let quote = reply?.quote {
            let person = quote.author.flatMap { people.user($0)?.name } ?? Strings.Messaging.someone
            let name = quote.byAgent ? quote.agentName ?? "Happy" : person
            quoteBar.show(.init(title: Strings.Messaging.replyingTo(name), words: quote.text,
                                  media: quote.media.map(ChatMedia.thumbnail), close: Strings.Messaging.cancelReply))
        } else { return }
        view.setNeedsLayout()
    }

    /// The quote left over this composer, back with it.
    private func restoreQuote() {
        guard !previewing, newTask == nil else { return }
        let (drafts, agentId) = (session.drafts, media.agentId)
        Task { [weak self] in
            let kept = await drafts.forward(toAgent: agentId)
            let answer = await drafts.reply(toAgent: agentId)
            guard let self, !hasQuote, kept != nil || answer != nil else { return }
            show(forward: kept, reply: kept == nil ? answer : nil, animated: false)
        }
    }

    /// Says once that what was forwarded here is gone; the message it went
    /// with waits, failed, with its words.
    private func sayForwardRefused() {
        guard chat.forwardRefusals != forwardRefusals, let reason = chat.forwardRefusal, view.window != nil, presentedViewController == nil else { return }
        forwardRefusals = chat.forwardRefusals
        if chat.canRetryRefusal { Alerts.show(Strings.sendFailed, reason, on: self) }
        else { Alerts.show(reason, on: self) }
    }

    /// A sticker goes at once as a message of its own; the draft and what
    /// is attached stay in the composer.
    private func send(_ sticker: Sticker) {
        guard !acceptingSend, mayWrite == true, forward == nil else { return }
        typing?.stopped()
        acceptingSend = true
        Haptics.play(.send)
        let id = ClientID.make()
        followsNewest = true
        ultra.revealNextSend(animated: true)
        let conversation = conversation, reply = reply
        let store = session.store
        let sent = Analytics.shared.agentSend(to: media.agentId, in: session.snapshot, mode: mode, catalog: session.models.catalog,
                                              newWork: chat.items.isEmpty ? newTask?.agentId : nil, attachments: 1, steering: chat.working)
        automaton?.asked()
        if newWorkPanel?.name.isFirstResponder == true { card.focus() }
        newWorkPanel?.isLocked = true
        Task {
            await store.attentionInput()
            await readingTask?.value
            _ = await bringing?.value
            let accepted = await conversation.send(id: id, text: "", replyTo: reply, sticker: sticker)
            if accepted, let reply, self.reply == reply { attach(nil, animated: false) }
            acceptingSend = false
            guard !accepted else { return sent() }
            automaton?.unasked()
            if !newWorkPanelGone { newWorkPanel?.isLocked = false }
            Alerts.show(Strings.Common.error, L.native_chat_saveFailed, on: self)
        }
    }

    /// The pack of a sticker shown in row `id`, where anybody may look at it.
    private func packItem(_ plan: ChatRowPlan) -> MenuItem? { stickerPackItem(plan.stickerPack, session: session) }

    // MARK: Mentions

    private func updateMentions() {
        mentions.update(units: card.textUnits, selection: card.selectedRange)
    }

    /// The team as the computer's newest bootstrap named them (none
    /// outside a team, where there is no one to mention), those who wrote
    /// here first. The places come from the palette's feed, as in a channel.
    private func readTeammates() {
        let engine = session.engine
        mentions.update(present: Set(chat.items.compactMap { $0.role == .user ? $0.author : nil }))
        mentionPlaces.current = media.agentId
        Task { [weak self] in
            let teammates = await engine.teammates()
            guard let self else { return }
            mentions.update(teammates: Array(teammates.values), me: session.home.userId)
        }
    }

    private func placeMentions() {
        mentions.place(card: composerFrame, top: view.safeAreaInsets.top + SlashPaletteLayout.gap, scale: traitCollection.displayScale)
    }

    /// A person, place or channel picked for the `@` or `#` word at the
    /// caret: it shows as "@Name" or "#name" and is saved and sent as its link.
    private func mentioned(_ person: ComposerSuggestion) {
        let shown = Mentions.shown(person)
        mentionLinks[shown.text] = shown.link
        let result = Mentions.apply(person, to: card.text, selection: card.selectedRange)
        card.setText(result.text, selection: NSRange(location: result.cursor, length: 0))
    }

    // MARK: Slash commands

    private func updateSlash() {
        slash.update(draft: card.text, catalog: isReduced ? [] : offersGlobalSkills ? globalSkills : chat.slashCommands, agentId: media.agentId)
    }

    /// New work with nothing in it and no commands of its own yet: `/`
    /// offers the connection's skills.
    private var offersGlobalSkills: Bool {
        newWorkPanel != nil && chat.items.isEmpty && chat.slashCommands.isEmpty
    }

    /// Reads the connection's skills, and again whenever they change, until
    /// the agent is made. A computer without them offers nothing, and a
    /// failed read keeps what was read before; neither says anything.
    private func followGlobalSkills() {
        skillsFollow = Task { [weak self, store = session.store, client = session.client] in
            var changes = await store.events(matching: ["skills.updated"]).makeAsyncIterator()
            repeat {
                let skills: [AgentWire.SlashCommand]
                do { skills = try await client.globalSkills() ?? [] } catch { continue }
                guard let self, !Task.isCancelled else { return }
                globalSkills = skills
                updateSlash()
            } while await changes.next() != nil && !Task.isCancelled
        }
    }

    private func placeSlash() {
        slash.place(card: composerFrame, top: view.safeAreaInsets.top + SlashPaletteLayout.gap, scale: traitCollection.displayScale)
    }

    /// A pick from the palette: one that takes arguments waits for them
    /// after its name, any other runs now.
    private func picked(_ command: AgentWire.SlashCommand) {
        switch SlashCommands.pick(command) {
        case .fill(let text):
            card.setText(text, selection: NSRange(location: (text as NSString).length, length: 0))
            agentInputCardDidChangeText(card)
        case .run:
            run(command, arguments: nil)
        }
    }

    /// Runs `command`: the composer clears and the reader goes to where
    /// what it does will show. Refused, the command goes back in an empty
    /// composer and the screen says why in its own words.
    private func run(_ command: AgentWire.SlashCommand, arguments: String?) {
        let typed = SlashCommands.text(command, arguments: arguments)
        Haptics.play(.send)
        card.setText("", selection: NSRange(location: 0, length: 0))
        agentInputCardDidChangeText(card)
        followsNewest = true
        ultra.scrollToNewest(animated: !UIAccessibility.isReduceMotionEnabled)
        let conversation = conversation
        Task {
            let outcome = await conversation.run(command, arguments: arguments)
            guard let problem = Strings.SlashCommands.problem(outcome, name: command.name) else { return }
            if card.text.isEmpty, outcome != .unavailable {
                card.setText(typed, selection: NSRange(location: (typed as NSString).length, length: 0))
                agentInputCardDidChangeText(card)
            }
            let alert = UIAlertController(title: Strings.Common.error, message: problem, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default))
            present(alert, animated: true)
        }
    }

    /// What a card says it opens; nil for any other hit.
    private func cardLabel(_ action: ChatRowAction) -> String? {
        switch action {
        case .openArtifact(let artifact): Strings.open(artifact.title.isEmpty ? Strings.untitledArtifact : artifact.title)
        case .linkButton(_, let label): label
        case .openMedia(let key): media.media(key).flatMap { $0.isVisual ? nil : Strings.open($0.item.name) }
        default: nil
        }
    }

    /// Desktop opens a picture in its Lightbox and plays a recording where
    /// it is; the phone plays it in the system player, and shows a document
    /// or file in Quick Look once its bytes are here.
    private func open(_ key: String) {
        if let file = media.media(key), !file.isVisual {
            open(FilePreview(loader: media, media: file))
            return
        }
        // A recording plays as soon as its first range is here, streaming.
        let opened = VideoOpening.shared.open(boardKey: media.download(key)?.boardKey, from: self, failed: { [weak self] in self?.showFileUnavailable() }) {
            media.player(key)
        }
        if opened { return }
        // Every picture of the conversation, swiped between in its order.
        var pictures = Picture.all(in: chat.items)
        if !pictures.contains(where: { $0.key == key }) {
            let presented = media.media(key)
            pictures = [presented.map(Picture.init) ?? Picture(key: key, thumbhash: nil, label: Strings.picture)]
        }
        let index = pictures.firstIndex { $0.key == key } ?? 0
        let viewer = PictureViewController(source: media, pictures: pictures, index: index)
        viewer.messageActions = { [weak self] picture in
            guard let self, !previewing, let id = picture.itemId else { return [] }
            return [forwardItem(forPlan: id), share(forPlan: id)].compactMap { $0 }
        }
        present(viewer, animated: true)
    }

    /// A draft from elsewhere (the computer, the person's other device,
    /// what this phone kept) in the composer, the caret at its end; never
    /// over a word being composed.
    private func showDraft(_ markdown: String) {
        let draft = Mentions.shown(markdown)
        mentionLinks.merge(draft.links) { _, new in new }
        let text = draft.text
        if let editor, editor.presentingViewController != nil {
            editor.show(text)
        }
        guard card.text != text, !card.hasMarkedText else { return }
        showingDraft = true
        card.setText(text, selection: NSRange(location: (text as NSString).length, length: 0), animatesHeight: false)
        showingDraft = false
        updatePrimary()
    }

    /// The ask Settings opened this conversation with, once the draft it
    /// already had is in the composer: the words go above that draft, two
    /// lines over it, with the caret after them and the keyboard up, so
    /// the person finishes the sentence and sends it themselves.
    ///
    /// It goes in once. Nothing is sent, and the conversation's stored
    /// draft is not written by opening: only typing does that, as
    /// anywhere else, so an ask left untouched is not kept. Words the
    /// person said on home are theirs, and kept like typed ones.
    private func showPrefill() {
        guard let prefill, !prefilled, !previewing else { return }
        prefilled = true
        // Asked of the draft as it is saved, links and all; shown with
        // its links as "@Name", the caret after the ask as shown.
        let applied = prefill.applied(to: Mentions.markdown(card.text, links: mentionLinks))
        let shown = Mentions.shown(applied.text)
        mentionLinks.merge(shown.links) { _, new in new }
        let caret = prefill.appends ? (shown.text as NSString).length : (Mentions.shown(prefill.prefix).text as NSString).length
        showingDraft = !keepsPrefill
        card.setText(shown.text, selection: NSRange(location: caret, length: 0), animatesHeight: false)
        showingDraft = false
        updatePrimary()
        if prefill.isSaid { draftEdited(card.text) }
        // On screen already: the keyboard now. Still arriving: with it.
        if view.window != nil, !focusPending { card.focus() }
        onPrefilled?()
        onPrefilled = nil
    }

    /// Send to… chose this conversation while it is open: `prefill` goes
    /// into the composer as it stands, kept as the draft, the keyboard up.
    func append(_ prefill: ChatPrefill) {
        guard !previewing else { return }
        let applied = prefill.applied(to: Mentions.markdown(card.text, links: mentionLinks))
        let shown = Mentions.shown(applied.text)
        mentionLinks.merge(shown.links) { _, new in new }
        card.setText(shown.text, selection: NSRange(location: (shown.text as NSString).length, length: 0), animatesHeight: false)
        updatePrimary()
        card.focus()
    }

    private func showFileUnavailable() {
        Analytics.shared.fileLoadFailed()
        let alert = UIAlertController(title: nil, message: Strings.fileUnavailable, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: Strings.Common.ok, style: .default))
        present(alert, animated: true)
    }

    @objc private func tappedAwayFromField(_ recognizer: UITapGestureRecognizer) {
        formField?.resignFirstResponder()
    }

    /// Opens or closes another agent's message, or the person's long one,
    /// where it is, as the conversation grows anywhere: read at the newest,
    /// it stays there.
    private func toggle(_ messageId: String) {
        if opened.remove(messageId) == nil { opened.insert(messageId) }
        // It opens where the finger is, not pulled up after the newest line.
        followsNewest = false
        ultra.holdPlace()
        replan()
    }

    /// What a message names, opened over this one.
    private func open(_ reference: HappyReferences.Reference) {
        openReference(reference, references: references, rows: sidebarRows, session: session)
    }

    private func loadOlder() {
        guard chat.hasMore else { return }
        let conversation = conversation
        Task { await conversation.loadOlder() }
    }

    private func open(_ preview: FilePreview) {
        self.preview = preview
        Task { [weak self] in
            let controller = await preview.controller()
            guard let self, self.preview === preview, viewIfLoaded?.window != nil, presentedViewController == nil else { return }
            guard let controller else { return showFileUnavailable() }
            present(controller, animated: true)
        }
    }

    /// A link in a row: a Happy link in the app, else the web.
    private func open(link: String) {
        if openHappyLink(link, references: subagentReferences, rows: sidebarRows, session: session,
                         file: { self.open($0) }, contextFile: { self.open(FilePreview(client: self.session.client, file: $0)) }) { return }
        guard let url = URL(string: link) else { return }
        // A page on the agent's computer opens on the browser's page.
        if pagesOn, !BrowserPolicy.opensLocally(url), BrowserPolicy.route(url, connected: true) != .system { return openOnPage(url) }
        openBrowser(url, session: session, agentID: media.agentId)
    }

    /// A file link, read before anything shows: the file read-only over
    /// this conversation; one that isn't there to open (a server without
    /// workspace files answers 404 or 501) becomes its words.
    func open(_ file: HappyLink.File) {
        guard let url = HappyLink(.file(file)).url, !openingFiles.contains(url) else { return }
        openingFiles.insert(url)
        let client = session.client
        Task { [weak self] in
            let outcome = await client.linkedFile(file)
            guard let self else { return }
            openingFiles.remove(url)
            switch outcome {
            case .file(let content):
                let viewer = WorkspaceFileViewController(session: session, file: file, content: content)
                navigationController?.pushViewController(viewer, animated: true)
            case .media(let kind, let bytes):
                let viewer = WorkspaceFileViewController(session: session, file: file, media: kind, bytes: bytes)
                navigationController?.pushViewController(viewer, animated: true)
            case .forbidden:
                Alerts.show(Strings.FileLinks.noAccessTitle, Strings.FileLinks.noAccess, on: self)
            case .noCompute:
                Alerts.show(Strings.FileLinks.noComputeTitle, Strings.FileLinks.noCompute, on: self)
            case .unavailable:
                closedFiles.insert(url)
                replan()
            case .failed(let message):
                Alerts.show(Strings.FileLinks.failedTitle, message ?? Strings.FilesDetail.failedToRead, on: self)
            }
        }
    }

    private func updateToolScreens() {
        guard toolScreens.count > 0 else { return }
        for screen in toolScreens.allObjects {
            for item in chat.items {
                if case .tool(let tool) = item.role, tool.callId == screen.callId { screen.update(tool) }
            }
        }
    }

    /// What a tap on a row's action does, from either transcript.
    func act(_ action: ChatRowAction) {
        switch action {
        case .react(let messageId, let emoji):
            react(messageId, emoji: emoji)
        case .copyMessage(let id, let text):
            UIPasteboard.general.string = text
            showCopied(id)
        case .retry(let localId):
            guard mayWrite == true else { return }
            // A failure card's action names its service message.
            if let item = chat.items.first(where: { $0.id == localId }), case .failure(let failure) = item.role {
                resolveFailure(failure)
                return
            }
            let conversation = conversation
            Task { await conversation.retry(localId) }
        case .cancelUpload(let messageId, let piece):
            // Telegram's cross: that one is taken out, the rest still goes.
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
            let conversation = conversation
            Task { await conversation.removeAttachment(messageId, key: piece) }
        case .openMedia(let key):
            open(key)
        case .openReply(let id):
            unavailable.hide()
            quietFocus = true
            focusMessageId = id
            focusIfReady()
        case .openForwarded(let message):
            openMessage(message, rows: sidebarRows, session: session)
        case .toggleDownload(let key):
            // Here already: the ring is gone, so the tap opens it.
            if media.isDownloaded(key) { open(key) } else { media.toggleDownload(key) }
        case .openArtifact(let artifact):
            openArtifact(artifact, session: session)
        case .openPipelineRun(let runId, let pipelineName):
            // The run page says so when the run can't be read. Pipelines
            // uninstalled for the account open nowhere.
            guard !previewing, PipelinesGate.open(session) else { return }
            card.blur()
            navigationController?.pushViewController(PipelineRunViewController(session: session, runId: runId, pipelineName: pipelineName), animated: true)
        case .toggleTool(let messageId):
            toggle(messageId)
        case .openMessage(let itemId):
            openTool(itemId)
        case .openURL(let link), .linkButton(let link, _):
            open(link: link)
        case .toggleTurn(let turn):
            toggleTurn(turn)
        case .questionOption(let questionId, let promptId, let option):
            pick(questionId: questionId, promptId: promptId, option: option)
        case .questionSubmit(let questionId):
            submit(questionId: questionId)
        default:
            break
        }
    }

    /// A tool call's own screen, over this one, kept current while the
    /// call runs (`apply`).
    private func openTool(_ itemId: String) {
        guard !previewing, let item = chat.items.first(where: { $0.id == itemId }), case .tool(let tool) = item.role else { return }
        if session.snapshot.references.servesSpaces, let space = tool.spaceResult {
            card.blur()
            present(SpaceViewController(session: session, id: space.id, preview: space.preview, title: space.title), animated: true)
            return
        }
        if let preview = tool.serverPreview {
            openPreview(preview, itemId: itemId)
            return
        }
        card.blur()
        let screen = AgentToolViewController(session: session, conversation: conversation, agentId: media.agentId, tool: tool)
        toolScreens.add(screen)
        navigationController?.pushViewController(screen, animated: true)
    }

    @objc private func cancelOpeningPreview() {
        openingPreview?.cancel()
        openingPreview = nil
    }

    private func openPreview(_ preview: ServerPreview, itemId: String) {
        guard openingPreview == nil else { return }
        card.blur()
        openingPreview = Task { [weak self, client = session.client] in
            let result: Result<URL, ServerPreview.Failure>
            do { result = .success(try await client.launchPreview(preview)) }
            catch { result = .failure(error as? ServerPreview.Failure ?? .unavailable) }
            guard !Task.isCancelled, let self else { return }
            openingPreview = nil
            guard viewIfLoaded?.window?.windowScene?.activationState == .foregroundActive,
                  navigationController?.topViewController === self, presentedViewController == nil,
                  navigationController?.presentedViewController == nil,
                  case .tool(let tool)? = chat.items.first(where: { $0.id == itemId })?.role,
                  tool.serverPreview == preview else { return }
            switch result {
            case .success(let url): present(SFSafariViewController(url: url), animated: true)
            case .failure(let failure): Alerts.show(Strings.ServerPreview.failed, Strings.ServerPreview.message(failure), on: self)
            }
        }
    }

    /// What a long press on a row does, from either transcript.
    private func hold(_ action: ChatRowAction) {
        switch action {
        case .copyMenu(let text), .selectable(let text):
            guard !text.isEmpty else { return }
            UIPasteboard.general.string = text
            UIImpactFeedbackGenerator(style: .light).impactOccurred()
        case .markdownSelectable(_, let markdown):
            navigationController?.pushViewController(TextSelectionViewController(text: markdown), animated: true)
        default:
            break
        }
    }

    private func showCopied(_ id: String) {
        copied?.until.cancel()
        let until = Task { [weak self] in
            try? await Task.sleep(for: .seconds(2))
            guard !Task.isCancelled, let self else { return }
            copied = nil
            replan()
        }
        copied = (id, until)
        replan()
    }
}

extension ChatViewController: AgentInputCardDelegate {
    func agentInputCardDidChangeText(_ card: AgentInputCardView) {
        followDictationEdit()
        reshapeCard()
        updatePrimary()
        updateSlash()
        updateMentions()
        stickers.textChanged()
        guard !showingDraft else { return }
        draftEdited(card.text)
        typing?.edited(card.text)
    }

    /// The draft, as typed here or full screen: kept and saved once the
    /// keystrokes pause.
    private func draftEdited(_ text: String) {
        guard !previewing else { return }
        let at = max((Date().timeIntervalSince1970 * 1000).rounded(), lastDraftEdit + 1)
        lastDraftEdit = at
        let conversation = conversation
        let draft = Mentions.markdown(text, links: mentionLinks)
        Task { await conversation.setDraft(draft, at: at) }
    }

    /// The text full screen, the caret where it was; collapsed, it comes
    /// back to the card as it was left there.
    func agentInputCardDidPressExpand(_ card: AgentInputCardView) {
        guard presentedViewController == nil else { return }
        let editor = ComposerEditorViewController(
            text: card.text,
            selection: card.selectedRange,
            keyboardTop: keyboardTop < view.bounds.maxY ? view.convert(CGPoint(x: 0, y: keyboardTop), to: nil).y : nil
        )
        editor.onChange = { [weak self] text in self?.draftEdited(text) }
        editor.onClose = { [weak self] text, selection, focused in
            guard let self else { return }
            self.showingDraft = true
            self.card.setText(text, selection: selection, animatesHeight: false)
            self.showingDraft = false
            self.updatePrimary()
            // Taken before the editor goes, so the keyboard stays up.
            if focused { self.card.focus() }
        }
        self.editor = editor
        // Covered by the editor: a recording for a service, or its wait, ends.
        card.recordButton?.hostWillDisappear()
        present(editor, animated: true)
    }

    func agentInputCardDidChangeFocus(_ card: AgentInputCardView) {
        if card.isTextFocused { keyboardLeaving = false }
        stickers.focusChanged()
        reshapeCard()
    }

    func agentInputCardDidPressEmoji(_ card: AgentInputCardView) { stickers.toggle() }

    /// The one-row card opens on focus or the first character, and closes
    /// once it is left empty; scrolling never changes it.
    private func reshapeCard() {
        guard card.configuration.compact != compactCard(short: compacts) else { return }
        insetMotion = ChatUltraKeyboard.Change(transition: .easeInOut(morphDuration), compensates: !(ultra.list.isTracking || ultra.list.isDragging || ultra.list.isDecelerating))
        defer { insetMotion = nil }
        UIView.animate(springDuration: morphDuration, bounce: morphBounce, initialSpringVelocity: 0, delay: 0, options: [.allowUserInteraction, .beginFromCurrentState]) {
            self.view.setNeedsLayout()
            self.view.layoutIfNeeded()
        }
    }

    func agentInputCardDidInvalidateHeight(_ card: AgentInputCardView) {
        if card.animatesHeightChange {
            // The newest row rises with the card's top, not ahead of it.
            insetMotion = insetMotion(easingIn: 0.2)
            defer { insetMotion = nil }
            UIView.animate(withDuration: 0.2) { self.view.setNeedsLayout(); self.view.layoutIfNeeded() }
        } else {
            view.setNeedsLayout()
        }
    }

    func agentInputCardDidPressPrimary(_ card: AgentInputCardView) {
        if card.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, pictures.images.isEmpty, forward == nil {
            guard chat.working, !isReduced else { return }
            let conversation = conversation
            Task { await conversation.abort() }
        } else {
            send()
        }
    }

    func agentInputCardDidPressSend(_ card: AgentInputCardView) { send() }

    /// Return and a hardware keyboard's Tab pick from an open palette.
    func agentInputCardShouldInsertNewline(_ card: AgentInputCardView) -> Bool { !slash.pickOnKey() && !mentions.pickOnKey() }
    func agentInputCardShouldInsertTab(_ card: AgentInputCardView) -> Bool { !slash.pickOnKey() && !mentions.pickOnKey() }

    func agentInputCardDidChangeSelection(_ card: AgentInputCardView) { updateMentions() }

    /// The add button opens the "+" menu: the library, the camera and files.
    func agentInputCardDidPressAdd(_ card: AgentInputCardView) {
        presentAttach(from: self)
    }

    func agentInputCard(_ card: AgentInputCardView, didRemoveAttachment id: String) { pictures.remove(id: id) }

    func agentInputCard(_ card: AgentInputCardView, didSelect key: String, in chip: AgentInputChip) {
        choose(key)
    }

    /// A chip opens its list; with no models yet, they are asked for again.
    func agentInputCard(_ card: AgentInputCardView, didPress chip: AgentInputChip) {
        guard let menus, !reading(chat) || picked != nil else { return session.models.load() }
        picker?.close(animated: false)
        let picker = PickerPresenter(list: chip == .effort ? .effort : .model, card: card, menus: menus, usage: session.models.usage) { [weak self] key in
            self?.choose(key)
        }
        picker.pools = session.models.pools
        followCloudAccount(picker)
        picker.onClose = { [weak self, weak picker] in
            if let self, self.picker === picker { self.picker = nil }
        }
        // Under the navigation bar.
        picker.top = { [weak self] in self?.view.safeAreaInsets.top ?? 0 }
        self.picker = picker
        picker.show(in: view)
        ModelPickers.opened(session.models, mode: mode)
    }

    /// On Happy Cloud, the account this chat is on, read as its list opens,
    /// and the way to move it to another (`/v0/agents/:id/account`). A
    /// cluster without account pinning lists the accounts for their usage.
    private func followCloudAccount(_ picker: PickerPresenter) {
        guard !session.models.pools.isEmpty else { return }
        let client = session.client
        let agentId = media.agentId
        let adopt: @MainActor (CloudChatAccount?) -> Void = { [weak self, weak picker] account in
            self?.cloudAccount = account
            guard let picker else { return }
            picker.pinned = account.flatMap { account in picker.pools.keys.lazy.compactMap { account.member(on: $0) }.first }
        }
        adopt(cloudAccount)
        Task { @MainActor [weak picker] in
            guard let account = try? await client.cloudChatAccount(agentId: agentId), let picker else { return }
            adopt(account)
            picker.onMember = { [weak picker] pool, credential in
                let vendor = credential.flatMap { id in picker?.pools[pool]?.first { $0.id == id }?.vendor }
                Task { @MainActor in
                    let answer: CloudChatAccount?
                    if let credential, let vendor {
                        answer = try? await client.requestCloudChatAccount(agentId: agentId, .init(connectionId: pool, vendor: vendor, credentialId: credential))
                    } else {
                        answer = try? await client.withdrawCloudChatAccount(agentId: agentId)
                    }
                    // A refusal puts the check back where the chat is.
                    var read = answer
                    if read == nil { read = try? await client.cloudChatAccount(agentId: agentId) }
                    if let read { adopt(read) }
                }
            }
        }
    }

    func agentInputCard(_ card: AgentInputCardView, didOpenMenuIn chip: AgentInputChip) {
        ModelPickers.opened(session.models, mode: mode)
    }

    func agentInputCardDidPressStop(_ card: AgentInputCardView) {
        let conversation = conversation
        Task { await conversation.abort() }
    }
}

extension ChatViewController: ChatMediaProviding, ChatFaceProviding {
    var chatMedia: ChatMediaSource? { media }
    var faceImages: Images? { session.images }
}

extension ChatViewController: UIGestureRecognizerDelegate {
    /// Only while a form's field has the keyboard, and never for a touch on
    /// a control (another field, a switch, a menu), which is the control's.
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        guard gestureRecognizer === formTap, formField?.isFirstResponder == true else { return false }
        var view = touch.view
        while let current = view, current !== ultra {
            if current is UIControl || current is UITextView { return false }
            view = current.superview
        }
        return true
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool {
        gestureRecognizer === formTap
    }
}

extension ChatViewController: HoldPreview {
    var holdRows: CGRect { ultra.convert(ultra.rowsBand, to: view) }

    /// Its rows are measured and placed off the main thread, so they show
    /// a few frames after they are given: each frame looks for them.
    func holdWhenShown(_ shown: @escaping () -> Void) {
        if rowsShown { return shown() }
        shownWaiters.append(shown)
        guard shownWatch == nil else { return }
        let watch = CADisplayLink(target: self, selector: #selector(lookForRows))
        watch.add(to: .main, forMode: .common)
        shownWatch = watch
    }

    private var rowsShown: Bool { isViewLoaded && view.window != nil && !ultra.list.loadedItemViews.isEmpty }

    /// Given up on after two seconds: whoever waits has its own limit.
    @objc private func lookForRows() {
        guard let watch = shownWatch else { return }
        if shownSince == nil { shownSince = watch.timestamp }
        let shown = rowsShown
        guard shown || watch.timestamp - (shownSince ?? watch.timestamp) > 2 else { return }
        watch.invalidate()
        shownWatch = nil
        shownSince = nil
        let waiters = shownWaiters
        shownWaiters = []
        if shown { waiters.forEach { $0() } }
    }

    var holdPreviewMoving: Bool { ultra.list.isTracking || ultra.list.isDecelerating }

    /// Scrolled, the conversation opens on what the preview showed last,
    /// as Telegram carries its held chat into the navigation.
    func holdPreviewWillOpen() -> Bool {
        guard previewing, previewDragged, let place = ultra.place else { return false }
        session.scrollPlaces[shownAgentId] = place
        return true
    }
}

extension ChatViewController: GenUIFieldRevealing {
    func genUIReveal(_ view: UIView, above: CGFloat) {
        if view.isDescendant(of: formTray) { return formTray.reveal(view, above: above) }
        ultra.reveal(view, above: above)
    }

    /// A form's field took the keyboard: it is brought clear of the
    /// composer now and, when the keyboard is on its way up, again once it
    /// has carried the composer up. From then on the keyboard is the
    /// screen's to carry away (`hasKeyboard`), as the composer's is.
    func genUIFieldBeganEditing(_ field: UIView, above: CGFloat) {
        formField = field
        formFieldAbove = above
        revealsFormField = keyboardTop >= view.bounds.maxY
        genUIReveal(field, above: above)
    }
}

extension ChatViewController: GenUIMessageActing {
    var genUIClient: AgentClient { session.client }

    func genUIMessage(form action: GenUIAction, key: String, card: GenUICard, ownerOnly: Bool, in block: GenUIBlockView) {
        guard !previewing, case .toolCall(let agentId, _) = card, agentId == media.agentId else { return }
        let tracker = GenUIActionTracker.make(session: session, block: block, key: key, origin: agentId)
        GenUIActionRunner.openForm(action, key: key, card: card, ownerOnly: ownerOnly, in: block, client: session.client, tracker: tracker, from: self)
    }

    func genUIMessage(plugin pluginId: String, installationId: String?, key: String, card: GenUICard, in block: GenUIBlockView) {
        guard !previewing, case .toolCall(let agentId, _) = card, agentId == media.agentId else { return }
        GenUIActionRunner.openPlugin(pluginId, installationId: installationId, key: key, card: card, in: block, session: session, origin: agentId, from: self)
    }

    func genUIMessage(run action: GenUIAction, agentId: String) {
        guard agentId == media.agentId, !previewing, GenUIMessage.enables(action) else { return }
        // Direct Gen UI opens a plugin's page where the server serves plugins; it reports nothing.
        if case .plugin = action, !session.snapshot.references.genUIServed.plugins { return }
        if GenUIActionRunner.run(action, session: session, from: self, agentId: agentId) { return }
        // A Happy link opens what it names, as one in a message does.
        if case .open(let link) = action { return open(link: link) }
        guard case .message(let text) = action else { return }
        Haptics.play(.send)
        followsNewest = true
        ultra.revealNextSend(animated: true)
        let conversation = conversation
        Task { await conversation.send(text: text) }
    }
}

private extension ChatDrawItem {
    /// Where a message's words are drawn: its bubble, text and blocks, not
    /// its pictures.
    var wordsFrame: CGRect? {
        switch self {
        case .box(let box): box.frame
        case .text(_, let frame), .scroller(_, let frame, _, _), .mermaid(_, let frame), .webImage(_, let frame, _), .diff(_, let frame, _, _, _, _), .diffHeader(_, _, let frame): frame
        default: nil
        }
    }
}

#if DEBUG
extension ChatViewController {
    /// For the UI tests (`V2_CHAT_PROBE`): as the transcript's value after
    /// its timing, how the composer kept to a keyboard a finger held part
    /// way down, how far a swipe back moved, and the sideways scrollers on
    /// screen. With `relayout` the screen is laid out again on every
    /// frame, as a reply streaming in lays it out.
    final class ScrollProbe: NSObject {
        weak var screen: ChatViewController?
        var link: CADisplayLink!
        private let relayout: Bool
        private var keyboardFrames = 0
        private var keyboardGap: CGFloat = 0
        private var edgeSamples = 0
        private var contentSamples = 0
        private var edgeTranslation: CGFloat = 0
        private var contentTranslation: CGFloat = 0

        @MainActor init(_ screen: ChatViewController, relayout: Bool) {
            self.screen = screen
            self.relayout = relayout
            super.init()
            link = CADisplayLink(target: self, selector: #selector(tick))
            link.add(to: .main, forMode: .common)
        }

        @MainActor @objc private func tick() {
            guard let screen else { return link.invalidate() }
            if relayout {
                screen.view.setNeedsLayout()
                screen.view.layoutIfNeeded()
            }
            let top = screen.keyboardTracker.frame.minY
            if screen.ownsKeyboard,
               top > screen.keyboardTop + 20, top < screen.view.bounds.maxY - 30 {
                keyboardFrames += 1
                let rest = ChatScreenLayout.CardPlacement.glass.gap
                keyboardGap = max(keyboardGap, abs(top - screen.card.frame.maxY - rest))
            }
            observePop()
            report()
        }

        /// Public recognizer motion while UIKit has an interactive transition.
        /// A cancelled drag must have entered this state, beyond merely leaving
        /// the chat visible after a gesture that never started.
        @MainActor func observePop() {
            guard let screen, screen.transitionCoordinator?.isInteractive == true,
                  let navigation = screen.navigationController else { return }
            var gestures = [(navigation.interactivePopGestureRecognizer, false)]
            if #available(iOS 26.0, *) { gestures.append((navigation.interactiveContentPopGestureRecognizer, true)) }
            for (gesture, content) in gestures {
                guard let pan = gesture as? UIPanGestureRecognizer, pan.state == .began || pan.state == .changed else { continue }
                let x = pan.translation(in: navigation.view).x
                let leading = navigation.view.effectiveUserInterfaceLayoutDirection == .rightToLeft ? -x : x
                guard leading > 0 else { continue }
                if content { contentSamples += 1; contentTranslation = max(contentTranslation, leading) }
                else { edgeSamples += 1; edgeTranslation = max(edgeTranslation, leading) }
            }
        }

        @MainActor func report() {
            guard let screen else { return }
            let list = screen.ultra.list
            list.accessibilityValue = "\(screen.timing) top=\(Int(list.contentInsets.top)) bottom=\(CGFloat(list.contentInsets.bottom)) keyboardFrames=\(keyboardFrames) keyboardGap=\(keyboardGap) guide=\(screen.keyboardTracker.frame.minY) cardBottom=\(screen.card.frame.maxY) popEdge=\(edgeSamples) popContent=\(contentSamples) popEdgeX=\(edgeTranslation) popContentX=\(contentTranslation)\(horizontalScrollers())"  // localization: ignore (test probe)
        }

        @MainActor private func horizontalScrollers() -> String {
            guard let screen, let window = screen.view.window else { return "" }
            let card = screen.card.convert(screen.card.bounds, to: window)
            let top = screen.view.convert(CGPoint(x: 0, y: screen.view.safeAreaInsets.top), to: window).y
            let visible = CGRect(x: 0, y: top, width: window.bounds.width, height: max(0, card.minY - top))
            var fitting: String?
            var wide: String?
            func visit(_ view: UIView) {
                guard !view.isHidden, view.alpha > 0 else { return }
                if let scroller = view as? ChatScrollerView, !scroller.vertical {
                    let frame = scroller.convert(scroller.bounds, to: window).intersection(visible)
                    if !frame.isNull, frame.width > 20, frame.height > 10 {
                        let value = String(format: "%.2f,%.2f,%.2f,%.2f,%.2f,%.2f,%.2f", frame.minX, frame.minY, frame.width, frame.height,
                                           scroller.contentOffset.x, scroller.contentSize.width, scroller.bounds.width)
                        if scroller.contentSize.width > scroller.bounds.width + 1 { wide = wide ?? value }
                        else { fitting = fitting ?? value }
                    }
                }
                for child in view.subviews { visit(child) }
            }
            visit(screen.ultra.list)
            return " hFit=\(fitting ?? "none") hWide=\(wide ?? "none")"
        }
    }
}
#endif

#if DEBUG
extension ChatViewController: ComposeTraced {
    var traceResponder: String {
        card.textView.isFirstResponder ? "composer" : newWorkPanel?.name.isFirstResponder == true ? "name" : "none"
    }
    var traceComposer: UIView? { card }
    var traceComposerRest: CGFloat? {
        ChatScreenLayout(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets), keyboardTop: view.bounds.maxY,
                         maxContentWidth: ContentWidth.maxWidth, tabBar: tabBarHeight, placement: .glass) { [card] _ in card.bounds.height }.card.maxY
    }
    var tracePanel: UIView? { newWorkPanelGone ? nil : newWorkPanel }
    var traceRoom: (top: CGFloat, bottom: CGFloat) { (view.safeAreaInsets.top, card.frame.minY) }
}
#endif

/// What the voice call (`SessionCallTargets`) reaches of this screen: new
/// work's choice before its first message makes it, and the composer's
/// own model pick and send, which leave what is typed here alone.
extension ChatViewController {
    /// New work not made yet: what it will be, as its panel has it; nil
    /// for any other conversation.
    var unmadeChoice: NewTask.Choice? {
        guard creating, let newTask else { return nil }
        return newTask.choice
    }

    /// What the conversation shows now.
    var callSnapshot: ChatSnapshot { chat }

    /// The model, account and effort its next message goes with.
    var callMode: AgentWire.Mode? { mode }

    /// The model picker's pick, made by the call: the chips show it
    /// at once, and the conversation's next message goes with it.
    func pickFromCall(_ next: AgentWire.Mode) async {
        guard next != mode else { return }
        picked = next
        updateChips()
        replan()
        await conversation.setMode(next)
    }

    /// A message the call sends here, as the composer's send does, its
    /// draft and pictures left as they are: new work's first one makes
    /// its task or bot.
    func sendFromCall(id: String, text: String) async -> Bool {
        newWorkPanel?.isLocked = true
        let accepted = await conversation.send(id: id, text: text)
        if !accepted, !newWorkPanelGone { newWorkPanel?.isLocked = false }
        return accepted
    }
}

/// The preview card's own ground, whole and then none of it: the same
/// colour to its own clear, so it draws nothing but the messages going.
final class PreviewFadeView: UIView {
    override class var layerClass: AnyClass { CAGradientLayer.self }

    /// Where, from 0 at the top to 1 at the foot, the ground starts to go.
    var clearFrom: CGFloat = 0 {
        didSet { if clearFrom != oldValue { update() } }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        update()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in
            self.update()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    private func update() {
        guard let layer = layer as? CAGradientLayer else { return }
        let ground = UIColor(Palette.surface).resolvedColor(with: traitCollection)
        layer.colors = [ground.cgColor, ground.cgColor, ground.withAlphaComponent(0).cgColor]
        layer.locations = [0, NSNumber(value: Double(clearFrom)), 1]
    }
}
#endif

#if canImport(UIKit)
/// The transcript on UltraList (`AgentChatUltraList`) asks the screen for
/// the same things the rows it mounts itself do: what a row shows, and
/// what a tap or a press on one means.
extension ChatViewController: MessageFocusing {
    func focus(_ message: HappyLink.Message) -> Bool {
        guard !previewing, case .agent(let agentId) = message.conversation, agentId == media.agentId else { return false }
        unavailable.hide()
        quietFocus = false
        focusMessageId = message.messageId
        focusIfReady()
        return true
    }
}

extension ChatViewController: NoAccessSaying {
    func sayNoAccess() { sayUnavailable(unavailable, Strings.Chat.conversationNoAccess) }
}

extension ChatViewController: AgentChatTranscriptHost {
    func show(_ plan: ChatRowPlan, in view: ChatPlanView) {
        configure(view, plan)
    }

    func placedChunks(of plan: ChatRowPlan, in view: ChatPlanView) {
        reads(view, plan)
    }

    func transcriptScrolled() {
        #if DEBUG || HAPPY_FIXTURES
        GymFrameMeter.noteScroll()
        #endif
        followsNewest = ultra.followsNewest
        updateHeaderEdge()
        updatePreviewFade()
        updateJump()
        tellReadsNewest(moving: ultra.list.isTracking || ultra.list.isDecelerating)
        readLinkPreviews()
        // Read on as the reader scrolls down, not as the list settles on the message opened.
        if ultra.list.isTracking || ultra.list.isDecelerating { loadNewerIfNear() }
    }

    func transcriptWillBeginDragging() {
        if previewing { previewDragged = true }
        beginKeyboardDrag()
    }

    func transcriptDidEndDragging() {
        endKeyboardDrag()
    }

    /// The header's scrim, none with nothing under the bar: the
    /// transcript's distance past its oldest row.
    private func updateHeaderEdge() {
        guard !previewing else { return }
        let under = ultra.distanceFromOldest

        transcriptHeaderScrim.presence = HeaderScrim.presence(scrolledUnder: under)
    }

    func transcriptTapped(_ action: ChatRowAction) {
        act(action)
    }

    func transcriptOpened(_ url: String) {
        open(link: url)
    }

    func transcriptHeld(_ action: ChatRowAction, in view: UIView, frame: CGRect, at point: CGPoint) {
        // A message lifts, Telegram's way, with Copy and Select.
        // A picture, recording or file lifts the message it is in, with what
        // it offers as a file under the message's own actions.
        if !previewing, let plan = (view as? ChatPlanView)?.plan, let window = view.window {
            let selection: ChatSelectable?
            var fileActions: [MenuItem] = []
            switch action {
            case .copyMenu, .markdownSelectable:
                selection = plan.selection
            case .openMedia(let key):
                let media = media
                selection = media.exportOffered(key).map { offered in
                    fileActions = MediaExport.menuItems(offered, host: self, source: view, rect: frame) { await media.shareable(key) }
                    return plan.lifting(held: frame)
                }
            default:
                selection = nil
            }
            if let selection {
                let transcript = ultra
                let actions = [replyItem(forPlan: plan.id), forwardItem(forPlan: plan.id), packItem(plan), share(forPlan: plan.id), pinItem(forPlan: plan.id), receiptsItem(forPlan: plan.id)].compactMap { $0 }
                let reactions = liftReactions(forPlan: plan.id)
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
        }
        if case .openMedia(let key) = action, let offered = media.exportOffered(key) {
            let label = media.media(key)?.item.name
            let media = media
            // The message's Share… (else its Copy link) first, then the file's own.
            let plan = previewing ? nil : (view as? ChatPlanView)?.plan
            let held = plan.flatMap { share(forPlan: $0.id) }
            let sheet = MediaExport.sheet(offered, title: label, host: self, source: view, rect: frame, file: { await media.shareable(key) }, share: held, reply: plan.flatMap { replyItem(forPlan: $0.id) }, forward: plan.flatMap { forwardItem(forPlan: $0.id) })
            present(sheet, animated: true)
            return
        }
        hold(action)
    }
}
#endif

#if canImport(UIKit)
extension ChatViewController: WidgetActing {
    /// A widget an agent presented runs its links here; a preview runs none.
    var widgetSession: Session? { previewing ? nil : session }
}
#endif
