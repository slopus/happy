#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// The screen a transcript's rows belong to: it planned them, and a row's
/// cards, media and what VoiceOver reads of it are still its to set.
@MainActor
protocol AgentChatTranscriptHost: AnyObject {
    /// `view` is to show `plan`.
    func show(_ plan: ChatRowPlan, in view: ChatPlanView)
    /// A tall row's chunks came or went: what is over them, and what
    /// VoiceOver reads of them, is to be placed again.
    func placedChunks(of plan: ChatRowPlan, in view: ChatPlanView)
    func transcriptScrolled()
    func transcriptWillBeginDragging()
    func transcriptDidEndDragging()
    func transcriptTapped(_ action: ChatRowAction)
    func transcriptOpened(_ url: String)
    func transcriptHeld(_ action: ChatRowAction, in view: UIView, frame: CGRect, at point: CGPoint)
}

/// The agents' transcript on UltraList. Each row is drawn by a
/// `ChatPlanView` from its plan, which the screen shows (`show`), so its
/// cards, media, hit testing and VoiceOver are the screen's; the library
/// keeps the rows near the screen and moves them.
///
/// The list stands the natural way up, as the sessions' chat does
/// (`ChatListView`): the intro and the oldest row at the top, the newest
/// at the foot, resting on the composer (`bottomGravity`). The screen
/// plans them oldest first and hands them over that way.
///
/// The list keeps the reader's place itself. At the newest row a reply
/// still streaming is followed by `followBudget`, two lines of text, from
/// its first words on, and then the list holds still until the reader is
/// back at the foot (`ChatFollow`). A finished row arriving there comes
/// into view whole, and a send of the person's own always does
/// (`revealNextSend`).
@MainActor
final class AgentChatUltraList: UIView {
    let replySwipe = ReplySwipe()
    let list = UltraListView(engineMode: .keyframe)
    weak var host: AgentChatTranscriptHost?
    /// The reader reached the oldest row the conversation has read: there
    /// may be more behind it.
    var onReachedOldest: (() -> Void)?
    /// The plan IDs of the rows on screen now, as the list reports them.
    private(set) var onScreen = ShownRows()
    /// A row came on screen.
    var onRowShown: ((String) -> Void)?
    private(set) var isActive = true
    private var rows: [String: AgentChatRow] = [:]
    /// How far each row's foot is from the newest end: the list keeps only
    /// a window of rows, so their places are worked out here.
    private var starts: [String: CGFloat] = [:]
    private var revision: UInt64 = 0
    private var insets = UIEdgeInsets.zero
    private var viewportSize = CGSize.zero
    private var contentHeight: CGFloat = 0
    /// The room between the rows and this view's edges, which a wide
    /// table's strip runs through (`ScreenStrip`).
    private(set) var sides = LayoutInsets.zero {
        didSet {
            guard sides != oldValue else { return }
            for case let view as AgentChatRowView in list.loadedItemViews { view.takeSides() }
        }
    }
    /// What the list was last given: its rows, and the room a preview's
    /// newest row was placed in.
    private struct Submission: Equatable {
        struct Row: Equatable { var identity: String; var revision: UInt64 }
        var rows: [Row]
        var room: CGFloat?
    }
    private var submitted: Submission?
    /// The newest row is at the foot and the reader is on it, or near
    /// enough (`followThreshold`).
    private(set) var followsNewest = true
    /// The person sent a message: the next pass that brings a new newest
    /// row scrolls it fully into view.
    private var revealsSend = false

    /// The reader opened or folded something: the pass that shows it
    /// stops following too, whatever moved the list since the tap.
    private var holdsPlace = false
    /// The next pass keeps the newest row on the composer (`keepNewest`).
    private var keepsNewest = false
    /// How far the list follows the newest row growing by itself
    /// (`ChatFollow.budget`).
    var followBudget: CGFloat = ChatFollow.budget(body: ChatTextStyles.text, scale: .standard) {
        didSet {
            guard followBudget != oldValue else { return }
            list.bottomGravity = ListBottomGravity(followBudget: Double(followBudget))
        }
    }
    /// The agent is at work and its newest row is its words, still
    /// arriving: followed as growth, within the budget.
    private var streams = false
    /// A preview's: the newest row, taller than the room it has, shows
    /// from its start rather than its end.
    var showsNewestFromItsStart = false
    /// Where the reader left a conversation: the row read at the top and
    /// how far its top was below the top inset. Not an offset, as rows
    /// above it may come or go before it is opened again.
    struct Place {
        var rowId: String
        var top: CGFloat
    }
    /// Where the reader left this conversation last (`Session.scrollPlaces`):
    /// the first pass with rows opens there rather than on the newest row,
    /// if the row is among them. A send or a jump to the newest row first
    /// lets it go.
    var opensAt: Place?
    /// As close to the newest row as counts as on it.
    static let followThreshold: CGFloat = 24
    /// A send flying in from the composer: the row it waits for is
    /// veiled from the pass that inserts it until the copy lands.
    var flight: ChatSendFlight? {
        didSet {
            oldValue?.cancel()
            flight?.onFinish = { [weak self, weak flight] in
                guard let self, self.flight === flight else { return }
                self.flight = nil
                self.unveil()
            }
        }
    }
    private(set) var veiled: String?
    /// A reply still arriving comes out a character at a time.
    let reveal = ChatRevealDriver()
    /// What `apply` was last handed, to hand over again as a revealing
    /// row grows a line.
    private var latest: (plans: [ChatRowPlan], intro: (view: UIView, height: CGFloat)?)?
    /// Rows planned again at a new width for the pass that shows it
    /// (`showInPlace`), by identity, each with the plan it stands in for:
    /// the screen's own plans at that width replace them.
    private var inPlace: [String: (replaces: ChatRowPlan, plan: ChatRowPlan)] = [:]

    /// The rows near the screen, by plan ID, newest first: those the list
    /// has loaded and a few past them, which a new width may bring on.
    var planIDsNearScreen: [String] {
        let loaded = list.loadedIndexRange
        guard !loaded.isEmpty else { return [] }
        return (max(0, loaded.lowerBound - 8)..<loaded.upperBound).reversed().compactMap { (list.items[$0] as? AgentChatRow)?.plan.id }
    }

    /// `plans`, by plan ID, made at a new width for the rows shown now: the
    /// pass that lays the rows out at that width shows them (`AgentChatRowView.update`).
    /// A row coming out as it streams keeps its plan.
    func showInPlace(_ plans: [String: ChatRowPlan]) {
        for row in rows.values {
            guard let plan = plans[row.plan.id], plan !== row.plan, !reveal.isRevealing(row.identity) else { continue }
            inPlace[row.identity] = (row.plan, plan)
        }
    }

    /// The plan `row` shows at a new width, if one was made for it.
    func inPlacePlan(for row: AgentChatRow) -> ChatRowPlan? {
        inPlace[row.identity].flatMap { $0.replaces === row.plan ? $0.plan : nil }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        list.bottomGravity = ListBottomGravity(followBudget: Double(followBudget))
        list.keyboardDismissMode = .interactive
        list.accessibilityIdentifier = "transcript"
        list.onScroll = { [weak self] _ in self?.scrolled() }
        list.onVisibleWindowChanged = { [weak self] in self?.scrolled() }
        list.willBeginDragging = { [weak self] in self?.host?.transcriptWillBeginDragging() }
        list.didEndDragging = { [weak self] in self?.host?.transcriptDidEndDragging() }
        list.onLoadedEdgeReached = { [weak self] edge in
            guard let self, isActive, edge == .top else { return }
            onReachedOldest?()
        }
        // The rows stand inside the safe area's sides, but a wide table runs
        // through them: this view cuts at its own edges, not the list's.
        clipsToBounds = true
        list.clipsToBounds = false
        addSubview(list)
        addGestureRecognizer(replySwipe)
        func deferPan(_ view: UIView) {
            for case let pan as UIPanGestureRecognizer in view.gestureRecognizers ?? [] { pan.require(toFail: replySwipe) }
            view.subviews.forEach(deferPan)
        }
        deferPan(list)
        reveal.host = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func layoutSubviews() {
        super.layoutSubviews()
        // Then where the screen puts the rows (`setViewport`).
        if viewportSize == .zero { list.frame = bounds }
    }

    /// A preview's rows are only read: a touch on them drags the list and
    /// reaches nothing in a row, so a tap falls through to what holds it.
    var onlyScrolls = false

    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        if onlyScrolls, hit != nil { return list.scrollGestureHostView }
        if hit === self, let strip = strip(at: point) { return strip }
        return list.takingMargins(hit, of: self)
    }

    /// The wide table under `point` in the margins beside the list: it
    /// scrolls from there as from its row.
    private func strip(at point: CGPoint) -> UIView? {
        for case let view as AgentChatRowView in list.loadedItemViews where !view.isLifted {
            let inside = view.convert(point, from: self)
            guard inside.y >= 0, inside.y < view.bounds.height else { continue }
            if let strip = view.canvas.scroller(at: view.canvas.convert(point, from: self)) { return strip }
        }
        return nil
    }

    /// The room the rows have between the bar and the composer.
    var viewportHeight: CGFloat { max(0, bounds.height - insets.top - insets.bottom) }

    /// Where the rows show, between the insets.
    var rowsBand: CGRect { CGRect(x: 0, y: insets.top, width: bounds.width, height: viewportHeight) }

    var distanceFromOldest: CGFloat { max(0, contentHeight - viewportHeight - distanceFromNewest) }

    /// How far the reader is from the newest row, which is at the foot:
    /// zero on it, growing as they read up into history
    /// (`ChatUltraListAdapter.visibleMinY`).
    var distanceFromNewest: CGFloat {
        // The list's own while its end is loaded: rows laid out again at a
        // new width hold their old starts until the new plans come.
        if let distance = list.distanceFromBottom { return distance }
        for index in list.loadedIndexRange {
            guard let row = list.items[index] as? AgentChatRow,
                  let start = starts[row.identity],
                  let frame = list.settledFrame(at: index) else { continue }
            return ChatListPosition.distanceFromNewest(rowStart: start, rowMaxY: frame.maxY, viewportHeight: viewportSize.height, bottomInset: insets.bottom)
        }
        return 0
    }

    /// The rows stand in `frame`, in this view: all of it but the safe
    /// area's sides (`ChatScreenLayout.list`), so a phone held sideways
    /// keeps them off the camera while the view runs edge to edge. A touch
    /// in those margins drags the list.
    func setViewport(frame: CGRect, insets: UIEdgeInsets, keyboard: ChatUltraKeyboard.Change? = nil, visibleTop: Bool = false) {
        let size = frame.size
        guard size.width > 0, size.height > 0 else { return }
        // UltraView measures its loaded edge from the frame. On Cloud a
        // first row hidden behind the bar can otherwise page in a whole
        // older run on open. Keep using the edge for every way of scrolling.
        let margin = visibleTop ? insets.top : 0
        if list.loadedEdgeMargin != margin { list.loadedEdgeMargin = margin }
        sides = LayoutInsets(left: max(0, frame.minX), right: max(0, bounds.width - frame.maxX))
        let sizeChanged = viewportSize != size
        let changed = self.insets != insets || sizeChanged
        if abs(viewportSize.width - size.width) > 0.5 {
            // New insets first, at the old width, then the new width alone:
            // the rows the change puts on screen are laid out again in
            // place (`showInPlace`), where the new insets put them, on the
            // curve of the animation it is in.
            if self.insets != insets {
                self.insets = insets
                // A new size keeps the row read at the top where it is,
                // not the distance from the composer.
                list.applyChanges(newInsets: .init(top: insets.top, bottom: insets.bottom), anchorMode: .preserveVisibleContent,
                                  compensatesInsetChange: keyboard?.compensates ?? false, transition: keyboard?.transition ?? .none)
            }
            let shown = shownRows()
            list.resize(to: frame)
            viewportSize = size
            slideRows(from: shown)
            flight?.follow(in: list)
            return
        }
        self.insets = insets
        viewportSize = size
        // Another height alone (an iPad turned with this panel as wide as it
        // was): the list has to be that high itself, or its next layout
        // takes the old height back and its end stands under the composer.
        if sizeChanged { list.resize(to: frame) } else if list.frame.origin != frame.origin { list.frame.origin = frame.origin }
        guard changed else {
            if keyboard?.finishes == true { list.finishViewportTransition() }
            return
        }
        list.applyChanges(newSize: keyboard == nil || sizeChanged ? size : nil,
                          newInsets: .init(top: insets.top, bottom: insets.bottom),
                          anchorMode: .preserveVisibleContent,
                          compensatesInsetChange: keyboard?.compensates ?? !list.isTracking,
                          transition: keyboard?.transition ?? .none)
        flight?.follow(in: list)
    }

    /// What a row view showed before a new width: its plan, how far a slide
    /// still under way had it from its place, and a picture of it if its
    /// words wrap anew.
    fileprivate struct ShownRow {
        var plan: ChatRowPlan
        var offset: CGFloat = 0
        var picture: UIView?
    }

    private func shownRows() -> [String: ShownRow] {
        guard window != nil, UIView.inheritedAnimationDuration > 0 else { return [:] }
        var shown: [String: ShownRow] = [:]
        for case let view as AgentChatRowView in list.loadedItemViews {
            shown[view.row.identity] = ShownRow(plan: view.plan, offset: view.slideOffset, picture: inPlacePlan(for: view.row).flatMap { view.picture(before: $0, in: self) })
        }
        return shown
    }

    /// Another width in an animation: each row draws itself for it at once,
    /// while its box still grows or narrows on the panel's curve. What a
    /// message stands by (its bubble's trailing edge, an agent's words'
    /// leading one) starts from where it was and goes with the box.
    private func slideRows(from shown: [String: ShownRow]) {
        let timing = window != nil && UIView.inheritedAnimationDuration > 0 ? resizeTiming : nil
        for case let view as AgentChatRowView in list.loadedItemViews {
            guard let timing else { view.stopSliding(); continue }
            // A row the new width brings on was laid out, unseen, at the old one.
            view.slide(from: shown[view.row.identity] ?? ShownRow(plan: view.row.plan), timing: timing)
        }
    }

    /// The curve the list's rows change width on, which is that of its own
    /// change (UltraView's `inheritedResizeTransition`).
    private var resizeTiming: CABasicAnimation {
        let own = (list.layer.animationKeys() ?? []).lazy.compactMap { self.list.layer.animation(forKey: $0) as? CABasicAnimation }
            .first { ["bounds", "bounds.size", "position"].contains($0.keyPath ?? "") && $0.duration > 0 }
        if let copy = own?.copy() as? CABasicAnimation {
            copy.delegate = nil
            copy.beginTime = 0
            copy.timeOffset = 0
            return copy
        }
        let plain = CABasicAnimation()
        plain.duration = UIView.inheritedAnimationDuration
        plain.timingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        return plain
    }

    /// The conversation's rows, oldest first as the screen plans them,
    /// and the intro that opens it, which the screen has laid out. A row
    /// whose plan has not changed keeps the view it had, drawn as it was:
    /// only a new plan is shown again.
    ///
    /// The intro goes in first, at the top, scrolling away as the rows
    /// under it fill the screen.
    /// `animated` eases rows in while the newest is followed; `moves` eases
    /// a turn opening or folding wherever the reader is, the rows they see
    /// staying put. `streaming`: the agent is at work, so its newest words
    /// may grow, and come out as they do (`ChatRevealDriver`). The last
    /// `queued` rows are the person's sends waiting under the work: the
    /// agent's newest row is the one above them.
    func apply(_ plans: [ChatRowPlan], intro: (view: UIView, height: CGFloat)? = nil, animated: Bool = false, moves: Bool = false, streaming: Bool = false, queued: Int = 0) {
        if isActive { startReveals(plans.dropLast(queued), streaming: streaming) }
        latest = (plans, intro)
        streams = streaming && plans.last?.revealable == true
        submit(plans, intro: intro, transition: (animated || moves) && !UIAccessibility.isReduceMotionEnabled ? .easeInOut(0.2) : .none, followOnly: !moves)
    }

    /// Only the newest row comes out as it streams, and only with words
    /// that arrive while the chat is on screen; any other finishes coming
    /// out (`RevealFocus`).
    private func startReveals(_ plans: ArraySlice<ChatRowPlan>, streaming: Bool) {
        var focus: [RevealFocus.Row] = []
        focus.reserveCapacity(plans.count)
        for plan in plans {
            let identity = "chat:row:\(plan.id)"
            focus.append(.init(id: identity, revealable: plan.revealable, change: ChatRevealMapping.change(from: rows[identity]?.plan, to: plan)))
        }
        let steps = reveal.focus(focus, streaming: streaming, onScreen: window != nil)
        // The rows revealing are at the newest end, where the search starts.
        func plan(_ identity: String) -> ChatRowPlan? {
            let id = identity.dropFirst("chat:row:".count)
            return plans.last { $0.revealable && $0.id == id }
        }
        _ = reveal.perform(steps, plan: plan, previous: { [rows] in rows[$0]?.plan })
        reveal.keep { plan($0) != nil }
    }

    /// Rows of someone else's that grow in as the pass mounting them shows
    /// them (`ArrivalMotion`), with their delays and when they were marked:
    /// a row the pass doesn't mount soon is no arrival any more.
    private var arrivals: [String: (delay: Double, at: CFTimeInterval)] = [:]

    /// `identity`'s growth, once, if it is arriving.
    func takeArrival(_ identity: String) -> Double? {
        guard let arrival = arrivals.removeValue(forKey: identity), CACurrentMediaTime() - arrival.at < 0.5 else { return nil }
        return arrival.delay
    }

    /// The row a mention or a link opened on, and when its glow began.
    private var glowing: (identity: String, at: CFTimeInterval)?

    /// `identity`'s glow, once, with how far into it the row comes on screen.
    func takeGlow(_ identity: String) -> CFTimeInterval? {
        guard let glowing, glowing.identity == identity else { return nil }
        self.glowing = nil
        let elapsed = CACurrentMediaTime() - glowing.at
        return elapsed < ChatFocus.glowDuration ? elapsed : nil
    }

    /// Brings `messageId`'s row to the middle of the screen and lights it
    /// once (`ChatFocus`); false while no row here is it.
    @discardableResult
    func focus(_ messageId: String) -> Bool {
        guard viewportHeight > 0 else { return false }
        let identity = "chat:row:\(messageId)"
        guard let index = list.items.firstIndex(where: { $0.identity == identity || $0.identity.hasPrefix(identity + ":") }),
              let row = list.items[index] as? AgentChatRow else { return false }
        followsNewest = false
        opensAt = nil
        glowing = (row.identity, CACurrentMediaTime())
        let top = ChatFocus.top(rowHeight: row.height, visibleHeight: viewportHeight)
        list.scrollTo(ListScrollTarget(index: index, identity: row.identity, pointOffset: Double(top)),
                      transition: UIAccessibility.isReduceMotionEnabled ? .none : .uiKitScroll())
        // On screen already: it lights where it is.
        if let view = list.loadedItemViews.lazy.compactMap({ $0 as? AgentChatRowView }).first(where: { $0.row.identity == row.identity }),
           let elapsed = takeGlow(row.identity) {
            view.glow(elapsed: elapsed)
        }
        return true
    }

    private func submit(_ plans: [ChatRowPlan], intro: (view: UIView, height: CGFloat)?, transition: ListTransition, followOnly: Bool) {
        let known = rows
        var items: [any ListRow] = []
        var next: [String: AgentChatRow] = [:]
        var places: [String: CGFloat] = [:]
        var start: CGFloat = 0
        // What moves: a row's height or the rows there are, and of that, a
        // revealing row growing a line.
        var moved = false
        var grew = false
        items.reserveCapacity(plans.count + 1)
        var landing: (identity: String, plan: ChatRowPlan)?
        let streamingIdentity = plans.last.map { "chat:row:\($0.id)" }
        // Worked out newest first, from the foot, then turned the natural
        // way up.
        for plan in plans.reversed() {
            let identity = "chat:row:\(plan.id)"
            if rows[identity] == nil, landing == nil, let flight, flight.awaits(plan) {
                landing = (identity, plan)
                veiled = identity
            }
            // A row coming out is as tall as what of it shows.
            let revealing = reveal.height(identity)
            let height = revealing ?? plan.size.height
            if let kept = rows[identity], kept.height != height {
                if revealing != nil { grew = true } else { moved = true }
            }
            let row: AgentChatRow
            if let kept = rows[identity], kept.plan === plan, kept.height == height {
                row = kept
            } else {
                // A revision is never reused, even where an identity comes back.
                revision &+= 1
                row = AgentChatRow(identity: identity, revision: revision, plan: plan, height: height, transcript: self,
                                   isStreaming: streams && identity == streamingIdentity)
            }
            next[identity] = row
            places[identity] = start
            start += height
            items.append(row)
        }
        // A send of the person's own, once its row is in, comes fully into view.
        let newest = items.first?.identity
        let reveals = revealsSend && newest.map { rows[$0] == nil } == true
        if reveals { revealsSend = false }
        rows = next
        starts = places
        // The screen's plans replace what a width change made.
        inPlace = inPlace.filter { next[$0.key]?.plan === $0.value.replaces }
        if let intro {
            items.append(AgentChatIntroRow(content: intro.view, height: intro.height))
            start += intro.height
        }
        items.reverse()
        if contentHeight != start || submitted?.rows.map(\.identity) != items.map(\.identity) { moved = true }
        contentHeight = start
        // The screen hands its rows over on every layout, the keyboard's
        // included. The same rows again are no pass: one would land the
        // viewport's keyboard motion where it ends, at once.
        let submission = Submission(rows: items.map { .init(identity: $0.identity, revision: $0.revision) },
                                    room: showsNewestFromItsStart ? viewportHeight : nil)
        // A place to open on goes in with the first rows the viewport can
        // take, even the same rows handed over again.
        let opens = opensAt != nil && !plans.isEmpty && viewportSize.height > 0
        guard submission != submitted || !transition.isImmediate || opens else { return }
        submitted = submission
        if keepsNewest { keepsNewest = followsNewest }
        defer { keepsNewest = false }
        if holdsPlace {
            holdsPlace = false
            list.stopFollowingBottom()
        }
        let follows = list.isFollowingBottom || reveals
        let target: ListScrollTarget?
        if showsNewestFromItsStart, let newest = items.indices.last {
            // The newest row's top at the top of the room, or its foot on
            // the composer when it is shorter than the room.
            let room = Double(viewportHeight)
            target = .init(index: newest, identity: items[newest].identity, resolve: { height, _ in max(0, room - height) })
        } else if opens, let place = opensAt {
            // Back where the reader left it, or on its newest row if that
            // row is gone.
            opensAt = nil
            let identity = "chat:row:\(place.rowId)"
            target = items.firstIndex { $0.identity == identity }.map { .init(index: $0, identity: identity, pointOffset: Double(place.top)) } ?? .bottom
        } else {
            // The conversation opens on its newest row.
            target = reveals || keepsNewest || list.items.isEmpty ? .bottom : nil
        }
        let eased: ListTransition = if landing != nil && follows {
            // The rows above make room as the send flies in.
            ChatSendFlight.Motion.list
        } else {
            followOnly && !follows ? .none : transition
        }
        arrivals = [:]
        // A pass may be immediate (a reply's first words come out on
        // their own clock): the row's growth is its own, either way.
        if follows, !UIAccessibility.isReduceMotionEnabled {
            let now = CACurrentMediaTime()
            let grown = ArrivalMotion.arrivals(plans.suffix(ArrivalMotion.maxRows + 1).map { plan in
                let identity = "chat:row:\(plan.id)"
                // Another person's message, or an agent's words: once, as
                // the row first shows, however its reply goes on streaming.
                return (id: identity, grows: plan.fromAnotherPerson || plan.revealable, known: known[identity] != nil)
            })
            arrivals = grown.filter { $0.key != landing?.identity }.mapValues { (delay: $0, at: now) }
        }
        list.applyChanges(items: items, newSize: viewportSize,
                          newInsets: .init(top: insets.top, bottom: insets.bottom),
                          scrollTo: target,
                          anchorMode: .preserveVisibleContent,
                          transition: Self.transition(eased, moved: moved, grew: grew))
        if let landing { land(landing.identity, plan: landing.plan) }
    }

    /// Flies the send in over its row once the pass placed it.
    private func land(_ identity: String, plan: ChatRowPlan) {
        list.performAfterCurrentPass { [weak self] in
            guard let self, let flight, veiled == identity else { return }
            guard let index = list.items.firstIndex(where: { $0.identity == identity }),
                  let view = list.loadedItemView(at: index) as? AgentChatRowView else {
                flight.cancel()
                return
            }
            flight.land(on: view, plan: plan, drawn: { [weak view] in view?.canvas.isDrawn ?? true }, reveal: { [weak self] in self?.unveil() })
        }
    }

    private func unveil() {
        guard let identity = veiled else { return }
        veiled = nil
        guard let index = list.items.firstIndex(where: { $0.identity == identity }) else { return }
        (list.loadedItemView(at: index) as? AgentChatRowView)?.canvas.veiled = false
    }

    /// A pass's motion: a revealing row growing a line takes Telegram's
    /// 0.15 s even in a pass that would land at once; a pass that moves
    /// nothing lands at once, so it never retimes a growth in flight onto
    /// a curve of its own.
    static func transition(_ transition: ListTransition, moved: Bool, grew: Bool) -> ListTransition {
        if UIAccessibility.isReduceMotionEnabled { return .none }
        if transition.isImmediate { return grew ? .easeInOut(StreamingRevealMotion.heightDuration) : .none }
        return moved || grew ? transition : .none
    }

    /// The plan whose message is lifted over the chat (`MessageLiftOverlay`):
    /// its row draws nothing meanwhile, whatever view shows it.
    var liftedId: String? {
        didSet {
            guard liftedId != oldValue else { return }
            for case let view as AgentChatRowView in list.loadedItemViews { view.isLifted = view.row.plan.id == liftedId }
        }
    }

    /// The rows loaded now, each plan's ID and where its row is, in
    /// `view`'s coordinates.
    func loadedRowFrames(in view: UIView) -> [(id: String, frame: CGRect)] {
        list.loadedItemViews.compactMap { $0 as? AgentChatRowView }.map { ($0.row.plan.id, view.convert($0.bounds, from: $0)) }
    }

    /// The view plan `id` is drawn in now, in its coordinates, if on screen.
    func canvas(forPlan id: String) -> ChatPlanView? {
        list.loadedItemViews.lazy.compactMap { $0 as? AgentChatRowView }.first { $0.row.plan.id == id }?.canvas
    }

    /// Back to the newest row, following what grows there again.
    func scrollToNewest(animated: Bool) {
        followsNewest = true
        opensAt = nil
        list.scrollToBottom(animated: animated && !UIAccessibility.isReduceMotionEnabled)
    }

    /// The person sent a message: back to the newest row now, and the row
    /// it brings brought fully into view when it comes (`SendFollow`).
    func revealNextSend(animated: Bool) {
        revealsSend = true
        scrollToNewest(animated: animated)
    }

    /// Puts the foot of the visible area `distance` from the newest end,
    /// by the row there (`ChatListPosition.rowTop`), or at the top past
    /// the oldest row.
    func scroll(toDistanceFromNewest distance: CGFloat) {
        followsNewest = false
        let distance = max(0, distance)
        for index in list.items.indices.reversed() {
            guard let row = list.items[index] as? AgentChatRow, let start = starts[row.identity], start + row.height > distance else { continue }
            let top = ChatListPosition.rowTop(rowStart: start, rowHeight: row.height, distance: distance, visibleHeight: viewportHeight)
            list.scrollTo(.init(index: index, pointOffset: Double(top)), transition: .none)
            return
        }
        list.scrollToTop(animated: false)
    }

    /// The row read at the top of the screen and where its top is, for
    /// opening there again; nil at the newest row, which a conversation
    /// opens on anyway.
    var place: Place? {
        guard distanceFromNewest > Self.followThreshold else { return nil }
        for index in list.loadedIndexRange {
            guard let row = list.items[index] as? AgentChatRow, let frame = list.settledFrame(at: index), frame.maxY > insets.top else { continue }
            return Place(rowId: row.plan.id, top: frame.minY - insets.top)
        }
        return nil
    }

    /// Brings `view`, inside one of the rows (a form's field), and `above`
    /// over it into the rows' visible band, `margin` clear of its edges, by
    /// moving its row.
    func reveal(_ view: UIView, above: CGFloat = 0, margin: CGFloat = 16) {
        guard view.window != nil else { return }
        var frame = view.convert(view.bounds, to: list)
        frame.origin.y -= above
        frame.size.height += above
        let top = insets.top + margin
        let bottom = list.bounds.height - insets.bottom - margin
        let delta = frame.height > bottom - top || frame.minY < top ? frame.minY - top : max(0, frame.maxY - bottom)
        guard abs(delta) > 0.5 else { return }
        for index in list.loadedIndexRange {
            guard let rowView = list.loadedItemView(at: index), view.isDescendant(of: rowView),
                  let row = list.items[index] as? AgentChatRow else { continue }
            let rowTop = rowView.convert(rowView.bounds, to: list).minY - insets.top
            followsNewest = false
            list.scrollTo(ListScrollTarget(index: index, identity: row.identity, pointOffset: Double(rowTop - delta)), transition: .uiKitScroll())
            return
        }
    }

    /// Something grows in rows already shown that the reader didn't ask
    /// for (a web link's card coming in its bubble): at the newest row, the
    /// next pass keeps it on the composer, however much it grows, rather
    /// than the screen holding still past `followBudget`.
    func keepNewest() {
        if followsNewest { keepsNewest = true }
    }

    /// The reader opened or folded something: it grows or shrinks under
    /// their finger, the rows above it holding still, not the newest row.
    func holdPlace() {
        followsNewest = false
        holdsPlace = true
        list.stopFollowingBottom()
    }

    func rowVisibility(_ id: String, shown: Bool) {
        if onScreen.update(id, shown: shown) { onRowShown?(id) }
    }

    private func scrolled() {
        guard isActive else { return }
        followsNewest = distanceFromNewest <= Self.followThreshold
        host?.transcriptScrolled()
    }

    /// Let go of: the rows go, and nothing of this list answers a touch.
    func deactivate() {
        onRowShown = nil
        flight = nil
        isActive = false
        host = nil
        list.onScroll = nil
        list.onVisibleWindowChanged = nil
        list.willBeginDragging = nil
        list.didEndDragging = nil
        reveal.stopAll()
        list.applyChanges(items: [], transition: .none)
        submitted = nil
        latest = nil
        rows.removeAll()
        removeFromSuperview()
    }

    fileprivate func tapped(_ action: ChatRowAction) {
        guard isActive else { return }
        host?.transcriptTapped(action)
    }

    fileprivate func opened(_ url: String) {
        guard isActive else { return }
        host?.transcriptOpened(url)
    }

    fileprivate func held(_ action: ChatRowAction, in view: UIView, frame: CGRect, at point: CGPoint) {
        guard isActive else { return }
        host?.transcriptHeld(action, in: view, frame: frame, at: point)
    }

    fileprivate func show(_ plan: ChatRowPlan, in view: ChatPlanView) {
        guard isActive else { return }
        host?.show(plan, in: view)
    }

    fileprivate func placedChunks(of plan: ChatRowPlan, in view: ChatPlanView) {
        guard isActive else { return }
        host?.placedChunks(of: plan, in: view)
    }
}

extension AgentChatUltraList: ChatRevealHost {
    func revealPresenter(_ identity: String) -> ChatRevealPresenter? {
        guard let index = list.items.firstIndex(where: { $0.identity == identity }) else { return nil }
        return (list.loadedItemView(at: index) as? AgentChatRowView)?.reveal
    }

    /// A reply came onto a new line: the row grows on Telegram's 0.15 s,
    /// followed while the list follows the newest row, below the fold once
    /// it has stopped.
    func revealHeightsChanged() {
        guard isActive, let latest else { return }
        submit(latest.plans, intro: latest.intro, transition: .easeInOut(StreamingRevealMotion.heightDuration), followOnly: false)
    }
}

/// The conversation's intro, which the screen lays out and owns: the row
/// only gives it the width and the height it asked for.
@MainActor
private struct AgentChatIntroRow: ListRow {
    let identity = "chat:intro"
    let content: UIView
    let height: CGFloat
    var revision: UInt64 { UInt64(height.rounded()) }
    func makeView() -> ListRowView { AgentChatIntroView(content: content, height: height) }
    func apply(to view: ListRowView, transition: ListTransition) {
        (view as? AgentChatIntroView)?.height = height
    }
}

@MainActor
private final class AgentChatIntroView: ListRowView {
    private let content: UIView
    var height: CGFloat

    init(content: UIView, height: CGFloat) {
        self.content = content
        self.height = height
        super.init(frame: .zero)
        addSubview(content)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    override func layoutSubviews() {
        super.layoutSubviews()
        content.frame = bounds
    }

    override func update(width: Double, transition: ListTransition) -> Double { height }
}

/// One planned row. The plan is already measured, so the row has nothing
/// to measure: it is as tall as its plan says.
@MainActor
final class AgentChatRow: ListRow {
    let identity: String
    let revision: UInt64
    let plan: ChatRowPlan
    /// The plan's height, or less while its words are coming out.
    let height: CGFloat
    /// The agent's words still arriving. Arriving at the foot they are
    /// followed as growth, by the budget; a finished row comes into view
    /// whole.
    let isStreaming: Bool
    /// The person's own message, sent or queued under the agent's work:
    /// the newest of them, last at the foot, stays on the composer while
    /// the reply above it grows (`ChatRowPlan.mine`).
    var pinsToBottomEdge: Bool { plan.mine }
    weak var transcript: AgentChatUltraList?

    init(identity: String, revision: UInt64, plan: ChatRowPlan, height: CGFloat? = nil, transcript: AgentChatUltraList, isStreaming: Bool = false) {
        self.isStreaming = isStreaming
        self.identity = identity
        self.revision = revision
        self.plan = plan
        self.height = height ?? plan.size.height
        self.transcript = transcript
    }

    func makeView() -> ListRowView { AgentChatRowView(row: self) }
    func apply(to view: ListRowView, transition: ListTransition) { (view as? AgentChatRowView)?.apply(self) }
}

@MainActor
final class AgentChatRowView: ListRowView, UIGestureRecognizerDelegate {
    private(set) var row: AgentChatRow
    /// What the row shows: its plan, or the one a width change made for it
    /// (`AgentChatUltraList.showInPlace`).
    private(set) var plan: ChatRowPlan
    /// The row's own view: it draws the plan's marks itself, keeps its
    /// media and cards, and is what is read out.

    let canvas = ChatPlanView()
    /// Its words coming out while a reply streams.
    let reveal = ChatRevealPresenter()
    private let hold = UILongPressGestureRecognizer()

    init(row: AgentChatRow) {
        self.row = row
        plan = row.plan
        super.init(frame: .zero)
        clipsToBounds = true
        canvas.drawsStaticContent = true
        canvas.cutsTallPlans = true
        canvas.drawsTextOffMain = true
        canvas.isAccessibilityElement = true
        canvas.accessibilityIdentifier = "message"
        canvas.onChunksPlaced = { [weak self] in
            guard let self else { return }
            self.row.transcript?.placedChunks(of: self.plan, in: self.canvas)
        }
        canvas.onAction = { [weak self] action in self?.row.transcript?.tapped(action) }
        addSubview(canvas)
        reveal.attach(content: canvas, host: self)
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped(_:)))
        tap.cancelsTouchesInView = false
        tap.delegate = self
        hold.addTarget(self, action: #selector(held(_:)))
        hold.minimumPressDuration = CopyMenuLayout.Metrics.pressDuration
        hold.delegate = self
        addGestureRecognizer(tap)
        addGestureRecognizer(hold)
        tap.require(toFail: hold)
        apply(row)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    /// Its message is lifted over the chat: the copy shows, not the row.
    var isLifted = false {
        didSet {
            canvas.isHidden = isLifted
            reveal.overlay.isHidden = isLifted
            reveal.ground.alpha = isLifted ? 0 : 1
        }
    }

    func apply(_ row: AgentChatRow) {
        // A view taken for another row leaves the last one's growth behind.
        if row.identity != self.row.identity || row.plan.id != plan.id {
            self.row.transcript?.replySwipe.losing(self)
            canvas.layer.removeAnimation(forKey: "transform")
            stopSliding()
            slideReply(0)
            for layer in [canvas.layer, reveal.overlay, reveal.ground.layer] {
                layer.removeAnimation(forKey: "arrival")
                layer.removeAnimation(forKey: "arrival.fade")
            }
            glowBand?.removeAnimation(forKey: "glow")
        }
        self.row = row
        plan = row.transcript?.inPlacePlan(for: row) ?? row.plan
        canvas.veiled = row.transcript?.veiled == row.identity
        takeSides()
        row.transcript?.show(plan, in: canvas)
        layoutCanvas()
        // In the same transaction as the plan it draws: none of its new
        // words show before they come out.
        if let state = row.transcript?.reveal.state(row.identity) { reveal.show(state.map, count: state.count) }
        else if reveal.isActive { reveal.clear() }
        isLifted = row.transcript?.liftedId == row.plan.id
        if let delay = row.transcript?.takeArrival(row.identity) { arrive(after: delay) }
        if let elapsed = row.transcript?.takeGlow(row.identity) { glow(elapsed: elapsed) }
    }

    /// A wide table runs through the row's sides, so its row can't clip.
    /// What is still to come of a streaming one is the reveal's to hide.
    func takeSides() {
        let sides = row.transcript?.sides ?? .zero
        canvas.sides = sides
        reveal.sides = sides
        clipsToBounds = sides.horizontal == 0 || !plan.crossesScreen
    }

    /// A tint over the message a mention or a link opened on: it lights
    /// and fades once, on Core Animation's clock.
    private var glowBand: CALayer?

    func glow(elapsed: CFTimeInterval = 0) {
        let glowBand = self.glowBand ?? CALayer()
        if self.glowBand == nil {
            glowBand.opacity = 0
            glowBand.cornerCurve = .continuous
            layer.addSublayer(glowBand)
            self.glowBand = glowBand
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        glowBand.frame = ChatFocus.band(in: bounds)
        glowBand.cornerRadius = ChatFocus.cornerRadius
        glowBand.backgroundColor = UIColor.systemBlue.withAlphaComponent(ChatFocus.glowAlpha).cgColor
        CATransaction.commit()
        let light = CAKeyframeAnimation(keyPath: "opacity")
        light.values = ChatFocus.glowValues
        light.keyTimes = ChatFocus.glowKeyTimes.map { NSNumber(value: $0) }
        light.duration = ChatFocus.glowDuration
        light.timeOffset = elapsed
        glowBand.add(light, forKey: "glow")
    }

    /// Someone else's new message, a person's or an agent's, grows in from
    /// its sender's side, on Core Animation's clock: the main thread only
    /// hands the animations over. A streaming reply's words keep coming out
    /// over it (`reveal`), on the same layers, untouched.
    private func arrive(after delay: Double) {
        // The canvas is as tall as the whole message; a reply coming out
        // shows only its first words, and grows from their foot.
        let size = CGSize(width: plan.size.width, height: max(height, plan.size.height))
        let start = CATransform3DMakeAffineTransform(ArrivalMotion.startTransform(size: size, foot: height))
        let begin = CACurrentMediaTime() + delay
        for layer in [canvas.layer, reveal.overlay, reveal.ground.layer] {
            let grow = CASpringAnimation(keyPath: "transform")
            grow.fromValue = NSValue(caTransform3D: start)
            grow.toValue = NSValue(caTransform3D: CATransform3DIdentity)
            grow.stiffness = ArrivalMotion.stiffness
            grow.damping = ArrivalMotion.damping
            grow.duration = grow.settlingDuration
            grow.beginTime = begin
            grow.fillMode = .backwards
            layer.add(grow, forKey: "arrival")
            let fade = CABasicAnimation(keyPath: "opacity")
            fade.fromValue = 0
            fade.toValue = layer.opacity
            fade.duration = ArrivalMotion.fadeDuration
            fade.beginTime = begin
            fade.fillMode = .backwards
            fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
            layer.add(fade, forKey: "arrival.fade")
        }
    }

    private static let slideKey = "width.slide"
    private static let appearKey = "width.appear"
    /// The drawing before a width change, dissolving over the one after.
    private var leaving: UIView?

    /// How far a width change's slide has the drawing from its place now.
    var slideOffset: CGFloat {
        guard canvas.layer.animation(forKey: Self.slideKey) != nil, let shown = canvas.layer.presentation() else { return 0 }
        return shown.position.x - canvas.layer.position.x
    }

    /// The part of the drawing on screen, before `next` takes its place;
    /// nil where the two are the same lines.
    fileprivate func picture(before next: ChatRowPlan, in host: UIView) -> UIView? {
        guard ChatRowSlide.rewraps(from: plan.messageFrame, to: next.messageFrame), !reveal.isActive, !isLifted else { return nil }
        // The host is as wide as it will be already: only its height counts.
        let band = canvas.convert(host.bounds, from: host)
        let shown = canvas.bounds.intersection(CGRect(x: 0, y: band.minY, width: canvas.bounds.width, height: band.height)).integral
        guard !shown.isEmpty, let picture = canvas.resizableSnapshotView(from: shown, afterScreenUpdates: false, withCapInsets: .zero) else { return nil }
        picture.frame = shown
        picture.isUserInteractionEnabled = false
        picture.accessibilityElementsHidden = true
        return picture
    }

    fileprivate func stopSliding() {
        for layer in [canvas.layer, reveal.overlay, reveal.ground.layer] { layer.removeAnimation(forKey: Self.slideKey) }
        canvas.layer.removeAnimation(forKey: Self.appearKey)
        leaving?.removeFromSuperview()
        leaving = nil
    }

    /// The drawing goes from where `before` had it, in a row whose box is
    /// changing width on `timing`'s curve, to its own place. Words that
    /// wrap anew come through what they were, the edge they stand by the
    /// same in both.
    fileprivate func slide(from before: AgentChatUltraList.ShownRow, timing: CABasicAnimation) {
        stopSliding()
        guard before.plan !== plan else { return }
        let apart = ChatRowSlide.offset(from: before.plan.messageFrame, to: plan.messageFrame, width: plan.size.width)
        var moving = [canvas.layer, reveal.overlay, reveal.ground.layer]
        if let picture = before.picture {
            UIView.performWithoutAnimation {
                picture.frame.origin.x -= apart
                picture.alpha = 0
                insertSubview(picture, aboveSubview: canvas)
            }
            leaving = picture
            moving.append(picture.layer)
            if let fade = timing.copy() as? CABasicAnimation {
                fade.keyPath = "opacity"
                fade.isAdditive = false
                fade.fromValue = 1
                fade.toValue = 0
                fade.byValue = nil
                CATransaction.begin()
                CATransaction.setCompletionBlock { [weak self, weak picture] in
                    picture?.removeFromSuperview()
                    if let self, leaving === picture { leaving = nil }
                }
                picture.layer.add(fade, forKey: "width.dissolve")
                CATransaction.commit()
            }
            // In by half the way, over which the old one is still most of it:
            // the bubble never thins out, nor shows both shapes at once at first.
            if let appear = timing.copy() as? CABasicAnimation {
                appear.keyPath = "opacity"
                appear.isAdditive = false
                appear.fromValue = 0
                appear.toValue = canvas.layer.opacity
                appear.byValue = nil
                appear.duration = timing.duration / 2
                canvas.layer.add(appear, forKey: Self.appearKey)
            }
        }
        let from = apart + before.offset
        guard abs(from) > 0.1 else { return }
        for layer in moving {
            guard let slide = timing.copy() as? CABasicAnimation else { continue }
            slide.keyPath = "position.x"
            slide.isAdditive = true
            slide.fromValue = from
            slide.toValue = 0
            slide.byValue = nil
            layer.add(slide, forKey: Self.slideKey)
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layoutCanvas()
        if let glowBand {
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            glowBand.frame = ChatFocus.band(in: bounds)
            CATransaction.commit()
        }
    }

    /// The plan at its own size from the row's top: a row coming out is
    /// shorter, and clips what is still to come.
    private func layoutCanvas() {
        let frame = CGRect(x: 0, y: 0, width: bounds.width, height: max(bounds.height, plan.size.height))
        // Not by its `frame`, which a reply swipe's slide moves: setting that would put the row back mid-swipe.
        let center = CGPoint(x: frame.midX, y: frame.midY)
        guard canvas.bounds.size != frame.size || canvas.center != center else { return reveal.layout(frame) }
        // At once, what is in it too, in a panel's animation as well: what
        // moves is the row's box and the drawing's slide in it (`slide`).
        UIView.performWithoutAnimation {
            canvas.bounds.size = frame.size
            canvas.center = center
            if window != nil { canvas.layoutIfNeeded() }
        }
        reveal.layout(frame)
    }

    /// The row's height: its own, or a width change's plan's, which it
    /// shows from the pass that lays the rows out at that width.
    private var height: CGFloat { plan === row.plan ? row.height : plan.size.height }

    override func update(width: Double, transition: ListTransition) -> Double {
        if let shown = row.transcript?.inPlacePlan(for: row), shown !== plan {
            plan = shown
            takeSides()
            row.transcript?.show(shown, in: canvas)
            layoutCanvas()
        }
        return height
    }

    /// A tall row has views only for the part on screen (`ChatChunks`),
    /// which the list gives in the row's own coordinates.
    override func visibleRectUpdated(_ rect: CGRect?) {
        canvas.band = rect ?? .null
        row.transcript?.rowVisibility(row.plan.id, shown: rect != nil)
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldReceive touch: UITouch) -> Bool {
        var target = touch.view
        while let view = target, view !== self {
            if view is UIControl { return false }
            target = view.superview
        }
        return true
    }

    override func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool {
        gestureRecognizer !== hold || heldHit(at: gestureRecognizer.location(in: canvas)) != nil
    }

    /// What a long press at `point` holds: a picture or file for its Share
    /// menu first, else the row's own hold.
    func permitsReply(at point: CGPoint) -> Bool {
        guard row.transcript?.isActive == true, row.transcript?.liftedId == nil, !canvas.scrollsSideways(at: point) else { return false }
        return heldHit(at: point) != nil
    }

    func slideReply(_ x: CGFloat) {
        canvas.transform = CGAffineTransform(translationX: x, y: 0)
    }

    private func heldHit(at point: CGPoint) -> ChatHit? {
        canvas.mediaHold(at: point) ?? canvas.hold(at: point)
    }

    @objc private func tapped(_ gesture: UITapGestureRecognizer) {
        let point = gesture.location(in: canvas)
        if let url = canvas.link(at: point) { row.transcript?.opened(url) }
        else if let action = canvas.action(at: point) {
            if case .playSticker(let id) = action { return canvas.playSticker(id) }
            row.transcript?.tapped(action)
        }
    }

    @objc private func held(_ gesture: UILongPressGestureRecognizer) {
        guard gesture.state == .began, let hit = heldHit(at: gesture.location(in: canvas)) else { return }
        row.transcript?.held(hit.action, in: canvas, frame: hit.frame, at: gesture.location(in: canvas))
    }
}
#endif
