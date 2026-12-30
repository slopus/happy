#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit
import UltraView

/// Where a document's pictures come from: the files stored beside it.
protocol GenUIFiles: Sendable {
    /// The picture at `path`, relative to the document, decoded for display
    /// at no more than `pixels` on its longer side; nil when it can't be read.
    func image(_ path: String, pixels: Int) async -> UIImage?
    /// The whole file at `path`, and what tells it from any other: for a
    /// picture that plays. Nil where it can't be read: it is drawn still.
    func film(_ path: String) async -> (data: Data, name: String)?
}

extension GenUIFiles {
    func film(_ path: String) async -> (data: Data, name: String)? { nil }

    /// Whether `path` can name one of the document's own files: never a URL,
    /// never out of its folder.
    static func isOwn(_ path: String) -> Bool {
        !path.isEmpty && URL(string: path)?.scheme == nil && !path.hasPrefix("/") && !path.split(separator: "/").contains("..")
    }
}

/// A document's files in a folder on this phone, such as the bundled fixtures.
struct GenUIFolderFiles: GenUIFiles {
    let folder: URL

    func image(_ path: String, pixels: Int) async -> UIImage? {
        guard Self.isOwn(path) else { return nil }
        let url = folder.appendingPathComponent(path)
        return await Task.detached(priority: .userInitiated) {
            (try? Data(contentsOf: url)).flatMap { Images.decode($0, maxPixels: pixels) }
        }.value
    }
}

/// What was done to one version of a Gen UI: each single-choice group's
/// answer, and each element's result (`GenUIActionBoard`), joined from the
/// messages loaded for its origin agent's conversation and this phone's
/// own submission. One
/// per version per computer client (`of`), shared by every view that shows
/// it, the chat's card and the artifact page alike, so what is done in one
/// shows in the others. On a server that keeps no results, the secret each
/// form saved (`saved`) is the mark, kept on this phone only.
@MainActor
final class GenUIAnswers {
    /// Each group's chosen element.
    private(set) var chosen: [String: String] = [:]
    /// The secret each secret element's form saved, by the element's key:
    /// the name its form opens on when tapped again. Only where the server
    /// keeps no results.
    private(set) var saved: [String: String] = [:]
    private(set) var results = GenUIActionBoard()
    /// Elements drawn done before the server answered, and still unanswered
    /// (their tries ran out): a new try goes under the same IDs.
    var unsettled: Set<String> = []
    private let shown = NSHashTable<GenUIInteraction>.weakObjects()

    nonisolated init() {}

    /// The first answer `group` takes; every view showing it marks it.
    func choose(_ group: String, key: String) {
        guard chosen[group] == nil else { return }
        chosen[group] = key
        for interaction in shown.allObjects { interaction.show(group, chosen: key) }
    }

    /// `key`'s form saved the secret `id`; every view showing it marks it.
    func save(_ key: String, secret id: String) {
        saved[key] = id
        for interaction in shown.allObjects { interaction.showSaved(key) }
    }

    /// What the loaded messages say of this version now; every element
    /// that changed is marked again wherever the version shows.
    func join(_ told: [GenUIActionResult]) {
        let before = results
        results.join(told)
        guard results != before else { return }
        for key in results.elements.union(before.elements) where results.result(key) != before.result(key) {
            for interaction in shown.allObjects { interaction.showSaved(key) }
        }
    }

    /// The versions each conversation last told of, per client, by agent.
    private static let told = NSMapTable<AnyObject, Told>.weakToStrongObjects()
    private final class Told {
        /// What each agent's loaded messages say, by version.
        var by: [String: [String: [GenUIActionResult]]] = [:]
    }

    /// `agentId`'s loaded messages say `results` now: each version they
    /// tell of, or told of before, is joined again (empty when its
    /// conversation is no longer loaded).
    static func join(_ client: AnyObject, agentId: String, _ results: [GenUIActionResult]) {
        let held = told.object(forKey: client) ?? {
            let held = Told()
            told.setObject(held, forKey: client)
            return held
        }()
        let now = Dictionary(grouping: results.filter { $0.card.isTold(by: agentId) }) { $0.card.answersKey }
        let before = held.by[agentId] ?? [:]
        held.by[agentId] = now.isEmpty ? nil : now
        for key in Set(before.keys).union(now.keys) {
            guard (now[key] ?? before[key])?.first != nil else { continue }
            of(client, key: key).join(toldResults(held, key))
        }
    }

    /// Every loaded conversation's results for one version.
    private static func toldResults(_ held: Told, _ key: String) -> [GenUIActionResult] {
        held.by.values.flatMap { $0[key] ?? [] }
    }

    /// This phone's own result for `key`: optimistic, a refusal, or nil to
    /// take it back.
    func setLocal(_ key: String, _ result: GenUIActionResult?) {
        results.setLocal(key, result)
        for interaction in shown.allObjects { interaction.showSaved(key) }
    }

    /// `key`'s state now: its newest result, else a secret saved here.
    func state(_ key: String) -> GenUIElementState {
        if let result = results.result(key) {
            switch result.outcome {
            case .success: return .done
            case .failure: return .failed
            case .unknown: return .none
            }
        }
        return saved[key] == nil ? .none : .done
    }

    /// The secret `key`'s form reopens on.
    func secretId(_ key: String) -> String? {
        results.result(key)?.secretId ?? saved[key]
    }

    fileprivate func watch(_ interaction: GenUIInteraction) { shown.add(interaction) }
    fileprivate func unwatch(_ interaction: GenUIInteraction) { shown.remove(interaction) }

    /// Each client's versions, the latest `limit`, for as long as it lives.
    private static let clients = NSMapTable<AnyObject, Versions>.weakToStrongObjects()
    static let limit = 64

    private final class Versions {
        var answers: [String: GenUIAnswers] = [:]
        var order: [String] = []
    }

    /// `source`'s `version` on `client`: the same answers wherever it
    /// shows. A version never changes, so they are kept while it is among
    /// the client's latest `limit`.
    static func of(_ client: AnyObject, _ source: ArtifactSource, version: Int) -> GenUIAnswers {
        of(client, key: GenUICard.version(source, version: version).answersKey)
    }

    /// Drops the answers of every version of `source`, which the person may no longer read.
    static func forget(_ client: AnyObject, _ source: ArtifactSource) {
        guard let versions = clients.object(forKey: client) else { return }
        versions.order.removeAll { $0.hasPrefix(source.key + "/") }
        versions.answers = versions.answers.filter { !$0.key.hasPrefix(source.key + "/") }
    }

    static func message(_ client: AnyObject, identity: String) -> GenUIAnswers {
        of(client, key: identity)
    }

    private static func of(_ client: AnyObject, key: String) -> GenUIAnswers {
        let versions = clients.object(forKey: client) ?? {
            let versions = Versions()
            clients.setObject(versions, forKey: client)
            return versions
        }()
        versions.order.removeAll { $0 == key }
        versions.order.append(key)
        if let answers = versions.answers[key] { return answers }
        let answers = GenUIAnswers()
        // A version shown after its conversation was loaded starts from what it said.
        if let held = told.object(forKey: client) { answers.results.join(toldResults(held, key)) }
        versions.answers[key] = answers
        if versions.order.count > limit { versions.answers[versions.order.removeFirst()] = nil }
        return answers
    }
}

/// What one shown document's taps do: report an action or an image viewer
/// to the host, and mark its version's answers (`GenUIAnswers`): a group's
/// choice, a saved secret. Until it is given its version's shared answers
/// (`use`) it keeps its own.
@MainActor
final class GenUIInteraction {
    var onAction: ((_ key: String, _ action: GenUIAction) -> Void)?
    var onViewer: ((_ key: String, _ group: String, _ index: Int) -> Void)?
    /// A form's option was tapped: its field's name and the option's
    /// value, nil for "Other" (`GenUIForm.pick`).
    var onPick: ((_ name: String, _ value: String?) -> Void)?
    /// A capped chart's control was tapped: expand it, or fold it back.
    var onExpand: ((_ key: String) -> Void)?
    /// Draws the document's glyphs again, a saved one's check among them.
    var redraw: (() -> Void)?
    private(set) var answers = GenUIAnswers()
    private var choices: [String: GenUIChoiceNodes] = [:]
    private var secrets: [String: GenUIChoiceNodes] = [:]

    /// Each group's chosen element.
    var chosen: [String: String] { answers.chosen }
    /// The secret each secret element's form saved, by the element's key.
    var saved: [String: String] { answers.saved }

    nonisolated init() {}

    /// Another document: no answers yet, its own until it is given its version's.
    func reset() {
        answers.unwatch(self)
        answers = GenUIAnswers()
        choices = [:]
        secrets = [:]
    }

    /// Its version's shared answers: what was done before it was given
    /// them is kept in them, and what they hold shows.
    func use(_ shared: GenUIAnswers) {
        guard shared !== answers else { return }
        let own = answers
        own.unwatch(self)
        answers = shared
        shared.watch(self)
        for (group, key) in own.chosen { shared.choose(group, key: key) }
        for (key, id) in own.saved where shared.saved[key] == nil { shared.save(key, secret: id) }
        showAll()
    }

    /// The shown nodes' choices and secret elements; a group already
    /// answered shows its answer, a form that saved its mark.
    func adopt(_ choices: [String: GenUIChoiceNodes], secrets: [String: GenUIChoiceNodes] = [:]) {
        self.choices = choices
        self.secrets = secrets
        answers.watch(self)
        showAll()
    }

    private func showAll() {
        for (group, key) in chosen { show(group, chosen: key) }
        for key in Set(saved.keys).union(answers.results.elements) { showSaved(key) }
    }

    /// `key`'s form saved the secret `id`: the element is marked, and still
    /// opens the form, on that secret; so is it wherever its version shows.
    func save(_ key: String, secret id: String) {
        answers.save(key, secret: id)
    }

    /// A done element keeps its label and colours, its leading glyph a
    /// check (a failed one's an `x` in the danger tone); a pressable row
    /// that is done takes the accent's soft ground, as does an applied
    /// handbook button, which takes no more presses. VoiceOver hears "Set
    /// up" (a plugin), "Applied" (handbook pages), "Saved" (a secret) or
    /// "Failed". Its state can go back to none: an optimistic mark the
    /// server didn't take.
    fileprivate func showSaved(_ key: String) {
        guard let mark = secrets[key] else { return }
        let state = answers.state(key)
        switch mark.look {
        case .press(let ground):
            let fill = state == .done ? Color(GenUITone.accent.fill) : nil
            ground.updateStyle { $0.backgroundColor = fill }
            mark.node.onPressOut = { ground.updateStyle { $0.backgroundColor = fill } }
        case .button(let glyph):
            if let glyph, glyph.state != state {
                glyph.state = state
                redraw?()
            }
            // Applied pages are done for good: the button keeps the chosen look and takes no more presses.
            if mark.applies, state == .done {
                mark.node.onPress = nil
                mark.node.pressedOpacity = nil
                mark.node.updateStyle { style in
                    style.backgroundColor = Color(GenUITone.accent.fill)
                    style.borderColor = Color(GenUITone.accent.ink)
                }
                choose(mark)
            }
        }
        mark.node.accessibility.hint = switch state {
        case .done: mark.plugin ? Strings.GenUI.setUp : mark.applies ? Strings.GenUI.applied : Strings.GenUI.saved
        case .failed: Strings.GenUI.failed
        case .none: nil
        }
    }

    /// A main button's own fill gives way to the accent's.
    private func choose(_ button: GenUIChoiceNodes) {
        guard let primary = button.primary, !primary.chosen else { return }
        primary.chosen = true
        redraw?()
    }

    /// An element was activated: report it, and if it's in a group, mark it
    /// and close the rest. A closed group reports nothing more.
    func activate(_ key: String, _ action: GenUIAction, group: String?) {
        // A form's answer is the server's to mark, never a choice made here.
        if case .submit = action { return onAction?(key, action) ?? () }
        // A script's button may be tapped again and again.
        if WidgetScript.tap(action) != nil { return onAction?(key, action) ?? () }
        if let group {
            guard chosen[group] == nil else { return }
            answers.choose(group, key: key)
        }
        onAction?(key, action)
    }

    fileprivate func show(_ group: String, chosen key: String) {
        for (member, choice) in choices where choice.group == group {
            let node = choice.node
            node.onPress = nil
            node.onPressIn = nil
            node.onPressOut = nil
            node.pressedOpacity = nil
            let isChosen = member == key
            switch choice.look {
            case .press(let ground):
                ground.updateStyle { $0.backgroundColor = isChosen ? Color(GenUITone.accent.fill) : nil }
                for child in node.children.dropFirst() { child.updateStyle { $0.opacity = isChosen ? 1 : 0.4 } }
            case .button:
                if isChosen { choose(choice) }
                node.updateStyle { style in
                    if isChosen {
                        style.backgroundColor = Color(GenUITone.accent.fill)
                        style.borderColor = Color(GenUITone.accent.ink)
                    } else {
                        style.opacity = 0.4
                    }
                }
            }
            node.accessibility.role = isChosen ? .button : .none
            node.accessibility.hint = isChosen ? Strings.GenUI.selected : nil
        }
    }
}

/// A Gen UI document drawn by Ultraview at a planned width. The plan and
/// the nodes are made off the main thread (`load`, or `apply` with nodes a
/// caller built ahead); the main thread only hands them to the host and
/// applies Ultraview's commits. Its height is the plan's, known before
/// anything is drawn.
@MainActor
final class GenUIBlockView: UIView {
    let interaction = GenUIInteraction()
    /// The height of each document shown, once its plan is in.
    var onHeight: ((CGFloat) -> Void)?
    private(set) var built: GenUIBuilt?
    private var builtIdentity: String?
    #if DEBUG
    /// For tests that time it: the documents put on screen, and when the last of one was drawn.
    private(set) var applied = 0
    private(set) var committedAt: CFTimeInterval = 0
    #endif
    private var host: NodeHostView?
    private var snapping: [GenUICarouselSnap] = []
    private var loading: Task<Void, Never>?
    private var pictures: [Task<Void, Never>] = []
    /// Where the built document's pictures are read from.
    private var pictureFiles: (any GenUIFiles)?
    /// The planner and width shown, or on their way, whose document it is,
    /// what its elements may run, and which of its charts are expanded.
    private var shown: (planner: GenUIPlanner, width: CGFloat, identity: String?, runs: GenUIRuns, expanded: Set<String>)?
    /// Hears which charts the person has expanded, where the screen sized
    /// this block and keeps them (`show(expanded:)`). Without one the block
    /// keeps them itself, for its document's `identity`, and says its new
    /// height (`onHeight`).
    var onExpand: ((_ expanded: Set<String>) -> Void)?
    private var expanded: Set<String> = []
    /// Whose document it shows, as `show` was told.
    var identity: String? { shown?.identity }
    /// What its elements may run, as `show` was told.
    var runs: GenUIRuns? { shown?.runs }
    /// The tool call a conversation shows in it (`apply(_: GenUIMessageEmbed)`).
    var conversationMessage: String?
    /// The form its document's fields show and send through; nil draws
    /// them read-only, as first given.
    var form: GenUIForm? {
        didSet { if form !== oldValue { bindForm() } }
    }
    private var formBinding: GenUIFormBinding?
    /// The widget with a script it shows, for as long as it does (`WidgetScripts`).
    private(set) var widgetSeat: WidgetSeat?
    /// The last document's nodes, under the next one's until those are drawn:
    /// a script's card changes in place, never by way of an empty one.
    private var leaving: NodeHostView?
    /// The document's pictures as decoded, for its next card to start with.
    private var decoded: [String: UIImage] = [:]
    /// The document's pictures that play, by their element, kept from one card to the next.
    private(set) var motions: [String: GenUIMotionView] = [:]
    private var watchesTouch = false
    /// Where the widget's web pages show, by their element: the pages are the server's (`WidgetRunningPages`).
    private(set) var pages: [String: WidgetPageView] = [:]
    /// The pages of a card whose nodes aren't drawn yet, where its plan has
    /// them: a page that runs already is never waited for.
    private var ahead: UIView?
    /// A card that came while a finger was on the one shown, which would
    /// lose the tap: shown once the finger lifts.
    private var waiting: (built: GenUIBuilt, files: (any GenUIFiles)?)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (view: GenUIBlockView, _) in view.redraw() }
        interaction.redraw = { [weak self] in self?.redraw() }
        interaction.onExpand = { [weak self] key in self?.expand(key) }
        interaction.onViewer = { [weak self] _, group, index in self?.openViewer(group, at: index) }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        // A conversation's tool call, put in the conversation after it was given its document.
        if window != nil {
            sharesAnswers()
            loadPictures()
        }
        widgetSeat?.moved()
    }

    override var isHidden: Bool {
        didSet { if isHidden != oldValue { widgetSeat?.moved() } }
    }

    /// Shows `widget`, whose script runs while it can be seen here; nil, or
    /// one without a script, and it no longer counts for any.
    func seat(_ widget: Widget?) {
        guard let widget, widget.script != nil else {
            widgetSeat?.leave()
            widgetSeat = nil
            return
        }
        let seat = widgetSeat ?? {
            let seat = WidgetSeat(block: self)
            widgetSeat = seat
            let hold = GenUITouchHold { [weak self] in self?.showWaiting() }
            hold.delegate = hold
            addGestureRecognizer(hold)
            return seat
        }()
        seat.widget = widget
        seat.moved()
    }

    /// Whether its last document is all on screen, nothing of it on its way.
    var showsWhole: Bool { host?.isContentComplete == true && leaving == nil }

    private func showWaiting() {
        guard let next = waiting else { return }
        waiting = nil
        apply(next.built, files: next.files)
    }

    deinit {
        loading?.cancel()
        pictures.forEach { $0.cancel() }
    }

    private var dark: Bool { traitCollection.userInterfaceStyle == .dark }

    /// Plans `document` at `width` and builds its nodes off the main thread,
    /// then shows them. A later call replaces an earlier one still on its way.
    func load(_ document: GenUIRenderDocument, width: CGFloat, traits: GenUITraits, files: (any GenUIFiles)?, runs: GenUIRuns) {
        show(GenUIPlanner(document: document, traits: traits), width: width, identity: shown?.identity, files: files, runs: runs)
    }

    /// Builds the nodes of `planner`'s plan at `width` off the main thread
    /// (a plan already made, as a conversation's row was sized by, is
    /// reused), then shows them; nothing when that is already shown. Another
    /// `identity`, another document, starts with no answers. Other `runs`
    /// draw the same plan with other elements enabled. `expanded` are the
    /// charts its screen keeps open; nil leaves them to the block.
    func show(_ planner: GenUIPlanner, width: CGFloat, identity: String?, files: (any GenUIFiles)?, runs: GenUIRuns, expanded kept: Set<String>? = nil) {
        if shown?.identity != identity { expanded = [] }
        let expanded = kept ?? expanded
        if let shown, shown.planner === planner, shown.width == width, shown.identity == identity, shown.runs == runs, shown.expanded == expanded { return }
        if shown?.identity != identity {
            interaction.reset()
            decoded = [:]
            // A widget's own stay through its versions: one that names another file goes by its digest.
            if !(files is WidgetFiles) {
                (Array(motions.values) + Array(pages.values)).forEach { $0.removeFromSuperview() }
                motions = [:]
                pages = [:]
            }
        }
        waiting = nil
        shown = (planner, width, identity, runs, expanded)
        if host == nil, let files = files as? WidgetFiles { showAhead(planner.plan(width: width, expanded: expanded), files: files) }
        loading?.cancel()
        let interaction = interaction
        let dark = dark
        let words = GenUIWords.current
        loading = Task { [weak self] in
            let built = await Task.detached(priority: .userInitiated) {
                GenUINodeBuilder.build(planner.plan(width: width, expanded: expanded), interaction: interaction, dark: dark, runs: runs, words: words)
            }.value
            guard !Task.isCancelled, let self else { return }
            if widgetSeat != nil, gestureRecognizers?.contains(where: { ($0 as? GenUITouchHold)?.touching == true }) == true {
                waiting = (built, files)
            } else {
                apply(built, files: files)
            }
        }
    }

    /// Expands the chart `key` past its `maxHeight`, or folds it back.
    private func expand(_ key: String) {
        guard let shown else { return }
        let next = shown.expanded.symmetricDifference([key])
        if let onExpand { return onExpand(next) }
        expanded = next
        show(shown.planner, width: shown.width, identity: shown.identity, files: pictureFiles, runs: shown.runs)
    }

    /// Shows nodes built off the main thread.
    func apply(_ built: GenUIBuilt, files: (any GenUIFiles)?) {
        pictures.forEach { $0.cancel() }
        for (node, file, side) in built.images {
            if let image = decoded[pictureKey(file, side)] { node.drawing = GenUIPictureDrawing(image: image) }
        }
        // A script's next card, in the place of its last.
        let steady = widgetSeat != nil && builtIdentity == shown?.identity && window != nil
        builtIdentity = shown?.identity
        #if DEBUG
        applied += 1
        #endif
        let carried = steady && leaving == nil ? self.built.flatMap(built.carried(onto:)) : nil
        let built = carried ?? built
        self.built = built
        if carried == nil {
            if !steady, let files = files as? WidgetFiles { showAhead(built.plan, files: files) }
            mount(built.root, over: steady)
            if let ahead { bringSubviewToFront(ahead) }
        }
        snapping = []
        interaction.adopt(built.choices, secrets: built.secrets)
        bindForm()
        // Built for the appearance of its time; catch up with this one.
        if built.dark != dark { redraw() }
        pictureFiles = files
        pictures = []
        placePages()
        // A conversation's card reads its pictures through the conversation, once it is in it.
        if window != nil { loadPictures() }
        setNeedsLayout()
        onHeight?(built.plan.size.height)
    }

    /// Shows `root`; `over` what is there, which goes once `root` is all drawn.
    private func mount(_ root: UltraNode, over: Bool) {
        leaving?.removeFromSuperview()
        leaving = nil
        if over, let before = host {
            leaving = before
            before.onCommit = nil
            before.isUserInteractionEnabled = false
            before.accessibilityElementsHidden = true
        } else {
            host?.removeFromSuperview()
        }
        let host = NodeHostView(rootNode: root)
        // A carousel runs out past the block into the margins it was given.
        host.clipsToBounds = false
        host.onCommit = { [weak self, weak host] in
            #if DEBUG
            self?.committedAt = CACurrentMediaTime()
            #endif
            self?.attachSnapping()
            self?.placeMotions()
            self?.placePages()
            guard let self, let leaving, host?.isContentComplete == true else { return }
            leaving.removeFromSuperview()
            self.leaving = nil
        }
        addSubview(host)
        self.host = host
    }

    /// The built document's fields, drawn from its form, with their native
    /// controls laid over them.
    private func bindForm() {
        formBinding?.controls.removeFromSuperview()
        formBinding = nil
        guard let built, !built.form.isEmpty || built.plan.root.flattened().contains(where: { if case .input = $0.placed.mark { true } else { false } }),
              let planner = shown?.planner else { return }
        let form = form ?? {
            // Not a tool call's: its fields as first given, read-only.
            let local = GenUIForm(identity: "local")
            local.update(document: planner.document, state: nil, served: false, call: nil)
            return local
        }()
        let binding = GenUIFormBinding(form: form, nodes: built.form, plan: built.plan) { [weak self] in self?.dark ?? false }
        formBinding = binding
        interaction.onPick = { [weak form, weak binding] name, value in
            guard let form, form.pick(name, value) else { return }
            binding?.controls.focusOther(name)
        }
        addSubview(binding.controls)
        setNeedsLayout()
    }

    /// Use the plan on screen and its own files together, even while a
    /// replacement document is being built for this block.
    private func openViewer(_ group: String, at index: Int) {
        guard window != nil, let items = built?.plan.viewers[group], let files = pictureFiles as? any GenUIViewerFiles else { return }
        var responder = next
        while let current = responder {
            if let screen = current as? UIViewController {
                guard screen.presentedViewController == nil,
                      let viewer = files.viewer(items, at: index, animated: Set(built?.films.map(\.file) ?? [])) else { return }
                screen.present(viewer, animated: true)
                return
            }
            responder = current.next
        }
    }

    /// Reads the built document's pictures, once per build.
    private func loadPictures() {
        guard let built, pictures.isEmpty, !(built.images.isEmpty && built.films.isEmpty) else { return }
        let files = pictureFiles
        let scale = traitCollection.displayScale
        loadFilms(built, files, scale)
        pictures += built.images.compactMap { node, file, side in
            let key = pictureKey(file, side)
            guard decoded[key] == nil else { return nil }
            let pixels = Int((side * scale).rounded(.up))
            let keeps = widgetSeat != nil
            return Task.detached(priority: .utility) { [weak self] in
                guard let image = await files?.image(file, pixels: pixels), !Task.isCancelled else { return }
                node.drawing = GenUIPictureDrawing(image: image)
                if keeps { await self?.keep(image, key) }
            }
        }
    }

    // MARK: Pictures that play

    private func loadFilms(_ built: GenUIBuilt, _ files: (any GenUIFiles)?, _ scale: CGFloat) {
        let named = files as? WidgetFiles
        for (key, view) in motions where !built.films.contains(where: { $0.key == key && (named == nil || named?.digest($0.file) == view.film.name) }) {
            view.removeFromSuperview()
            motions[key] = nil
        }
        for film in built.films {
            let pixels = Int((film.side * scale).rounded(.up))
            pictures.append(Task { [weak self] in
                let file = await files?.film(film.file)
                let read = await Task.detached(priority: .utility) { file.flatMap { GenUIFilm($0.data, name: $0.name, pixels: pixels) } }.value
                guard !Task.isCancelled, let self else { return }
                if let read { return self.play(read, at: film) }
                // Not one that plays after all: its first frame.
                guard let image = await files?.image(film.file, pixels: pixels), !Task.isCancelled else { return }
                film.node.drawing = GenUIPictureDrawing(image: image)
            })
        }
        placeMotions()
    }

    private func play(_ film: GenUIFilm, at place: GenUIFilmNode) {
        if let held = motions[place.key], held.film.name == film.name, held.animate == place.animate { return placeMotions() }
        motions[place.key]?.removeFromSuperview()
        motions[place.key] = GenUIMotionView(film, animate: place.animate)
        if !watchesTouch {
            watchesTouch = true
            addGestureRecognizer(GenUITouchDown { [weak self] point in self?.motion(at: point)?.touched() })
            addGestureRecognizer(UIHoverGestureRecognizer(target: self, action: #selector(hovered(_:))))
        }
        placeMotions()
    }

    /// Each over its node's view, once that is mounted, under what the document draws on it.
    private func placeMotions() {
        guard let built, !motions.isEmpty else { return }
        for film in built.films {
            guard let motion = motions[film.key], let view = film.node.view, motion.superview !== view else { continue }
            motion.frame = view.bounds
            motion.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.insertSubview(motion, at: 0)
        }
    }

    /// Each `html`'s page over its node's view, once that is mounted.
    private func placePages() {
        guard let built, !(pages.isEmpty && built.pages.isEmpty) else { return }
        let files = pictureFiles as? WidgetFiles
        var shown: [String: WidgetPageView] = [:]
        for place in built.pages {
            guard var source = files?.page(place.page) else { continue }
            source.element = place.key
            let page = page(source, title: place.title)
            shown[place.key] = page
            guard let view = place.node.view, page.superview !== view else { continue }
            page.layer.cornerRadius = 0
            page.frame = view.bounds
            page.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            view.addSubview(page)
        }
        for (key, page) in pages where shown[key] !== page { page.removeFromSuperview() }
        pages = shown
        if ahead?.subviews.isEmpty == true {
            ahead?.removeFromSuperview()
            ahead = nil
        }
    }

    /// `source`'s view: the one there is, where it shows the same page.
    private func page(_ source: WidgetPageSource, title: NSAttributedString) -> WidgetPageView {
        if let held = pages[source.element], held.source.isSamePage(source) {
            held.update(source)
            return held
        }
        return WidgetPageView(source, title: title, pages: { [weak self] in self?.widgetActing?.widgetPages }, open: { [weak self] action in
            self?.interaction.onAction?(source.element, action)
        })
    }

    /// Puts `plan`'s pages where they stand, over a card still on its way.
    private func showAhead(_ plan: GenUIPlan, files: WidgetFiles) {
        ahead?.removeFromSuperview()
        ahead = nil
        var shown: [String: WidgetPageView] = [:]
        let over = UIView(frame: CGRect(origin: .zero, size: plan.size))
        for (placed, frame) in plan.root.flattened() {
            guard case .html(let html, let title, let radius) = placed.mark, var source = files.page(html) else { continue }
            source.element = placed.key
            let page = page(source, title: title)
            page.autoresizingMask = []
            page.frame = frame
            page.layer.cornerRadius = radius
            over.addSubview(page)
            shown[placed.key] = page
        }
        for (key, page) in pages where shown[key] !== page { page.removeFromSuperview() }
        pages = shown
        guard !shown.isEmpty else { return }
        // The card's own corners, which cut a page that fills it.
        if case .surface(let surface) = plan.root.mark, surface.clips {
            over.layer.cornerRadius = surface.radius
            over.layer.cornerCurve = .continuous
            over.clipsToBounds = true
        }
        addSubview(over)
        ahead = over
    }

    private func motion(at point: CGPoint) -> GenUIMotionView? {
        motions.values.first { $0.superview != nil && $0.convert($0.bounds, to: self).contains(point) }
    }

    @objc private func hovered(_ hover: UIHoverGestureRecognizer) {
        let over = [.began, .changed].contains(hover.state) ? motion(at: hover.location(in: self)) : nil
        for motion in motions.values { motion.isHovered = motion === over }
    }

    private func pictureKey(_ file: String, _ side: CGFloat) -> String { "\(file)#\(side)" }
    private func keep(_ image: UIImage, _ key: String) { decoded[key] = image }

    /// Redraws what follows light and dark; Ultraview draws it off the main thread.
    private func redraw() {
        guard let built else { return }
        let dark = dark
        for (node, make) in built.drawn { node.drawing = make(dark) }
    }

    /// Carousels settle on a card once their scroll views exist.
    private func attachSnapping() {
        guard let built, snapping.count < built.snaps.count else { return }
        for (node, stops) in built.snaps {
            guard let scroll = node.view as? UIScrollView, !snapping.contains(where: { $0.scroll === scroll }) else { continue }
            snapping.append(GenUICarouselSnap(scroll: scroll, stops: stops))
        }
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize {
        CGSize(width: size.width, height: built?.plan.size.height ?? 0)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        widgetSeat?.moved()
        guard let built else { return }
        host?.frame = CGRect(origin: .zero, size: built.plan.size)
        formBinding?.controls.frame = CGRect(origin: .zero, size: built.plan.size)
    }
}

/// Knows while a finger is on the card and says when the last one lifts. It
/// recognizes nothing, so it takes no touch from anything.
@MainActor
final class GenUITouchHold: UIGestureRecognizer, UIGestureRecognizerDelegate {
    private(set) var touching = false
    private let onLift: () -> Void

    init(onLift: @escaping () -> Void) {
        self.onLift = onLift
        super.init(target: nil, action: nil)
        cancelsTouchesInView = false
        delaysTouchesEnded = false
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) { touching = true }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) { lift(event) }
    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) { lift(event) }

    private func lift(_ event: UIEvent) {
        let held = event.touches(for: self)?.contains { $0.phase != .ended && $0.phase != .cancelled } ?? false
        if !held { state = .failed }
    }

    override func reset() {
        super.reset()
        guard touching else { return }
        touching = false
        // After the touch's own view has had its end: that is the tap.
        DispatchQueue.main.async { [onLift] in onLift() }
    }

    func gestureRecognizer(_ gesture: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
}

/// A carousel settling one card at a time: when a swipe ends it goes to
/// the next card in the swipe's direction (`GenUICarouselLayout.stop`).
/// Ultraview's scroll node has no snapping of its own, so this follows its
/// scroll view's pan.
@MainActor
final class GenUICarouselSnap: NSObject {
    weak var scroll: UIScrollView?
    private let stops: [CGFloat]
    private var start: CGFloat = 0

    init(scroll: UIScrollView, stops: [CGFloat]) {
        self.scroll = scroll
        self.stops = stops
        super.init()
        scroll.decelerationRate = .fast
        scroll.panGestureRecognizer.addTarget(self, action: #selector(panned(_:)))
    }

    @objc private func panned(_ pan: UIPanGestureRecognizer) {
        guard let scroll else { return }
        switch pan.state {
        case .began:
            start = scroll.contentOffset.x
        case .ended, .cancelled:
            // Points per millisecond, positive as the content moves left.
            let velocity = -pan.velocity(in: scroll).x / 1000
            let stop = GenUICarouselLayout.stop(in: stops, proposed: scroll.contentOffset.x, velocity: velocity, current: start)
            scroll.setContentOffset(CGPoint(x: stop, y: scroll.contentOffset.y), animated: true)
        default:
            break
        }
    }
}
#endif
