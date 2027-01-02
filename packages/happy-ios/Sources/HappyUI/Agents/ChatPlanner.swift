#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// The people of a channel, as its transcript shows them: the reader, and
/// each person's name and face by user ID.
struct ChatPeople: Equatable, Sendable {
    var me: String?
    var names: [String: String] = [:]
    var marks: [String: Row.Mark] = [:]
    /// Whether others' messages carry their name and face: not in a DM
    /// with one other person (`MessagingRules.showsAuthors`).
    var showsAuthors = true
    /// A channel's or DM's, whose runs `ChannelChat` marks on its items
    /// (`ChatItem.continues`, `endsRun`); an agent's conversation has
    /// them marked as it is planned (`ChatPlanner.runs`). Either way every
    /// bubble is the people bubble (`MessageLayout.Bubbles.messaging`).
    var messaging = false
    /// The names of channels messages forwarded here are from, by ID.
    var channels: [String: String] = [:]
    /// What members' own agents are called and wear here.
    var agent = ChannelAgent()

    func name(_ userId: String?) -> String {
        guard let userId else { return "" }
        return MessagingRules.name(of: userId, in: names)
    }
}

/// Who signs the agent's replies in an automation's chat, on each run's
/// first: its name and its face.
struct ChatAuthor: Equatable, Sendable {
    var id: String
    var name: String
    var mark: Row.Mark
}

/// Plans a V2 conversation's rows off the main thread, with the
/// chat's own pieces: a person's message in its bubble on the right with
/// its photos, the agent's markdown and the pictures and recordings it
/// presented. A row is planned again
/// only when its item, the width or the text size changed.
actor ChatPlanner {
    struct Key: Equatable {
        var width: CGFloat
        /// `ContentWidth.maxWidth`, read on the main thread.
        var maxContentWidth: CGFloat
        var environment: TextEnvironment?
        /// What the references messages make read as now.
        var references = References()
        /// The agents this one spawned, by ID, as titled.
        var subagentTitles: [String: String] = [:]
        /// The composer's model, which a failure card offers to continue on.
        var switchTarget: SwitchTarget?
        /// Models' names by ID, for what a failure was switched to.
        var modelNames: [String: String] = [:]
        /// The computer's models, which a configuration change's line names.
        var catalog: ModelCatalog?
        /// Whether the person's role may run a failed turn again.
        var actionable = true
        /// The server the conversation is on, which says where a settings
        /// link opens (`SettingsLinkPlace`).
        var server: String?
        /// The conversation's agent: a Gen UI's `message` is sent only
        /// into its origin agent's own.
        var agentId: String?
        /// A channel's people, or a team conversation's members other than
        /// the reader: nil where every person's message is the reader's own bubble.
        var people: ChatPeople?
        /// Settings › Appearance › Always use bubbles: the agent's words in
        /// another person's bubble at the left (`agentBubble`), its tool
        /// calls and other work in quieter ones (`quietBubble`).
        var bubbles = false
        /// The Chief of Staff's own picture, in its conversation: beside the
        /// last of its bubbles, where the screen is wide enough (`faces`).
        var agentFace: Row.Mark?
        /// An automation's chat: its replies signed (`ChatAuthor`).
        var author: ChatAuthor?
        /// Whose face is beside the last of the agent's bubbles: an
        /// automation's, or the Chief of Staff's; nobody else's shows.
        var signature: ChatPersonFace? {
            author.map { ChatPersonFace(userId: $0.id, mark: $0.mark) } ?? agentFace.map { ChatPersonFace(userId: "agent", mark: $0) }
        }
        var faces: Bool { bubbles && signature != nil && width >= AgentReplyLayout.faceWidth }
        /// The screens' language as the key was made on the main thread:
        /// the planner's own words (a form's answer row) speak it.
        var language = AppLocalization.language
        /// The one row's Gen UI charts the reader expanded, by card
        /// (`GenUIMessageEmbed.identity`, `WidgetEmbed.card`).
        var expanded: [String: Set<String>] = [:]
    }

    /// A row as it was planned, and what from.
    struct Planned: @unchecked Sendable {
        var item: ChatItem
        var key: Key
        /// `key`'s number in `plans`; 0 for one it hasn't numbered.
        var keyNumber: Int
        /// What of it was copied a moment ago, if anything.
        var copied: String?
        var opened: Bool
        var proposals: [ProposalShown?]
        var widgets: [WidgetShown?] = []
        var plan: ChatRowPlan
    }

    final class Cache: @unchecked Sendable {
        private let lock = NSLock()
        private var rows: [String: Planned] = [:]

        subscript(id: String) -> Planned? {
            get { lock.withLock { rows[id] } }
            set { lock.withLock { rows[id] = newValue } }
        }

        var plans: [String: ChatRowPlan] { lock.withLock { rows.mapValues(\.plan) } }

        func replace(with next: [String: Planned]) {
            lock.withLock {
                // A row planned again at another width while these were
                // planned at the old one is kept for the next pass.
                var next = next
                for id in adopted {
                    guard let row = rows[id], let planned = next[id], planned.item == row.item, planned.key != row.key else { continue }
                    next[id] = row
                }
                adopted = []
                rows = next
            }
        }

        private var adopted: Set<String> = []

        /// `next` in place of `row`, if `row` is still what is kept.
        func adopt(_ next: Planned, replacing row: Planned, id: String) {
            lock.withLock {
                guard let kept = rows[id], kept.plan === row.plan else { return }
                rows[id] = next
                adopted.insert(id)
            }
        }
    }

    private let syntax: CodeSyntaxService
    /// Each row as last planned, by item ID. Behind a lock rather than the
    /// actor, so a width change can plan rows again while the main thread
    /// waits (`plansInPlace`).
    private let cache = Cache()
    /// The time each person's message first showed, which it keeps while
    /// it is shown: the computer's time for a send replaces this phone's
    /// when it is taken, and may be a minute on ("12:59" to "1:00"), which
    /// would widen the bubble or move the time to a line of its own.
    private var times: [String: Double?] = [:]

    init(syntax: CodeSyntaxService) {
        self.syntax = syntax
    }

    /// The key each row was last planned with, as a number: the same key
    /// keeps its number, so a row is told planned with it in one step, not
    /// by comparing every reference the key holds once per row.
    private var keys: [(key: Key, number: Int)] = []
    private var keyNumbers = 0

    private func number(_ key: Key) -> Int {
        if let known = keys.first(where: { $0.key == key }) { return known.number }
        keyNumbers += 1
        // The rows' key and a failure card's: two are all a pass needs.
        keys = Array((keys + [(key, keyNumbers)]).suffix(4))
        return keyNumbers
    }

    /// `proposals` are the sidebar proposals the items show, as they stand;
    /// `opened` the other agents' messages opened to read.
    /// `widgets`, the widgets they present, as they are now;
    /// `expanded`, each row's Gen UI charts the reader expanded.
    func plans(_ items: [ChatItem], key: Key, copied: String?, opened: Set<String> = [], proposals: [String: ProposalShown] = [:], widgets: [String: WidgetShown] = [:],
               expanded: [String: [String: Set<String>]] = [:]) -> [ChatRowPlan] {
        var next: [String: Planned] = [:]
        var plans: [ChatRowPlan] = []
        // Only a failure card reads the composer's model: another pick
        // plans no other row again.
        var others = key
        others.switchTarget = nil
        others.modelNames = [:]
        others.catalog = nil
        let othersNumber = number(others)
        var failureNumber: Int?
        var shownTimes: [String: Double?] = [:]
        var items = items
        for index in items.indices where items[index].role == .user {
            if let first = times[items[index].id], items[index].time != first { items[index].time = first }
            shownTimes[items[index].id] = items[index].time
        }
        if key.people?.messaging != true {
            if key.bubbles { items = Self.endsInBubbles(items) }
            items = Self.runs(items, me: key.people?.me, agents: key.bubbles || key.author != nil)
        }
        for item in items {
            // A failure card's Details, copied a moment ago.
            let isCopied = copied.flatMap { $0 == Self.detailsCopy(item.id) ? $0 : nil }
            let isOpened = opened.contains(item.id)
            let shown = item.proposalIds.map { proposals[$0] }
            let shownWidgets = item.widgetIds.map { widgets[$0] }
            var reads = others
            var readsNumber = othersNumber
            if item.readsComposerModels {
                reads = key
                if failureNumber == nil { failureNumber = number(key) }
                readsNumber = failureNumber ?? 0
            }
            if let charts = expanded[item.id], !charts.isEmpty {
                // Its own key, told by itself: no other row is planned with it.
                reads.expanded = charts
                readsNumber = 0
            }
            let plan: ChatRowPlan
            if let cached = cache[item.id], (cached.keyNumber == 0 ? cached.key == reads : cached.keyNumber == readsNumber), cached.item == item, cached.copied == isCopied, cached.opened == isOpened, cached.proposals == shown, cached.widgets == shownWidgets {
                plan = cached.plan
            } else {
                plan = Self.plan(item, key: reads, copied: isCopied, opened: isOpened, syntax: syntax, proposals: proposals, widgets: widgets)
            }
            next[item.id] = Planned(item: item, key: reads, keyNumber: readsNumber, copied: isCopied, opened: isOpened, proposals: shown, widgets: shownWidgets, plan: plan)
            if plan.size.height > 0 { plans.append(plan) }
        }
        cache.replace(with: next)
        times = shownTimes
        // The newest of the agent's words may be streaming: where they are
        // is worked out here, off the main thread, for showing them as
        // they come.
        plans.last(where: \.revealable)?.warmReveal()
        return plans
    }

    /// Plans the rows `ids` again at `width`, each as it was last planned
    /// but for the width, while the main thread waits, until `deadline` at
    /// the latest: a width change shows them at the new width in its own
    /// frame. The rows plan side by side, off the main thread. Their plans
    /// are kept for the next `plans`, which takes them for rows that
    /// haven't changed meanwhile; a row not planned in time is left out.
    nonisolated func plansInPlace(_ ids: [String], width: CGFloat, until deadline: DispatchTime) -> [String: ChatRowPlan] {
        let rows = ids.compactMap { id in self.cache[id].map { (id, $0) } }.filter { abs($0.1.key.width - width) > 0.5 }
        guard !rows.isEmpty else { return [:] }
        let cache = cache, syntax = syntax
        let planned = Cache()
        let group = DispatchGroup()
        for (id, row) in rows {
            group.enter()
            DispatchQueue.global(qos: .userInteractive).async {
                defer { group.leave() }
                var key = row.key
                key.width = width
                var proposals: [String: ProposalShown] = [:]
                for (proposal, shown) in zip(row.item.proposalIds, row.proposals) { proposals[proposal] = shown }
                var widgets: [String: WidgetShown] = [:]
                for (widget, shown) in zip(row.item.widgetIds, row.widgets) { widgets[widget] = shown }
                var next = row
                next.key = key
                // Planned at a key `plans` hasn't numbered: told by the key itself.
                next.keyNumber = 0
                next.plan = Self.plan(row.item, key: key, copied: row.copied, opened: row.opened, syntax: syntax, proposals: proposals, widgets: widgets)
                cache.adopt(next, replacing: row, id: id)
                planned[id] = next
            }
        }
        _ = group.wait(timeout: deadline)
        return planned.plans
    }

    /// `copied`: what of the row was copied a moment ago (`detailsCopy`).
    static func plan(_ item: ChatItem, key: Key, copied: String?, opened: Bool = false, syntax: CodeSyntaxService, proposals: [String: ProposalShown] = [:],
                     widgets: [String: WidgetShown] = [:]) -> ChatRowPlan {
        var made = body(item, key: key, copied: copied, opened: opened, syntax: syntax, proposals: proposals, widgets: widgets)
        // A bubble holds them itself; anything else has them under it.
        if !made.holdsReactions, !item.reactions.isEmpty, let messageId = item.reactionsOn { made = reacted(made, chips: item.reactions, messageId: messageId, key: key) }
        return made
    }

    /// `plan`, whose message has no bubble, with its reactions under it (`ReactionStripLayout`):
    /// a chip per emoji with its count, the reader's own lit, each a tap
    /// that adds or takes back the reader's own.
    static func reacted(_ plan: ChatRowPlan, chips: [ChatItem.Reaction], messageId: String, key: Key) -> ChatRowPlan {
        typealias M = ReactionStripLayout.Metrics
        let style = ChatTextStyle(.system(.semibold), size: M.textSize)
        let words = chips.map { chip in
            MeasuredText(style.string("\(chip.emoji) \(chip.count)", color: chip.mine ? Palette.reactionTextMine : Palette.reactionText,
                                      lineBreakMode: .byClipping, in: key.environment), maxLines: 1)
        }
        let sizes = words.map { $0.layout(width: key.width).size }
        let message = plan.messageFrame
        let column = ChatColumn(rowWidth: key.width, maxContentWidth: key.maxContentWidth)
        let trailing = plan.mine && !plan.fromAnotherPerson
        let strip = ReactionStripLayout(labels: sizes, edge: trailing ? message.maxX : message.minX,
                                        column: trailing ? message.maxX - column.x : column.x + column.width - message.minX, trailing: trailing)
        var items = plan.items
        var hits: [ChatHit] = []
        for (index, chip) in chips.enumerated() {
            let frame = strip.chips[index].offsetBy(dx: 0, dy: plan.size.height)
            items.append(.box(ChatBox(frame: frame, fill: chip.mine ? Palette.reactionChipMine : Palette.reactionChip,
                                      border: chip.mine ? Palette.reactionTextMine : Palette.reactionChipEdge, borderWidth: 1, radius: frame.height / 2)))
            let label = CGRect(x: frame.midX - sizes[index].width / 2, y: frame.midY - sizes[index].height / 2, width: sizes[index].width, height: sizes[index].height)
            items.append(.text(words[index].layout(for: label), label))
            hits.append(ChatHit(frame: frame, action: .react(messageId: messageId, emoji: chip.emoji)))
        }
        return ChatRowPlan(id: plan.id, size: CGSize(width: plan.size.width, height: plan.size.height + strip.height), items: items, hits: hits + plan.hits,
                           alpha: plan.alpha, accessibilityLabel: BubbleReactions.spoken(plan.accessibilityLabel, chips),
                           proposals: plan.proposals, toggles: plan.toggles, flight: plan.flight, mine: plan.mine, fromAnotherPerson: plan.fromAnotherPerson,
                           revealable: plan.revealable, selection: plan.selection)
    }

    private static func body(_ item: ChatItem, key: Key, copied: String?, opened: Bool, syntax: CodeSyntaxService, proposals: [String: ProposalShown],
                             widgets: [String: WidgetShown]) -> ChatRowPlan {
        let (width, environment) = (key.width, key.environment)
        if case .collaborator(let agentId, let explanation) = item.role {
            return quietBubble(item, key: key) { collaborator(item, agentId: agentId, explanation: explanation, key: $0, opened: opened, syntax: syntax) }
        }
        if case .actionResult(let result) = item.role { return actionResult(item, result: result, key: key) }
        if case .formAnswer = item.role { return formAnswer(item, key: key) }
        if case .formRecord(let record) = item.role { return formRecord(item, record: record, key: key) }
        if case .own(let explanation, let run) = item.role {
            if let run { return pipelineNotice(item, run: run, key: key) }
            return quietBubble(item, key: key) { own(item, explanation: explanation, key: $0, opened: opened, syntax: syntax) }
        }
        switch item.role {
        case .failure(let failure): return groundBubble(item, key: key) { Self.failure(failure, id: item.id, key: $0, syntax: syntax, copied: copied == Self.detailsCopy(item.id)) }
        case .unreadable(let unreadable): return groundBubble(item, key: key) { Self.unreadable(unreadable, id: item.id, key: $0, syntax: syntax) }
        case .tool(let tool):
            if item.pieces.isEmpty { return quietBubble(item, key: key) { Self.tool(tool, id: item.id, key: $0) } }
            // A sticker is the reply itself too, and has no bubble in either chat.
            if item.isSticker {
                if let sticker = Self.sticker(item, key: key) { return sticker }
                if let author = key.author, item.opensAgent {
                    return Self.signedReply(item, by: author, key: key, syntax: syntax, proposals: proposals, widgets: widgets)
                }
                return Self.body(item, key: key, syntax: syntax, proposals: proposals, widgets: widgets) { MessageLayout.agent(width: width, maxContentWidth: key.maxContentWidth, parts: $0) }
            }
            // A direct Gen UI, or an artifact's card, is the reply itself: no
            // call's line over it. The call stays a step of the turn's trace.
            if item.isReplyCard {
                if key.bubbles, item.standsAlone { return Self.standingCard(item, key: key, syntax: syntax) }
                if key.bubbles { return Self.agentBubble(item, key: key, syntax: syntax, proposals: proposals, widgets: widgets) }
                if let author = key.author, item.opensAgent {
                    return Self.signedReply(item, by: author, key: key, syntax: syntax, proposals: proposals, widgets: widgets)
                }
                return Self.body(item, key: key, syntax: syntax, proposals: proposals, widgets: widgets) { MessageLayout.agent(width: width, maxContentWidth: key.maxContentWidth, parts: $0) }
            }
            if key.bubbles, item.showsAttachments { return Self.attachments(item, of: tool, key: key, syntax: syntax) }
            return quietBubble(item, key: key) { Self.toolResult(tool, item: item, key: $0, syntax: syntax, proposals: proposals, widgets: widgets) }
        case .turnEnd(let ended): return quietBubble(item, key: key) { Self.turnEnd(ended, id: item.id, key: $0) }
        case .trace(let trace): return quietBubble(item, key: key, foot: TraceLayout.Metrics.top) { Self.trace(trace, id: item.id, key: $0) }
        case .question(let ask): return groundBubble(item, key: key, fills: true) { Self.question(ask, id: item.id, key: $0) }
        // Live, its calls come and go on one line: the bubble keeps one width till the run is over.
        case .section(let section): return quietBubble(item, key: key, fills: section.live) { Self.section(section, id: item.id, key: $0) }
        case .thinking: return quietBubble(item, key: key) { Self.thinking(item, key: $0, syntax: syntax) }
        case .divider(let label): return Self.divider(label, id: item.id, key: key)
        case .configuration(let change): return Self.configuration(change, id: item.id, key: key)
        case .service(let message): return Self.service(message, id: item.id, key: key)
        case .call(let entry): return Self.call(entry, id: item.id, key: key)
        case .callUnavailable: return Self.callUnavailable(id: item.id, key: key)
        default: break
        }
        guard !item.pieces.isEmpty else { return ChatRowPlan(id: item.id, size: CGSize(width: width, height: 0), items: []) }
        if let sticker = Self.sticker(item, key: key) { return sticker }
        typealias M = MessageLayout.Metrics
        let text = HappyReferences.plain(item.text, instanceId: key.references.instanceId, server: key.references.server, view: key.references.view)
        switch item.role {
        case .agent:
            // A member's @happy agent's message in a channel: Happy's bubble.
            if let owner = item.agentOwner, key.people?.messaging == true {
                return Self.channelAgent(item, owner: owner, key: key, syntax: syntax)
            }
            if key.bubbles {
                return Self.agentBubble(item, key: key, syntax: syntax, proposals: proposals, widgets: widgets)
            }
            if let author = key.author, item.opensAgent {
                return Self.signedReply(item, by: author, key: key, syntax: syntax, proposals: proposals, widgets: widgets)
            }
            return Self.body(item, key: key, syntax: syntax, proposals: proposals, widgets: widgets, revealable: true) {
                MessageLayout.agent(width: width, maxContentWidth: key.maxContentWidth, parts: $0)
            }
        case .user:
            // An agent's message a person forwarded: its Markdown and
            // cards, in the forwarder's bubble.
            if !item.deleted, item.forwarded?.byAgent == true || (key.people?.messaging == true && item.pieces.contains(where: \.isCard)) {
                return Self.channelForward(item, key: key, syntax: syntax)
            }
            // Desktop's own message: the text as written (Figtree 16/24), lines and all, in
            // the accent bubble at the right, its photos under it, whole.
            // Only a ludicrous one, past `foldLines`, is cut there until
            // tapped open.
            // A file on its way that is no picture or video is named under
            // the words; once the computer holds it, it is a card that opens it.
            let named = item.pieces.compactMap { piece -> String? in
                guard case .sentFile(let file) = piece, !file.isVisual else { return nil }
                return "📎 \(file.name)"
            }
            let files = item.pieces.compactMap { piece -> Media? in
                guard case .file(let media) = piece, media.attachment != nil else { return nil }
                return media
            }
            // An artifact it names closes it with its card, as desktop's
            // person's message does, once it is read as there to open.
            let linked = item.deleted ? nil : key.references.linkedArtifact(in: item.text).map { artifact in
                ChatMediaPlan.ArtifactCard(artifact: artifact, app: key.references.isApp(artifact.id, version: artifact.version, opensLatest: artifact.opensLatest),
                                           preview: key.references.previews[artifact.id])
            }
            // Else a Happy link someone shared closes it with what it names
            // (`References.happyCard`), filled from what this phone holds.
            let page = item.deleted || linked != nil ? nil : key.references.linkPreview(in: item.text) ?? key.references.happyCard(in: item.text)
            let written = ([text] + named).filter { !$0.isEmpty }.joined(separator: "\n\n")
            // Its links read as desktop's: under what they name now.
            var segments = text.isEmpty ? [] : HappyReferences.segments(item.text, instanceId: key.references.instanceId, server: key.references.server, view: key.references.view)
            if !named.isEmpty { segments.append(.text((text.isEmpty ? "" : "\n\n") + named.joined(separator: "\n\n"))) }
            // In a channel or a team's conversation another person's message is at the left on the
            // quieter bubble, as Telegram draws a group's: their name
            // inside the first bubble of a run, in their colour, and their
            // face beside the last.
            let people = key.people
            let other = people != nil && item.author != nil && item.author != people?.me
            // The people bubble, in a channel, a DM and an agent's
            // conversation alike: the reader's own filled blue, white on it.
            let own = !other
            let ground = other ? Palette.otherBubble : own ? Palette.ownBubble : Palette.userBubble
            let quiet = own ? Palette.ownBubbleQuiet : Palette.textSecondary
            let words = item.deleted ? quiet : other ? Palette.text : own ? Palette.ownBubbleInk : Palette.userMessageText
            let plain = ChatSpans.plain(segments, style: ChatTextStyles.text, color: words, in: environment, links: key.references)
            let string = Self.mentioning(own ? Self.inked(plain, Palette.ownBubbleInk) : plain, item: item, people: people,
                                         ink: own ? Palette.ownBubbleInk : nil, in: environment)
            // Else its first web link closes its words with that page's card,
            // inside the bubble, once the server has one (desktop's `linkPreviewOf`).
            let inks = ChatMediaPlan.LinkCard.Inks(fill: own ? Palette.ownLinkCard : Palette.otherLinkCard, accent: own ? Palette.ownBubbleInk : Palette.linkCardAccent, text: words)
            let web = page.map { ChatMediaPlan.LinkCard($0, inks: inks, environment: environment) }
            let body = written.isEmpty ? nil : MeasuredText(string)
            let preview = MeasuredText(string, maxLines: M.foldLines)
            let toggles = opened ? Strings.showLess : Strings.showFull
            let control = MeasuredText(ChatTextStyles.fold.string(toggles, color: quiet, in: environment))
            // An attachment the computer holds is read as a tool's media is,
            // its thumbhash first; the sender's own is already here.
            typealias Picture = (id: String, image: MediaFlow.Image, isVideo: Bool, thumbhash: String?, attached: Media?)
            let pictures: [Picture] = item.pieces.flatMap { piece -> [Picture] in
                switch piece {
                case .picture(let id, _, let data): return [(id, Self.pictureSize(data), false, nil, nil)]
                case .sentFile(let file) where file.isVisual: return [(file.id, Self.fileSize(file), file.isVideo, file.thumbhash, nil)]
                case .gallery(let media, _): return media.filter(\.isMessageMedia).map { ($0.key, Self.layoutItem($0).image, $0.isVideo, nil, $0) }
                // One beside words, which nothing sends: a picture under them.
                case .sticker(let media): return [(media.key, Self.layoutItem(media).image, false, nil, media)]
                default: return []
                }
            }
            var failure = false
            if case .failed = item.delivery { failure = true }
            // On its way: each picture shows how far it is, and can be
            // taken out; one that failed is sent again with a tap.
            let uploading = item.delivery == .sending || failure
            // Telegram's outgoing status: the clock until the computer has
            // it, a check once it does, two once the agent took it into a
            // run. Where the server keeps read receipts they say instead:
            // two once the agent read it, two in the read ink once a
            // person did.
            let delivery = Self.mark(item)
            let onMedia = body == nil
            let ink = onMedia ? Palette.deliveryOnMedia : other ? Palette.textSecondary : own ? Palette.ownBubbleQuiet : Palette.deliveryInk
            let time = MessageTime.of(item, ink: ink, in: environment)
            // Another person's time has no mark after it.
            let status = other ? MessageStatusLayout(time: MessageTime.status(time, in: environment).time.size, marks: false) : MessageTime.status(time, in: environment)
            let showsAuthor = other && people?.showsAuthors == true
            // A run: its name on the first, its face beside the last.
            let (continues, endsRun) = (item.continues, item.endsRun)
            let name = showsAuthor && !continues
                ? MeasuredText(ChatTextStyles.personName.string(people?.name(item.author) ?? "", color: Palette.personName(hue: MessagingRules.nameHue(item.author ?? "")),
                                                                lineBreakMode: .byTruncatingTail, in: environment), maxLines: 1)
                : nil
            // What it answers, and where it was forwarded from.
            let lead = ChannelLead(item, people: people, references: key.references, filled: own, marksAI: body == nil && pictures.isEmpty, in: environment)
            // In the bubble of its words; pictures alone have them under them.
            let reactions = BubbleReactions(item, filled: own, in: environment)
            // A run's bubbles sit close, and runs apart.
            let margins = MessageLayout.runMargins(continues: continues, endsRun: endsRun)
            let layout = MessageLayout.user(
                width: width, maxContentWidth: key.maxContentWidth, text: body?.measurable,
                fold: body.map { _ in .init(preview: preview.measurable, control: control.measurable, opened: opened, lineHeight: ChatTextStyles.text.lineHeight ?? 24) },
                // A refusal is the red mark in the slot, as Telegram's: no
                // line under the bubble, so the row never grows when a send fails.
                pictures: pictures.map(\.image), cards: files.count, artifactCard: linked != nil, linkCard: web?.content, showsStatus: false,
                delivery: status, trailing: body?.trailing,
                author: other ? .init(name: name?.measurable, lane: showsAuthor ? M.face : 0, showsFace: showsAuthor && endsRun) : nil,
                lead: lead?.lead, reactions: reactions?.labels ?? [],
                bubbles: .messaging(faces: people?.showsAuthors == true),
                top: margins.top, bottom: margins.bottom
            )
            // Each of the message's blocks (its words, its
            // pictures) is rounded as desktop rounds a run's bubbles: the
            // first opens the message, the last closes it.
            let blocks = (layout.bubble == nil ? 0 : 1) + (layout.pictures.isEmpty ? 0 : 1)
            func corners(_ block: Int) -> MessageLayout.Corners {
                let last = block == blocks - 1 && layout.cards.isEmpty && layout.artifactCard == nil
                return .run(own: own, opens: block == 0 && !continues, closes: last && endsRun)
            }
            func bubbleBox(_ frame: CGRect, block: Int) -> ChatBox {
                ChatBox(frame: frame, fill: ground, radius: M.messagingRadius, radii: corners(block), depth: Palette.bubbleDepth)
            }
            var items: [ChatDrawItem] = []
            var hits: [ChatHit] = []
            // Pictures or a file sent alone under their name: the bubble
            // the name's bar and they share.
            if let bubble = layout.mediaBubble {
                items.append(.box(bubbleBox(bubble, block: 0)))
            }
            if let bubble = layout.bubble {
                items.append(.box(bubbleBox(bubble, block: 0)))
                if layout.foldControl != nil { hits.append(ChatHit(frame: bubble, action: .toggleTool(item.id))) }
                else if failure { hits.append(ChatHit(frame: bubble, action: .retry(localId: item.id))) }
                // Copied exactly as written.
                hits.append(ChatHit(frame: bubble, action: .copyMenu(item.text), hold: true))
            }
            // In a channel or DM a person's name, face and mentions open
            // their profile, ahead of the bubble's own tap.
            let opensPeople = people?.messaging == true
            if let name, let frame = layout.name {
                let drawn = name.layout(for: frame)
                items.append(.text(drawn, frame))
                if opensPeople, let author = item.author {
                    let words = CGRect(x: frame.minX, y: frame.minY, width: min(frame.width, drawn.size.width), height: frame.height)
                    hits.insert(ChatHit(frame: words.insetBy(dx: -4, dy: -4), action: .openPerson(author)), at: 0)
                }
            }
            if let lead {
                items += lead.items(forwarded: layout.forwarded, quote: layout.quote)
                hits.insert(contentsOf: lead.hits(forwarded: layout.forwarded, quote: layout.quote), at: 0)
            }
            if let author = item.author, let frame = layout.face {
                items.append(.face(ChatPersonFace(userId: author, mark: people?.marks[author] ?? .placeholder(seed: author)), frame: frame))
                if opensPeople { hits.insert(ChatHit(frame: frame.insetBy(dx: -4, dy: -4), action: .openPerson(author)), at: 0) }
            }
            var selectable: [ChatSelectable.Text] = []
            if let body, let frame = layout.text {
                let drawn = (layout.cut ? preview : body).layout(for: frame)
                items.append(.text(drawn, frame))
                items += ChatSheen.items(drawn, frame: frame, ground: ground)
                selectable.append(.init(layout: drawn, frame: frame))
                if opensPeople { hits.insert(contentsOf: Self.mentionHits(drawn, frame: frame, item: item, people: people), at: 0) }
            }
            if let frame = layout.foldControl { items.append(.text(control.layout(for: frame), frame)) }
            // In a channel a picture fills its tile to the edges, cropped
            // where the tile isn't its shape (a size the server didn't
            // state), so it is never a box inside its tile; under their
            // name's bar the top row's corners are the bar's, square.
            let barFoot = layout.mediaBubble.flatMap { _ in layout.pictures.map(\.minY).min() }
            let pictureCorners = corners(blocks - 1)
            for (index, (picture, frame)) in zip(pictures, layout.pictures).enumerated() {
                // The last one shown says how many more there are.
                let more = index == layout.pictures.count - 1 ? MediaFlow.messageMore(pictures.count) : 0
                func label(_ name: String) -> String { more > 0 ? "\(name), \(Strings.morePictures(more))" : name }
                let squareTop = barFoot.map { frame.minY <= $0 + 0.5 } ?? false
                let tileCorners = squareTop ? pictureCorners.squareTop : pictureCorners
                if let media = picture.attached {
                    items.append(.media(ChatMedia(key: media.key, isVideo: media.isVideo, thumbhash: media.item.thumbhash, label: label(Strings.media(isVideo: media.isVideo, name: media.item.name)),
                                                  covers: true, squareTop: squareTop, corners: tileCorners, more: more), frame: frame))
                    hits.insert(ChatHit(frame: frame, action: .openMedia(media.key)), at: 0)
                    // "+N" stands where the ring would: a tap there opens it.
                    if more > 0, !media.isVideo { continue }
                    let ring = media.isVideo ? MediaStatusLayout.badgeHit(in: frame) : ChatUpload.ring(in: frame).insetBy(dx: -8, dy: -8)
                    hits.insert(ChatHit(frame: ring, action: .toggleDownload(media.key)), at: 0)
                    continue
                }
                let key = MediaLoader.sentKey(picture.id)
                let upload = uploading ? ChatUpload(key: picture.id, failed: failure) : nil
                items.append(.media(ChatMedia(key: key, isVideo: picture.isVideo, thumbhash: picture.thumbhash, label: label(picture.isVideo ? Strings.video : Strings.picture), upload: upload,
                                              covers: true, squareTop: squareTop, corners: tileCorners, more: more), frame: frame))
                if failure {
                    hits.insert(ChatHit(frame: frame, action: .retry(localId: item.id)), at: 0)
                } else if uploading {
                    // Telegram's cancel: the ring's middle takes this one out.
                    hits.insert(ChatHit(frame: ChatUpload.ring(in: frame).insetBy(dx: -8, dy: -8), action: .cancelUpload(messageId: item.id, piece: picture.id)), at: 0)
                    hits.append(ChatHit(frame: frame, action: .openMedia(key)))
                } else {
                    hits.append(ChatHit(frame: frame, action: .openMedia(key)))
                }
            }
            // A file's card, as an agent's: its ring reads or pauses it, the
            // rest opens it once here.
            for (file, frame) in zip(files, layout.cards) {
                let drawn = ChatMediaPlan.draw(ChatMediaPlan.card(file: file), in: frame, environment: environment)
                items += drawn.items
                hits.insert(drawn.hit, at: 0)
                let chip = ResultCardLayout(frame: frame, opens: true).chip
                hits.insert(ChatHit(frame: chip.insetBy(dx: -8, dy: -8), action: .toggleDownload(file.key)), at: 0)
            }
            if let linked, let frame = layout.artifactCard {
                let drawn = ChatMediaPlan.draw(linked, in: frame, environment: environment)
                items += drawn.items
                hits.insert(drawn.hit, at: 0)
            }
            if let web, let card = layout.linkCard {
                let drawn = ChatMediaPlan.draw(web, layout: card, environment: environment)
                items += drawn.items
                hits.insert(drawn.hit, at: 0)
            }
            if let reactions, let placed = layout.reactions {
                items += reactions.items(placed)
                hits.insert(contentsOf: reactions.hits(placed), at: 0)
            }
            // The mark says where it is, so the bubble is never dimmed.
            if let box = layout.delivery {
                if let pill = layout.deliveryPill {
                    items.append(.box(ChatBox(frame: pill, fill: Palette.deliveryPill, radius: pill.height / 2)))
                }
                if other {
                    if let time { items.append(.text(time, status.time.offsetBy(dx: box.minX, dy: box.minY))) }
                } else {
                    let placed = ChatDeliveryMark.items(status, box: box, time: time, state: delivery, tint: ink, message: item.id)
                    items += placed.items
                    if failure { hits.insert(ChatHit(frame: placed.mark.insetBy(dx: -8, dy: -8), action: .retry(localId: item.id)), at: 0) }
                }
            }
            // In a channel a message of only pictures or files is held too, for its actions.
            let blocksShown = layout.pictures + layout.cards + (layout.artifactCard.map { [$0] } ?? [])
            if people != nil, layout.bubble == nil, !blocksShown.isEmpty {
                hits.append(ChatHit(frame: blocksShown.reduce(CGRect.null) { $0.union($1) }, action: .copyMenu(item.text), hold: true))
            }
            let cardTitle = linked.map { $0.artifact.title.isEmpty ? Strings.untitledArtifact : $0.artifact.title }
            let label = ([other ? people?.name(item.author) ?? "" : "", item.withAI ? Strings.WithAI.mark : ""] + (lead?.labels ?? []) + [text] + files.map(\.item.name) + [cardTitle ?? "", web?.label ?? "", failure ? Strings.sendFailed : "", other ? "" : item.receipt.map(Strings.Receipts.label) ?? ""]).filter { !$0.isEmpty }.joined(separator: ", ")
            let shape = (layout.bubble ?? layout.mediaBubble).map { bubbleBox($0, block: 0) }
                ?? ChatBox(frame: blocksShown.reduce(CGRect.null) { $0.union($1) })
            let flight = ChatRowFlight(bubble: shape, text: layout.text, status: layout.delivery, media: !pictures.isEmpty)
            let selection = layout.bubble.flatMap { bubble in
                selectable.isEmpty ? nil : ChatSelectable(texts: selectable, whole: item.text, frame: bubble, card: false)
            }
            return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: hits, accessibilityLabel: layout.reactions == nil ? label : BubbleReactions.spoken(label, item.reactions), toggles: layout.foldControl == nil ? nil : toggles, flight: flight, mine: true, fromAnotherPerson: other, selection: selection,
                               holdsReactions: layout.reactions != nil)
        case .collaborator, .own, .failure, .unreadable, .tool, .turnEnd, .trace, .question, .section, .actionResult, .formAnswer, .formRecord, .thinking, .divider, .configuration, .service, .call, .callUnavailable:
            // Planned above.
            return ChatRowPlan(id: item.id, size: CGSize(width: width, height: 0), items: [])
        }
    }

    /// A person's own message's mark.
    static func mark(_ item: ChatItem) -> MessageDelivery {
        switch (item.delivery, item.receipt) {
        case (.sending, _): .sending
        case (.failed, _): .failed
        case (_, .people?): .read
        case (_, .agent?): .accepted
        case (_, .sent?), (.pending, nil): .received
        case (.sent, nil): .accepted
        }
    }

    /// A pill across a channel's transcript: its day over a day's first
    /// message, or "Unread messages" in blue over the first the reader
    /// hadn't read.
    static func divider(_ label: String, id: String, key: Key) -> ChatRowPlan {
        let environment = key.environment
        let style = ChatTextStyle(.system(.semibold), size: MessagingMetrics.pillTextSize)
        let ink = id == ChannelChat.dividerId ? Palette.unreadText : Palette.separatorText
        let words = MeasuredText(style.string(label, color: ink, lineBreakMode: .byTruncatingTail, in: environment), maxLines: 1)
        let layout = SeparatorPillLayout(width: key.width, maxWidth: key.maxContentWidth, label: words.layout(width: key.width).size)
        let items: [ChatDrawItem] = [
            .box(ChatBox(frame: layout.pill, fill: Palette.separatorPill, radius: layout.pill.height / 2)),
            .text(words.layout(for: layout.label), layout.label),
        ]
        return ChatRowPlan(id: id, size: layout.size, items: items, accessibilityLabel: label)
    }

    /// A channel's service message: its words (a known type in this app's
    /// own, with the person's name as it is now) centred, italic and
    /// faded, with no bubble, name or face. The person's name is a little
    /// stronger, and a tap on it opens them.
    static func service(_ message: MessagingWire.Message, id: String, key: Key) -> ChatRowPlan {
        let deleted = message.status == .deleted
        let names = key.people?.names ?? [:]
        let line = deleted ? Strings.Messaging.deleted : MessagingRules.serviceText(message, names: names)
        let subject = deleted ? nil : MessagingRules.serviceSubject(message, names: names)
        let style = ChatTextStyle(.figtreeOblique(.regular), size: MessagingMetrics.serviceTextSize, lineHeight: 18)
        let string = NSMutableAttributedString(attributedString: style.string(line, color: Palette.textSecondary, alignment: .center, in: key.environment))
        if let subject, NSMaxRange(subject.range) <= string.length {
            string.addAttribute(.font, value: style.with(.figtreeOblique(.semibold)).font(in: key.environment), range: subject.range)
        }
        let words = MeasuredText(string)
        let measured = words.layout(width: ServiceLineLayout.textWidth(width: key.width, maxWidth: key.maxContentWidth))
        let layout = ServiceLineLayout(width: key.width, maxWidth: key.maxContentWidth, label: measured.size)
        // Laid out at the label's own width, so the name's rects are where it is drawn.
        let placed = words.layout(width: layout.label.width)
        let hits = subject.map { subject in
            placed.selectionRects(for: subject.range).map { rect in
                ChatHit(frame: rect.offsetBy(dx: layout.label.minX, dy: layout.label.minY).insetBy(dx: -4, dy: -6), action: .openPerson(subject.userId))
            }
        } ?? []
        return ChatRowPlan(id: id, size: layout.size, items: [.text(placed, layout.label)], hits: hits, accessibilityLabel: line)
    }

    /// A call message whose call is gone: one line, centred and faded as
    /// a service message's.
    static func callUnavailable(id: String, key: Key) -> ChatRowPlan {
        let line = Strings.HappyCalls.callUnavailable
        let style = ChatTextStyle(.figtreeOblique(.regular), size: MessagingMetrics.serviceTextSize, lineHeight: 18)
        let words = MeasuredText(style.string(line, color: Palette.textSecondary, alignment: .center, in: key.environment))
        let measured = words.layout(width: ServiceLineLayout.textWidth(width: key.width, maxWidth: key.maxContentWidth))
        let layout = ServiceLineLayout(width: key.width, maxWidth: key.maxContentWidth, label: measured.size)
        return ChatRowPlan(id: id, size: layout.size, items: [.text(words.layout(width: layout.label.width), layout.label)], accessibilityLabel: line)
    }

    /// A Happy Call: desktop's call card, on the side of whoever started
    /// it. Its glyph on its tone's wash, how it went and when (and how long),
    /// and under a hairline what it offers: joining it, or its recording.
    /// A tap on the card does what it offers (`openCall`).
    static func call(_ entry: HappyCallEntry, id: String, key: Key) -> ChatRowPlan {
        let environment = key.environment
        let own = entry.startedBy == key.people?.me
        typealias S = Strings.HappyCalls
        let title: String = switch (entry.status, entry.outcome) {
        case (.ringing, _): own ? S.calling : S.incoming
        case (.active, _): S.inProgress
        case (_, .missed?): S.missed
        case (_, .declined?): S.declined
        case (_, .notConnected?): S.notConnected
        default: S.voiceCall
        }
        let (tint, wash): (ColorToken, ColorToken) = switch (entry.status, entry.outcome) {
        case (.ringing, _), (.active, _): (Palette.callLive, Palette.callLiveWash)
        case (_, .missed?), (_, .declined?), (_, .notConnected?): (Palette.callFailed, Palette.callFailedWash)
        default: (Palette.callEnded, Palette.callEndedWash)
        }
        let time = MessageTime.string(entry.startedAt)
        let meta: String = switch entry.status {
        case .ended where entry.outcome == .connected && entry.durationMs != nil: [time, S.length(milliseconds: entry.durationMs ?? 0)].joined(separator: " · ")
        case .ended: time
        default: S.started(time)
        }
        let band: (icon: Icon, text: String, tint: ColorToken)? = switch entry.band {
        case .join?: entry.joined ? (.ionicons("call"), S.youreIn, Palette.textSecondary) : (.ionicons("call"), S.joinCall, Palette.callLive)
        case .recording?:
            switch entry.recording {
            case .ready(let durationMs): (.ionicons("play-circle"), S.play + " · " + S.clock(milliseconds: durationMs), Palette.unreadText)
            case .recording: (.ionicons("time-outline"), S.saving, Palette.textSecondary)
            case .processing: (.ionicons("time-outline"), S.preparing, Palette.textSecondary)
            case .failed, .none: (.ionicons("alert-circle-outline"), S.recordingUnavailable, Palette.callFailed)
            }
        case nil: nil
        }
        let titleStyle = ChatTextStyle(.figtree(.semibold), size: 15, lineHeight: 20)
        let metaStyle = ChatTextStyle(.figtree(.regular), size: 13, lineHeight: 16)
        let titleText = MeasuredText(titleStyle.string(title, color: Palette.text, lineBreakMode: .byTruncatingTail, in: environment), maxLines: 1)
        let metaText = MeasuredText(metaStyle.string(meta, color: Palette.textSecondary, lineBreakMode: .byTruncatingTail, in: environment), maxLines: 1)
        let bandText = band.map { MeasuredText(metaStyle.string($0.text, color: $0.tint, lineBreakMode: .byTruncatingTail, in: environment), maxLines: 1) }
        let textWidth = HappyCallCardLayout.textWidth(width: key.width, maxWidth: key.maxContentWidth)
        let bandWidth = HappyCallCardLayout.bandTextWidth(width: key.width, maxWidth: key.maxContentWidth)
        let layout = HappyCallCardLayout(width: key.width, maxWidth: key.maxContentWidth, own: own, title: titleText.layout(width: textWidth).size,
                                         meta: metaText.layout(width: textWidth).size, band: bandText?.layout(width: bandWidth).size)
        var items: [ChatDrawItem] = [
            .box(ChatBox(frame: layout.card, fill: Palette.callCard, radius: HappyCallMetrics.cardRadius, depth: Palette.bubbleDepth)),
            .box(ChatBox(frame: layout.circle, fill: wash, radius: layout.circle.height / 2)),
            .icon(.ionicons("call"), size: HappyCallMetrics.glyph, frame: layout.glyph, tint: tint),
            .text(titleText.layout(for: layout.title), layout.title),
        ]
        if let frame = layout.meta { items.append(.text(metaText.layout(for: frame), frame)) }
        if let band, let bandText, let separator = layout.separator, let icon = layout.bandIcon, let label = layout.bandLabel {
            items.append(.box(ChatBox(frame: separator, fill: Palette.callHairline)))
            items.append(.icon(band.icon, size: HappyCallMetrics.bandIcon, frame: icon, tint: band.tint))
            items.append(.text(bandText.layout(for: label), label))
        }
        let label = [title, meta, band?.text].compactMap { $0 }.joined(separator: ", ")
        return ChatRowPlan(id: id, size: layout.size, items: items, hits: [ChatHit(frame: layout.card, action: .openCall(entry.id))], accessibilityLabel: label)
    }

    /// A setting of the run changed: desktop's muted notice line, a gear
    /// and the change, at the start of the column as a turn's status line.
    static func configuration(_ change: ConfigurationChange, id: String, key: Key) -> ChatRowPlan {
        let line = change.text(catalog: key.catalog)
        let label = ChatTextStyles.activityText.string(line, color: Palette.textSecondary, lineBreakMode: .byTruncatingTail, in: key.environment)
        let layout = TurnStatusLayout(width: key.width, maxContentWidth: key.maxContentWidth, labelWidth: ChatTextLayout(unwrapped: label).size.width, leads: true, afterStep: false)
        var items: [ChatDrawItem] = [.text(ChatTextLayout(label, width: layout.label.width, maxLines: 1), layout.label)]
        if let glyph = layout.glyph {
            items.insert(.icon(.ionicons("settings-outline"), size: TurnStatusLayout.Metrics.glyph, frame: glyph, tint: Palette.textSecondary), at: 0)
        }
        return ChatRowPlan(id: id, size: layout.size, items: items, accessibilityLabel: line)
    }

    /// `string` with the people `item` mentions lit as the agent chat
    /// lights a mention: the strong face in the mention's ink, and the
    /// reader's own on its tint. On a filled bubble (`ink`, its words'
    /// colour) a mention is the strong face alone, in that ink.
    /// `string` on a filled bubble: what it lit in the mention's ink (a
    /// reference to an agent or person) in `ink` instead, with no tint, so
    /// it reads on the fill; its strong face says it is one.
    static func inked(_ string: NSAttributedString, _ ink: ColorToken) -> NSAttributedString {
        let mention = UIColor(Palette.mention)
        let lit = NSMutableAttributedString(attributedString: string)
        // A link's mention is marked; a dynamic ink made again isn't equal to the one it was made from.
        lit.enumerateAttribute(.chatMention, in: NSRange(location: 0, length: lit.length)) { value, range, _ in
            guard value != nil else { return }
            lit.addAttribute(.foregroundColor, value: UIColor(ink), range: range)
            lit.removeAttribute(.backgroundColor, range: range)
        }
        lit.enumerateAttribute(.foregroundColor, in: NSRange(location: 0, length: lit.length)) { value, range, _ in
            guard (value as? UIColor) == mention else { return }
            lit.addAttribute(.foregroundColor, value: UIColor(ink), range: range)
            lit.removeAttribute(.backgroundColor, range: range)
        }
        return lit
    }

    /// A tap on each "@Name" `item` lights in `drawn` (placed at `frame`):
    /// that person's profile. As `mentioning` finds them, so what is lit
    /// is what opens.
    static func mentionHits(_ drawn: ChatTextLayout, frame: CGRect, item: ChatItem, people: ChatPeople?) -> [ChatHit] {
        guard let people, !item.deleted, !item.mentions.isEmpty else { return [] }
        return MessagingRules.mentionRanges(in: drawn.string.string, mentions: item.mentions, names: people.names).flatMap { range, userId in
            drawn.selectionRects(for: range).map { ChatHit(frame: $0.offsetBy(dx: frame.minX, dy: frame.minY).insetBy(dx: -2, dy: -2), action: .openPerson(userId)) }
        }
    }

    static func mentioning(_ string: NSAttributedString, item: ChatItem, people: ChatPeople?, ink: ColorToken? = nil, in environment: TextEnvironment?) -> NSAttributedString {
        guard let people, !item.deleted else { return string }
        let ranges = item.mentions.isEmpty ? [] : MessagingRules.mentionRanges(in: string.string, mentions: item.mentions, names: people.names)
        // In a channel `@happy` is a chip whether or not it summoned: the writer's own agent.
        let happy = people.messaging ? MessagingRules.happyRanges(in: string.string) : []
        // `@channel` is lit only where its writer meant everyone.
        let everyone = item.mentionsChannel ? MessagingRules.channelRanges(in: string.string) : []
        guard !ranges.isEmpty || !happy.isEmpty || !everyone.isEmpty else { return string }
        let lit = NSMutableAttributedString(attributedString: string)
        let strong = ChatTextStyles.text.with(ChatTextStyles.text.strongFace).font(in: environment)
        for range in happy where NSMaxRange(range) <= lit.length {
            lit.addAttributes([.foregroundColor: UIColor(ink ?? Palette.agentName), .font: strong], range: range)
            if ink == nil { lit.addAttribute(.backgroundColor, value: UIColor(Palette.replyQuoteFill), range: range) }
        }
        for range in everyone where NSMaxRange(range) <= lit.length {
            lit.addAttributes([.foregroundColor: UIColor(ink ?? Palette.mention), .font: strong], range: range)
            if item.author != people.me, ink == nil { lit.addAttribute(.backgroundColor, value: UIColor(Palette.mentionMe), range: range) }
        }
        for (range, userId) in ranges where NSMaxRange(range) <= lit.length {
            lit.addAttributes([.foregroundColor: UIColor(ink ?? Palette.mention), .font: strong], range: range)
            if userId == people.me, ink == nil { lit.addAttribute(.backgroundColor, value: UIColor(Palette.mentionMe), range: range) }
        }
        return lit
    }

    /// An agent message's pieces in the parts `layout` places: desktop's
    /// agent text (Figtree 16/24 markdown, soft breaks as spaces, blocks 8
    /// apart, no copy buttons: a long press selects and copies) and the
    /// pictures, recordings, files and artifacts where they
    /// were presented.
    /// `inner`: how wide its runs are, the agent chat's column's unless
    /// said; `displayOnly`: its Gen UI cards are drawn, nothing in them runs;
    /// `standsAlone`: they stand on the wallpaper, in no bubble.
    static func body(_ item: ChatItem, key: Key, syntax: CodeSyntaxService, proposals: [String: ProposalShown], widgets: [String: WidgetShown] = [:], revealable: Bool = false,
                     inner: CGFloat? = nil, displayOnly: Bool = false, standsAlone: Bool = false, layout: ([MessageLayout.Part]) -> MessageLayout) -> ChatRowPlan {
        let environment = key.environment
        // Always use bubbles: what an agent's message holds stands outside them; in a channel (`displayOnly`), in its one bubble.
        let attached = key.bubbles && !displayOnly
        let text = HappyReferences.plain(item.text, instanceId: key.references.instanceId, server: key.references.server, view: key.references.view)
        var parts: [MessageLayout.Part] = []
        enum Draft {
            case markdown(MarkdownPiece)
            case gallery([Media])
            case tree(ChatMediaPlan.Tree)
            case card(ChatMediaPlan.Card)
            case artifactCard(ChatMediaPlan.ArtifactCard)
            case genUIMessage(GenUIMessageEmbed)
            case widget(WidgetEmbed)
            case proposal(String)
            case sticker(ChatSticker)
            /// Words the planner writes, read but not selectable.
            case line(MarkdownPiece)
        }
        var drafts: [Draft] = []
        var spoken: [String] = text.isEmpty ? [] : [text]
        func genUI(_ toolCallId: String, _ document: GenUIRenderDocument, _ pictures: [String: GenUIPicture], _ recorded: GenUIRecordedCard?, _ form: GenUIFormState?) {
            let width = inner ?? MessageLayout.agentInner(width: key.width, maxContentWidth: key.maxContentWidth)
            // An automaton's forms are always taken (API.md, "Automata").
            var served = key.references.genUIServed
            if key.author != nil { served.forms = true }
            let displayOnly = displayOnly || item.forwarded != nil
            var embed = GenUIMessageEmbed(agentId: displayOnly ? nil : key.agentId, toolCallId: toolCallId, document: document, width: width, environment: environment,
                                          served: served, pictures: pictures, recorded: recorded, form: form, standsAlone: standsAlone)
            embed.displayOnly = displayOnly
            embed.row = item.id
            embed.expanded = key.expanded[embed.identity] ?? []
            drafts.append(.genUIMessage(embed))
            parts.append(.page(height: embed.height))
            spoken.append(document.fallback)
        }
        func line(_ words: String) {
            let markdown = MarkdownPiece(words, color: Palette.cardDetail, diagrams: ChatMermaidHeights(row: item.id), syntax: syntax, in: environment, body: ChatTextStyles.text, header: ChatTextStyles.header)
            drafts.append(.line(markdown))
            parts.append(.markdown(markdown.blocks))
            spoken.append(words)
        }
        for (index, piece) in item.pieces.enumerated() {
            switch piece {
            case .text(let text):
                let resolved = HappyReferences.markdown(text, instanceId: key.references.instanceId, server: key.references.server, view: key.references.view)
                let markdown = MarkdownPiece(
                    resolved, color: Palette.text, diagrams: ChatMermaidHeights(row: item.id), syntax: syntax, in: environment,
                    body: ChatTextStyles.text, header: ChatTextStyles.header, links: key.references, server: key.server, copied: text, chatMath: .cluster
                )
                drafts.append(.markdown(markdown))
                parts.append(.markdown(markdown.blocks))
            case .gallery(let media, let columns):
                drafts.append(.gallery(media))
                parts.append(.media(media.map(Self.layoutItem), columns: columns))
            case .tree(let media, let tree):
                let planned = ChatMediaPlan.tree(media, tree, environment: environment)
                drafts.append(.tree(planned))
                parts.append(.tree(planned.boxes))
            case .file(let media):
                drafts.append(.card(ChatMediaPlan.card(file: media, standsAlone: attached)))
                parts.append(.file)
            case .artifact(let artifact):
                // An artifact is never drawn in the conversation, whatever its
                // `display`: its card, with its picture when it has one,
                // opens it, an app full screen.
                let app = key.references.isApp(artifact.id, version: artifact.version, opensLatest: artifact.opensLatest)
                drafts.append(.artifactCard(ChatMediaPlan.ArtifactCard(artifact: artifact, app: app, preview: key.references.previews[artifact.id])))
                parts.append(.artifactCard)
            case .genUI(let toolCallId, let document, let pictures, let recorded, let form):
                genUI(toolCallId, document, pictures, recorded, form)
            case .sidebarProposal(let artifactId):
                // Drawn by the sidebar's own rows once it is read.
                if let shown = proposals[artifactId], shown.status != .loading, shown.status != .missing {
                    drafts.append(.proposal(artifactId))
                    parts.append(.proposal(shown.input))
                } else {
                    let line = proposals[artifactId]?.status == .missing ? Strings.proposalMissing : Strings.proposalLoading
                    let markdown = MarkdownPiece(line, color: Palette.cardDetail, diagrams: ChatMermaidHeights(row: item.id), syntax: syntax, in: environment, body: ChatTextStyles.text, header: ChatTextStyles.header)
                    drafts.append(.line(markdown))
                    parts.append(.markdown(markdown.blocks))
                    spoken.append(line)
                }
            case .space(let id, let title):
                let named = title.isEmpty ? Strings.Messaging.space : title
                drafts.append(.card(ChatMediaPlan.Card(glyph: .ionicons("layers-outline"), title: named, detail: Strings.Messaging.space, action: .openSpace(id: id, title: title))))
                parts.append(.card)
                spoken.append(named)
            case .widget(let widgetId, let name, let snapshot):
                // Live, under its name, where the server keeps widgets; else,
                // and once it is gone, the card as it was presented.
                let shown = widgets[widgetId] ?? .unserved
                if case .live(let widget) = shown {
                    line(widget.name)
                    let width = inner ?? MessageLayout.agentInner(width: key.width, maxContentWidth: key.maxContentWidth)
                    let traits = GenUITraits(text: environment, displayScale: environment?.displayScale ?? 2)
                    let embed = WidgetEmbed(widget: widget, width: width, traits: traits, served: key.references.genUIServed,
                                            expanded: key.expanded[WidgetEmbed.card(widget.id)] ?? [], row: item.id,
                                            turn: drafts.count { if case .widget(let other) = $0 { other.widget.id == widget.id } else { false } })
                    drafts.append(.widget(embed))
                    parts.append(.page(height: embed.height))
                    spoken.append(widget.document(in: nil).fallback)
                } else {
                    if shown == .gone { line(Strings.Widgets.removed(name)) } else if shown == .loading, !name.isEmpty { line(name) }
                    if case .genUI(let toolCallId, let document, let pictures, let recorded, let form) = snapshot {
                        genUI(toolCallId, document, pictures, recorded, form)
                    }
                }
            case .sticker(let media):
                let sticker = ChatSticker(media, message: item.id, index: index)
                drafts.append(.sticker(sticker))
                parts.append(.sticker(sticker.art.pixels))
                spoken.append(sticker.art.label)
            case .picture, .sentFile:
                break
            }
        }
        // A Happy link the agent wrote closes its message with what the
        // server says it names, as a person's message does (`linkPreviews`).
        if !item.text.isEmpty, let named = key.references.linkPreview(in: item.text), named.kind == .happy {
            drafts.append(.card(ChatMediaPlan.happyCard(named)))
            parts.append(.card)
        }
        let layout = layout(parts)
        var items: [ChatDrawItem] = []
        var hits: [ChatHit] = []
        var selectable: [ChatSelectable.Text] = []
        var proposals: [(artifactId: String, layout: SidebarProposalLayout, frame: CGRect)] = []
        var stickers = CGRect.null
        func media(_ media: Media, _ frame: CGRect, covers: Bool = false) {
            items.append(.media(ChatMedia(key: media.key, isVideo: media.isVideo, thumbhash: media.item.thumbhash, label: Strings.media(isVideo: media.isVideo, name: media.item.name), covers: covers), frame: frame))
            hits.insert(ChatHit(frame: frame, action: .openMedia(media.key)), at: 0)
            // Telegram's ring pauses or resumes the download; a video's
            // play button plays, so its badge does that instead.
            let ring = media.isVideo ? MediaStatusLayout.badgeHit(in: frame) : ChatUpload.ring(in: frame).insetBy(dx: -8, dy: -8)
            hits.insert(ChatHit(frame: ring, action: .toggleDownload(media.key)), at: 0)
        }
        func card(_ card: ChatMediaPlan.Card, _ frame: CGRect) {
            let drawn = ChatMediaPlan.draw(card, in: frame, environment: environment)
            items += drawn.items
            hits.insert(drawn.hit, at: 0)
            if let file = card.file {
                let chip = ResultCardLayout(frame: frame, opens: true).chip
                hits.insert(ChatHit(frame: chip.insetBy(dx: -8, dy: -8), action: .toggleDownload(file.key)), at: 0)
            }
        }
        for (placed, draft) in zip(layout.parts, drafts) {
            switch (placed, draft) {
            case (.markdown(let placed, let origin), .markdown(let markdown)):
                let drawn = markdown.draw(placed, origin: origin)
                items += drawn.items
                hits += drawn.hits
                selectable += drawn.texts
            case (.media(let frames), .gallery(let gallery)):
                for (one, frame) in zip(gallery, frames) { media(one, frame) }
            case (.tree(let tree, let origin), .tree(let planned)):
                for (index, frame) in tree.items.sorted(by: { $0.key < $1.key }) where planned.media.indices.contains(index) {
                    let one = planned.media[index]
                    let placed = frame.offsetBy(dx: origin.x, dy: origin.y)
                    if one.isVisual { media(one, placed) } else { card(ChatMediaPlan.card(file: one, standsAlone: attached), placed) }
                }
                for (id, frame) in tree.texts.sorted(by: { $0.key < $1.key }) {
                    guard let text = planned.texts[id] else { continue }
                    let placed = frame.offsetBy(dx: origin.x, dy: origin.y)
                    items.append(.text(text.layout(for: placed), placed))
                }
            case (.card(let frame), .card(let drafted)):
                card(drafted, frame)
            case (.card(let frame), .artifactCard(let drafted)):
                let drawn = ChatMediaPlan.draw(drafted, in: frame, standsAlone: standsAlone, environment: environment)
                items += drawn.items
                hits.insert(drawn.hit, at: 0)
            case (.page(let frame), .genUIMessage(let embed)):
                items.append(.embed(.genUIMessage(embed), frame: frame))
            case (.page(let frame), .widget(let embed)):
                items.append(.embed(.widget(embed), frame: frame))
            case (.markdown(let placed, let origin), .line(let markdown)):
                items += markdown.draw(placed, origin: origin).items
            case (.proposal(let layout, let frame), .proposal(let artifactId)):
                proposals.append((artifactId, layout, frame))
            case (.sticker(let frame), .sticker(let sticker)):
                let drawing = StickerLayout.drawing(frame)
                items.append(.sticker(sticker, frame: drawing))
                stickers = stickers.union(drawing)
                if sticker.art.animated { hits.insert(ChatHit(frame: frame, action: .playSticker(sticker.id)), at: 0) }
            default:
                break
            }
        }
        // With no words of its own, a hold is on the sticker.
        if selectable.isEmpty, !stickers.isNull { hits.append(ChatHit(frame: stickers, action: .copyMenu(""), hold: true)) }
        // Each picture and recording reads as itself (`ChatMediaView`).
        return ChatRowPlan(
            id: item.id, size: layout.size, items: items, hits: hits, accessibilityLabel: spoken.joined(separator: "\n\n"), proposals: proposals,
            revealable: revealable, selection: .covering(items, texts: selectable, whole: item.text) ?? (stickers.isNull ? nil : .wordless(stickers))
        )
    }

    /// The agent's reasoning, with Show thinking: "Thinking" in the quiet
    /// colour, then what it thought quoted under it, in from the column's
    /// left and quiet too, always open. No bar beside it and no sweep while
    /// it streams: it grows as its words come, as the agent's words do.
    static func thinking(_ item: ChatItem, key: Key, syntax: CodeSyntaxService) -> ChatRowPlan {
        let environment = key.environment
        let text = item.text
        guard !text.isEmpty else { return ChatRowPlan(id: item.id, size: CGSize(width: key.width, height: 0), items: []) }
        let label = MarkdownPiece(
            Strings.ThinkingShown.label, color: Palette.textSecondary, selectable: false, diagrams: ChatMermaidHeights(row: item.id), syntax: syntax, in: environment,
            body: ChatTextStyles.activityBody, header: ChatTextStyles.activityHeader
        )
        let body = MarkdownPiece(
            HappyReferences.markdown(text, instanceId: key.references.instanceId, server: key.references.server, view: key.references.view), color: Palette.textSecondary,
            diagrams: ChatMermaidHeights(row: item.id), syntax: syntax, in: environment,
            body: ChatTextStyles.activityBody, header: ChatTextStyles.activityHeader, links: key.references, server: key.server, copied: text
        )
        let layout = MessageLayout.agent(width: key.width, maxContentWidth: key.maxContentWidth, parts: [.markdown(label.blocks), .quote(body.blocks)])
        var items: [ChatDrawItem] = []
        var hits: [ChatHit] = []
        var selectable: [ChatSelectable.Text] = []
        for (placed, piece) in zip(layout.parts, [label, body]) {
            guard case .markdown(let markdown, let origin) = placed else { continue }
            let drawn = piece.draw(markdown, origin: origin)
            items += drawn.items
            hits += drawn.hits
            selectable += drawn.texts
        }
        return ChatRowPlan(
            id: item.id, size: layout.size, items: items, hits: hits, accessibilityLabel: "\(Strings.ThinkingShown.label)\n\n\(text)",
            selection: .covering(items, texts: selectable, whole: text)
        )
    }

    /// What a failure card's action does, as desktop's card offers it:
    /// run the turn again, or, with another model picked in the composer,
    /// move there and continue.
    enum FailureAction: Equatable {
        case retry
        case switchTo(SwitchTarget)
    }

    /// The model the composer would send with, which a failure card offers
    /// to continue on; `label` names the model as its picker does.
    struct SwitchTarget: Equatable {
        var mode: AgentWire.Mode
        var label: String
    }

    /// The action a failure's card offers now; nil once it was acted on,
    /// or where running it again can't help.
    static func action(_ failure: Failure, target: SwitchTarget?) -> FailureAction? {
        guard failure.resolution == nil, failure.retryable else { return nil }
        if let target, let providerId = failure.providerId,
           target.mode.providerId != providerId || (failure.modelId.map { $0 != target.mode.modelId } ?? false) {
            return .switchTo(target)
        }
        return .retry
    }

    /// A failure card's Copy details.
    static func detailsCopy(_ id: String) -> String { "\(id)#details" }

    /// What a failure card's Details say, one line each, as copied: what
    /// was sent to the team's own endpoint that refused it.
    static func details(_ request: Failure.Request) -> [String] {
        [
            request.url.map { "\(Strings.endpointURL): \($0)" },
            request.model.map { "\(Strings.modelSent): \($0)" },
            request.status.map { "\(Strings.httpStatus): \($0)" },
            request.code.map { "\(Strings.errorCode): \($0)" },
        ].compactMap { $0 }
    }

    /// desktop's failure card (`ConversationErrorCard`): "Failure", the
    /// reason, the daemon's steps, what a team's own endpoint was sent
    /// (Details, with Copy), and Retry or a switch, which becomes what was
    /// done once it is. `copied`: its Details were copied a moment ago.
    static func failure(_ failure: Failure, id: String, key: Key, syntax: CodeSyntaxService, copied: Bool = false) -> ChatRowPlan {
        let environment = key.environment
        func piece(_ text: String, _ color: ColorToken, selectable: Bool = false) -> MarkdownPiece {
            MarkdownPiece(text, color: color, selectable: selectable, diagrams: ChatMermaidHeights(row: id), syntax: syntax, in: environment, body: ChatTextStyles.text, header: ChatTextStyles.header)
        }
        var pieces: [MarkdownPiece] = [piece("**\(Strings.failure)**", Palette.statusError), piece(failure.reason, Palette.text, selectable: true)]
        pieces += failure.steps.map { piece($0, Palette.textSecondary) }
        let details = failure.request.map(Self.details) ?? []
        let copyIndex: Int?
        if !details.isEmpty {
            // Each value in code, so a model's exact name reads as it was sent.
            let lines = details.map { line -> String in
                guard let colon = line.range(of: ": ") else { return line }
                return "- \(line[..<colon.lowerBound]): `\(line[colon.upperBound...])`"
            }
            pieces.append(piece("**\(Strings.failureDetails)**\n\n" + lines.joined(separator: "\n"), Palette.text, selectable: true))
            copyIndex = pieces.count
            pieces.append(piece(copied ? Strings.copiedDetails : Strings.copyDetails, copied ? Palette.textSecondary : Palette.textLink))
        } else {
            copyIndex = nil
        }
        let action = key.actionable ? Self.action(failure, target: key.switchTarget) : nil
        let actionText: String? = switch action {
        case .retry?: Strings.retry
        case .switchTo(let target)?: Strings.switchAndContinue(target.label)
        case nil:
            switch failure.resolution {
            case .retried?: Strings.retried
            case .switched(_, let modelId)?: Strings.switched(key.modelNames[modelId] ?? modelId)
            case .handled?: Strings.handled
            case nil: nil
            }
        }
        if let actionText { pieces.append(piece(actionText, action == nil ? Palette.textSecondary : Palette.textLink)) }
        let layout = MessageLayout.agent(width: key.width, maxContentWidth: key.maxContentWidth, parts: pieces.map { .markdown($0.blocks) })
        var items: [ChatDrawItem] = []
        var hits: [ChatHit] = []
        for (placed, piece) in zip(layout.parts, pieces) {
            guard case .markdown(let markdown, let origin) = placed else { continue }
            let drawn = piece.draw(markdown, origin: origin)
            items += drawn.items
            hits += drawn.hits
        }
        // The action's whole line answers, a finger's room above and below.
        if action != nil, case .markdown(let markdown, let origin)? = layout.parts.last {
            hits.insert(ChatHit(frame: CGRect(origin: origin, size: markdown.size).insetBy(dx: 0, dy: -8), action: .retry(localId: failure.messageId)), at: 0)
        }
        if let copyIndex, layout.parts.indices.contains(copyIndex), case .markdown(let markdown, let origin) = layout.parts[copyIndex] {
            hits.insert(ChatHit(frame: CGRect(origin: origin, size: markdown.size).insetBy(dx: 0, dy: -8),
                                action: .copyMessage(id: Self.detailsCopy(id), text: details.joined(separator: "\n"))), at: 0)
        }
        let spoken = [Strings.failure, failure.reason] + failure.steps + (details.isEmpty ? [] : [Strings.failureDetails] + details + [Strings.copyDetails])
            + (actionText.map { [$0] } ?? [])
        return ChatRowPlan(id: id, size: layout.size, items: items, hits: hits, accessibilityLabel: spoken.joined(separator: "\n\n"))
    }

    /// A message that doesn't match the protocol schema: one muted line in
    /// italics where it stands, and "Report bug", which opens a GitHub issue
    /// filled in with where it was and why it failed, as Settings' Report
    /// an Issue opens the issues.
    static func unreadable(_ unreadable: ChatItem.Unreadable, id: String, key: Key, syntax: CodeSyntaxService) -> ChatRowPlan {
        func piece(_ text: String, _ color: ColorToken) -> MarkdownPiece {
            MarkdownPiece(text, color: color, diagrams: ChatMermaidHeights(row: id), syntax: syntax, in: key.environment, body: ChatTextStyles.text, header: ChatTextStyles.header)
        }
        let pieces = [piece("*\(Strings.messageFailedToDisplay)*", Palette.textSecondary), piece(Strings.reportBug, Palette.textLink)]
        let layout = MessageLayout.agent(width: key.width, maxContentWidth: key.maxContentWidth, parts: pieces.map { .markdown($0.blocks) })
        var items: [ChatDrawItem] = []
        for (placed, piece) in zip(layout.parts, pieces) {
            guard case .markdown(let markdown, let origin) = placed else { continue }
            items += piece.draw(markdown, origin: origin).items
        }
        // The button's whole line answers, a finger's room above and below.
        var hits: [ChatHit] = []
        if case .markdown(let markdown, let origin)? = layout.parts.last {
            hits.append(ChatHit(frame: CGRect(origin: origin, size: markdown.size).insetBy(dx: 0, dy: -8), action: .openURL(reportURL(unreadable, key: key).absoluteString)))
        }
        return ChatRowPlan(id: id, size: layout.size, items: items, hits: hits, accessibilityLabel: "\(Strings.messageFailedToDisplay)\n\n\(Strings.reportBug)")
    }

    /// A new issue on the app's tracker, filled in with nothing the message
    /// chose: IDs only when `MessageSchema.reportable`, the problem as its
    /// code and path (`MessageSchema.summary`) in a closed alphabet, the
    /// whole at most `reportLimit` long. No server address.
    static func reportURL(_ unreadable: ChatItem.Unreadable, key: Key) -> URL {
        let problem = String(String.UnicodeScalarView(unreadable.problem.unicodeScalars.filter { reportAlphabet.contains($0) }).prefix(160))
        let report = Strings.messageFailedReport(agentId: MessageSchema.reportable(key.agentId), messageId: MessageSchema.reportable(unreadable.messageId),
                                                 problem: problem.isEmpty ? "unknown" : problem)
        var components = URLComponents(url: Strings.Links.issues.appendingPathComponent("new"), resolvingAgainstBaseURL: false)
        components?.queryItems = [URLQueryItem(name: "title", value: report.title), URLQueryItem(name: "body", value: report.body)]
        if let url = components?.url, url.absoluteString.utf8.count <= reportLimit { return url }
        components?.queryItems = [URLQueryItem(name: "title", value: report.title)]
        return components?.url ?? Strings.Links.issues
    }

    static let reportLimit = 2_000
    private static let reportAlphabet = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_/*()+ ")

    /// happy-desktop's `AgentMessageActivity`: who it came from on one line,
    /// the message itself behind it. With the sender's one line on what it
    /// is, the line is the sender's name and that; without, "Message from"
    /// the sender. A sender nobody here can name shows by its ID's start.
    static func collaborator(_ item: ChatItem, agentId: String, explanation: String?, key: Key, opened: Bool, syntax: CodeSyntaxService) -> ChatRowPlan {
        let name = key.references.agents[agentId].map { $0.label.isEmpty ? Strings.untitledAgent : $0.label }
            ?? key.subagentTitles[agentId].map { $0.isEmpty ? Strings.subagent : $0 }
            ?? (agentId.count > 10 ? "\(agentId.prefix(8))…" : agentId)
        let verb: String? = switch explanation {
        case nil: Strings.agentMessage
        // A line that names its sender already says who it is from.
        case let explanation? where explanation.contains(agentId): nil
        default: name
        }
        // Desktop names a bare ID in the line by its agent's title.
        let line = explanation.map { HappyReferences.plain($0, instanceId: key.references.instanceId, server: key.references.server, view: key.references.view).replacingOccurrences(of: agentId, with: name) }
            ?? Strings.agentMessageFrom(name)
        return activity(item, glyph: Glyphs.icon("agents"), verb: verb, line: line, key: key, opened: opened, syntax: syntax)
    }

    /// The agent's message to itself (desktop #156's `self`): its own one
    /// line on what it is, or "Message to itself", the message behind it.
    static func own(_ item: ChatItem, explanation: String?, key: Key, opened: Bool, syntax: CodeSyntaxService) -> ChatRowPlan {
        let line = explanation.map { HappyReferences.plain($0, instanceId: key.references.instanceId, server: key.references.server, view: key.references.view) } ?? Strings.agentMessageToItself
        return activity(item, glyph: Glyphs.icon("agents"), verb: explanation == nil ? Strings.agentMessage : nil, line: line, key: key, opened: opened, syntax: syntax)
    }

    /// One compact activity line, a glyph, a word and a line, the message
    /// behind it when it has one: another agent's message, or this one's to itself.
    private static func activity(_ item: ChatItem, glyph: Icon, verb: String?, line: String, key: Key, opened: Bool, syntax: CodeSyntaxService) -> ChatRowPlan {
        let environment = key.environment
        let body = item.text
        let opens = !body.isEmpty
        let verbText = verb.map { ChatTextStyles.activityVerb.string($0, color: Palette.textSecondary, lineBreakMode: .byTruncatingTail, in: environment) }
        let lineText = ChatTextStyles.activityText.string(line, color: Palette.text, lineBreakMode: .byTruncatingTail, in: environment)
        let markdown = opened && opens ? MarkdownPiece(
            Markdown.joiningSoftBreaks(HappyReferences.markdown(body, instanceId: key.references.instanceId, server: key.references.server, view: key.references.view)), color: Palette.textSecondary,
            diagrams: ChatMermaidHeights(row: item.id), syntax: syntax, in: environment,
            body: ChatTextStyles.activityBody, header: ChatTextStyles.activityHeader, links: key.references, server: key.server, copied: body
        ) : nil
        let layout = AgentMessageLayout(
            width: key.width, maxContentWidth: key.maxContentWidth,
            verbWidth: verbText.map { ChatTextLayout(unwrapped: $0).size.width },
            textWidth: ChatTextLayout(unwrapped: lineText).size.width,
            opens: opens, body: markdown?.blocks
        )
        var items: [ChatDrawItem] = [.icon(glyph, size: AgentMessageLayout.Metrics.glyph, frame: layout.glyph, tint: Palette.textSecondary)]
        if let verbText, let frame = layout.verb { items.append(.text(ChatTextLayout(verbText, width: frame.width, maxLines: 1), frame)) }
        items.append(.text(ChatTextLayout(lineText, width: layout.text.width, maxLines: 1), layout.text))
        if let frame = layout.chevron {
            items.append(.icon(Glyphs.icon(opened ? "chevron-down" : "chevron-right"), size: AgentMessageLayout.Metrics.chevron, frame: frame, tint: Palette.textSecondary))
        }
        var hits: [ChatHit] = []
        if let markdown, let placed = layout.body {
            let drawn = markdown.draw(placed, origin: layout.bodyOrigin)
            items += drawn.items
            hits += drawn.hits
        }
        // The whole line opens and closes it, a finger's room above and below.
        if opens { hits.insert(ChatHit(frame: layout.header.insetBy(dx: 0, dy: -AgentMessageLayout.Metrics.paddingV), action: .toggleTool(item.id)), at: 0) }
        let spoken = [verb, line].compactMap { $0 }.joined(separator: " ") + (opened && opens ? "\n\n" + HappyReferences.plain(body, instanceId: key.references.instanceId, server: key.references.server, view: key.references.view) : "")
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: hits, accessibilityLabel: spoken)
    }

    /// A pipeline's result, told to the agent that started the run
    /// (`metadata.pipelineRun`): the outcome in its run row's colour, the
    /// pipeline and its version, the failure's one line under it. A tap
    /// opens the run; the message is the agent's to read, not the row's.
    static func pipelineNotice(_ item: ChatItem, run: AgentWire.PipelineRunNotice, key: Key) -> ChatRowPlan {
        let environment = key.environment
        let state = PipelineRunState(rawValue: run.state)
        let tile = state.map(PipelineRows.tile) ?? PipelineRows.neutral(.ionicons("git-network-outline"))
        let outcome = state.map(Strings.Pipelines.state) ?? run.state.capitalized
        let line = Strings.Pipelines.notice(name: run.pipelineName ?? run.pipelineId, version: run.version)
        let verbText = ChatTextStyles.activityVerb.string(outcome, color: tile.ink, lineBreakMode: .byTruncatingTail, in: environment)
        let lineText = ChatTextStyles.activityText.string(line, color: Palette.text, lineBreakMode: .byTruncatingTail, in: environment)
        let summary = run.summary.flatMap { $0.isEmpty ? nil : MeasuredText(ChatTextStyles.activityBody.string($0, color: Palette.textSecondary, lineBreakMode: .byTruncatingTail, in: environment), maxLines: 1) }
        let layout = AgentMessageLayout(
            width: key.width, maxContentWidth: key.maxContentWidth,
            verbWidth: ChatTextLayout(unwrapped: verbText).size.width, textWidth: ChatTextLayout(unwrapped: lineText).size.width,
            opens: true, body: summary.map { [.text($0.measurable)] }
        )
        var items: [ChatDrawItem] = [.icon(tile.icon, size: AgentMessageLayout.Metrics.glyph, frame: layout.glyph, tint: tile.ink)]
        if let frame = layout.verb { items.append(.text(ChatTextLayout(verbText, width: frame.width, maxLines: 1), frame)) }
        items.append(.text(ChatTextLayout(lineText, width: layout.text.width, maxLines: 1), layout.text))
        if let frame = layout.chevron {
            items.append(.icon(Glyphs.icon("chevron-right"), size: AgentMessageLayout.Metrics.chevron, frame: frame, tint: Palette.textSecondary))
        }
        var bottom = layout.header.maxY
        if let summary, let placed = layout.body?.blocks.first, case .text(let frame) = placed {
            let frame = frame.offsetBy(dx: layout.bodyOrigin.x, dy: layout.bodyOrigin.y)
            items.append(.text(summary.layout(for: frame), frame))
            bottom = frame.maxY
        }
        // The whole row opens the run, a finger's room above and below.
        let area = CGRect(x: layout.header.minX, y: layout.header.minY, width: layout.header.width, height: bottom - layout.header.minY)
        let hits = [ChatHit(frame: area.insetBy(dx: 0, dy: -AgentMessageLayout.Metrics.paddingV), action: .openPipelineRun(runId: run.runId, pipelineName: run.pipelineName))]
        let spoken = [outcome, line, run.summary].compactMap { $0 }.joined(separator: ". ")
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: hits, accessibilityLabel: spoken)
    }

    /// A Gen UI action's message (`metadata.genUiAction`), the server's or
    /// this phone's optimistic copy, drawn alike so one replaces the other
    /// unseen: the outcome's glyph and one line, the plugin or secret and
    /// what came of it. The words the agent reads are not shown.
    static func actionResult(_ item: ChatItem, result: GenUIActionResult, key: Key) -> ChatRowPlan {
        let environment = key.environment
        let tile = result.isFailure ? PipelineRows.tile(PipelineRunState.failed) : PipelineRows.tile(PipelineRunState.succeeded)
        let line = Strings.GenUI.result(result)
        let lineText = ChatTextStyles.activityText.string(line, color: Palette.text, lineBreakMode: .byTruncatingTail, in: environment)
        let layout = AgentMessageLayout(
            width: key.width, maxContentWidth: key.maxContentWidth,
            verbWidth: nil, textWidth: ChatTextLayout(unwrapped: lineText).size.width, opens: false, body: nil
        )
        var items: [ChatDrawItem] = [.icon(tile.icon, size: AgentMessageLayout.Metrics.glyph, frame: layout.glyph, tint: tile.ink)]
        items.append(.text(ChatTextLayout(lineText, width: layout.text.width, maxLines: 1), layout.text))
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: [], accessibilityLabel: line)
    }

    /// A non-blocking form's answer (`metadata.genUiForm`): a check and
    /// "Form answered". The card above it shows what was sent; the words
    /// the agent reads are not shown.
    static func formAnswer(_ item: ChatItem, key: Key) -> ChatRowPlan {
        let environment = key.environment
        let tile = PipelineRows.tile(PipelineRunState.succeeded)
        let line = Strings.GenUIForm.formAnswered(language: key.language)
        let lineText = ChatTextStyles.activityText.string(line, color: Palette.text, lineBreakMode: .byTruncatingTail, in: environment)
        let layout = AgentMessageLayout(
            width: key.width, maxContentWidth: key.maxContentWidth,
            verbWidth: nil, textWidth: ChatTextLayout(unwrapped: lineText).size.width, opens: false, body: nil
        )
        var items: [ChatDrawItem] = [.icon(tile.icon, size: AgentMessageLayout.Metrics.glyph, frame: layout.glyph, tint: tile.ink)]
        items.append(.text(ChatTextLayout(lineText, width: layout.text.width, maxLines: 1), layout.text))
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: [], accessibilityLabel: line)
    }

    /// A resolved GenUI Forms request (`FormRecord`): its outcome's glyph,
    /// what it asked, and who answered it, when and where ("Approved by
    /// Steve · 3:41 PM · iPhone"), or how it ran out.
    static func formRecord(_ item: ChatItem, record: FormRecord, key: Key) -> ChatRowPlan {
        let environment = key.environment
        let (glyph, tint): (String, ColorToken) = switch record.outcome {
        case .approved: ("checkmark-circle", Palette.success)
        case .denied: ("close-circle", Palette.textDestructive)
        case .answered: ("checkmark-circle", Palette.textSecondary)
        case .expired: ("hourglass-outline", Palette.textSecondary)
        case .canceled: ("close-circle", Palette.textSecondary)
        }
        let titleText = ChatTextStyles.activityText.string(record.title, color: Palette.text, lineBreakMode: .byTruncatingTail, in: environment)
        let lineText = ChatTextStyles.activityVerb.string(record.line, color: Palette.textSecondary, lineBreakMode: .byTruncatingTail, in: environment)
        let titleWidth = ChatTextLayout(unwrapped: titleText).size.width
        let lineWidth = ChatTextLayout(unwrapped: lineText).size.width
        var layout = AgentMessageLayout(width: key.width, maxContentWidth: key.maxContentWidth, verbWidth: titleWidth, textWidth: lineWidth, opens: false, body: nil)
        // Who, when and where is the record: the title gives way to it.
        if layout.text.width < lineWidth {
            layout = AgentMessageLayout(width: key.width, maxContentWidth: key.maxContentWidth, verbWidth: max(48, (layout.verb?.width ?? 0) - (lineWidth - layout.text.width)),
                                        textWidth: lineWidth, opens: false, body: nil)
        }
        var items: [ChatDrawItem] = [.icon(.ionicons(glyph), size: AgentMessageLayout.Metrics.glyph, frame: layout.glyph, tint: tint)]
        if let frame = layout.verb { items.append(.text(ChatTextLayout(titleText, width: frame.width, maxLines: 1), frame)) }
        items.append(.text(ChatTextLayout(lineText, width: layout.text.width, maxLines: 1), layout.text))
        return ChatRowPlan(id: item.id, size: layout.size, items: items, hits: [], accessibilityLabel: "\(record.title). \(record.line)")
    }

    /// How each turn ended moved into the bubble of the answer it ended on,
    /// which only its fold control may stand under; one that ended on
    /// anything else keeps its row, a sticker too, which has no bubble to say it in.
    static func endsInBubbles(_ items: [ChatItem]) -> [ChatItem] {
        var result: [ChatItem] = []
        result.reserveCapacity(items.count)
        for item in items {
            if case .turnEnd(let ended) = item.role, let turn = item.turn,
               let at = result.lastIndex(where: { if case .trace = $0.role { false } else { true } }),
               result[at].turn == turn, result[at].isAnswer, !result[at].isSticker {
                result[at].ended = ended
            } else {
                result.append(item)
            }
        }
        return result
    }

    /// An agent's conversation's runs, as a DM's (`MessagingRules.startsGroup`):
    /// a person's message goes on from the one just before it when that is
    /// the same person's, written within `groupWindow`, on the same day;
    /// anything between (the agent's reply, a tool) starts a new run.
    /// With `agents` (Always use bubbles, or replies signed by an
    /// automation), the agent's messages one after another make a run of
    /// their own too, and so do its calls and other work in their quieter
    /// bubbles.
    static func runs(_ items: [ChatItem], me: String?, agents: Bool = false, calendar: Calendar = .current) -> [ChatItem] {
        var items = items
        if agents {
            for index in items.indices {
                guard let kind = items[index].agentBubble else { continue }
                let continues = index > 0 && items[index - 1].agentBubble == kind
                let ends = index + 1 == items.count || items[index + 1].agentBubble != kind
                if items[index].continues != continues { items[index].continues = continues }
                if items[index].endsRun != ends { items[index].endsRun = ends }
                let closes = index + 1 == items.count || items[index + 1].agentBubble == nil
                if items[index].closesAgent != closes { items[index].closesAgent = closes }
                let opens = index == 0 || items[index - 1].agentBubble == nil
                if items[index].opensAgent != opens { items[index].opensAgent = opens }
                // When it was written, on the last bubble of its words.
                if items[index].time == nil, items[index].isAnswer, index + 1 == items.count || !items[index + 1].isAnswer { items[index].time = items[index].madeAt }
            }
        }
        for index in items.indices {
            guard items[index].role == .user else { continue }
            let previous = index > 0 ? items[index - 1] : nil
            var continues = false
            if let previous, previous.role == .user, (previous.author ?? me) == (items[index].author ?? me) {
                if let before = previous.time, let now = items[index].time {
                    continues = now - before <= MessagingRules.groupWindow && MessagingRules.sameDay(before, now, calendar: calendar)
                } else {
                    continues = true
                }
            }
            if items[index].continues != continues { items[index].continues = continues }
        }
        for index in items.indices where items[index].role == .user {
            let ends = index + 1 == items.count || items[index + 1].role != .user || !items[index + 1].continues
            if items[index].endsRun != ends { items[index].endsRun = ends }
        }
        return items
    }

    /// What the flow knows of a presented item before its bytes arrive.
    /// A message's attachment the server didn't size (one sent before it
    /// measured them) is a fixed box at the cap, 4:3 for a photo and 16:9
    /// for a recording, as the server's docs and Android have it, whatever
    /// its picture turns out to be, so nothing moves when it loads.
    static func layoutItem(_ media: Media) -> MediaLayout.Item {
        let item = media.item
        let hashed = media.attachment == nil ? Media.hashedRatio(item.thumbhash).map { CGFloat($0) } : media.isVideo ? 16 / 9 : nil
        return MediaLayout.Item(isVideo: media.isVideo, image: MediaFlow.Image(
            width: item.width.map { CGFloat($0) }, height: item.height.map { CGFloat($0) },
            scale: item.scale.map { CGFloat($0) }, hashedRatio: hashed
        ))
    }

    /// A sent photo's upright pixel size, read from its header alone.
    /// A sent file's shape as the composer measured it; a square until known.
    static func fileSize(_ file: ChatItem.SentFile) -> MediaFlow.Image {
        guard let width = file.width, let height = file.height, width > 0, height > 0 else { return MediaFlow.Image() }
        return MediaFlow.Image(width: CGFloat(width), height: CGFloat(height))
    }

    static func pictureSize(_ data: Data) -> MediaFlow.Image {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? CGFloat,
              let height = properties[kCGImagePropertyPixelHeight] as? CGFloat
        else { return MediaFlow.Image() }
        // EXIF orientations 5 to 8 turn the picture on its side.
        let turned = (properties[kCGImagePropertyOrientation] as? Int).map { (5...8).contains($0) } ?? false
        return turned ? MediaFlow.Image(width: height, height: width) : MediaFlow.Image(width: width, height: height)
    }
}

private extension ChatItem {
    /// A row that reads the composer's model or the computer's catalog: a
    /// failure card, a configuration change. Other rows plan without them.
    var readsComposerModels: Bool {
        switch role {
        case .failure, .configuration: true
        default: false
        }
    }
}
#endif
