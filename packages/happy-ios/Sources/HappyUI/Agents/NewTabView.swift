#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The New Tab page over new work's composer (`NewTabLayout`), in the kind's
/// picture and note's place: one plain list. Thread, Channel and DM, one
/// picked and checked, then Thread's "Go to" places, or the finder of a
/// channel or of the people to message. Over the composer, the "In:" or
/// "To:" row of what a channel or DM message goes to. A switch moves none
/// of the three, and nothing animates.
///
/// A row is its animation, its name and one line of what it does. Each
/// animation plays once as the page appears and again when its row is
/// tapped; at rest, and only, with Reduce Motion, it is its last frame.
///
/// It spans the screen's width from the header's foot to the composer, and
/// is placed again on every frame the composer moves (`follow`), from where
/// the composer is drawn. The list is the content of one scroll view
/// (`area`). The finder's rows are a table that never scrolls itself: it is
/// placed, and given its offset, from the list's (`placeFinder`), so only
/// the rows that show are made. Where nothing scrolls, only the rows take
/// touches: a drag anywhere else is the transcript's.
///
/// While the composer is written in, Thread's Go to gives way
/// (`showsGoTo`): it fades, on a spring stepped on the same frames. The
/// three Starts stay where they are.
final class NewTabView: UIView, UITextFieldDelegate, UITableViewDataSource, UITableViewDelegate, UIScrollViewDelegate {
    enum Place: CaseIterable {
        case spaces, plugins, automations, widgets, artifacts, activity, handbook, memory, files
    }

    /// The Start picked: the list under it and the target row follow it.
    var start: NewTab.Start = .thread {
        didSet {
            guard start != oldValue else { return }
            // Where it was scrolled to stays, however short the new list.
            followsFinder = followsFinder && showsFinder
            held = followsFinder ? 0 : max(0, area.contentOffset.y)
            if !showsFinder { field.resignFirstResponder() }
            showStart()
            showGoTo()
            // A switch is at once; only writing fades Go to.
            (goToShown, goToVelocity) = (goToTarget, 0)
        }
    }
    /// The Starts this server has: one it hasn't is dimmed and can't be picked.
    var startsAvailable: Set<NewTab.Start> = [.thread] {
        didSet { if startsAvailable != oldValue { showStart() } }
    }
    var placesAvailable: Set<Place> = [] {
        didSet { if placesAvailable != oldValue { showPlaces() } }
    }
    /// The finder's rows, for the Start picked.
    var items: [NewTab.Item] = [] {
        didSet {
            guard items != oldValue else { return }
            measure()
        }
    }
    /// What the row says a message goes to; nil for nothing picked yet.
    var target: NewTab.Target? {
        didSet { if target != oldValue { showTarget() } }
    }
    /// The row's Send can go: words in the composer and something picked.
    var canSend = false {
        didSet { sendButton.isEnabled = canSend }
    }

    var onStart: ((NewTab.Start) -> Void)?
    var onPlace: ((Place) -> Void)?
    var onQuery: ((String) -> Void)?
    var onPick: ((NewTab.Item) -> Void)?
    var onSend: (() -> Void)?
    /// What the layout reads of this view changed: it is to be placed again.
    var onChange: (() -> Void)?

    /// The composer is written in: focused, or holding words or pictures.
    /// Thread's Go to gives way to it; a Channel's or DM's finder stays.
    /// A change glides on `NewTabMotion`'s spring, from wherever it is,
    /// once the host follows the page (`follow`).
    var writing = false {
        didSet {
            // The Starts are at the top while it is.
            if writing { held = 0 }
            showGoTo()
        }
    }
    /// Go to shows, or is coming back.
    private var showsGoTo: Bool { start != .thread || !writing }
    /// How much of Go to shows this frame, 0 to 1: the layout's `goTo`.
    private(set) var goToShown: CGFloat = 1
    private var goToTarget: CGFloat = 1
    private var goToVelocity: CGFloat = 0
    /// Go to is still on its way.
    var goToMoving: Bool { goToShown != goToTarget || goToVelocity != 0 }
    /// The frame the spring was last stepped to.
    private var goToStepped: CFTimeInterval?

    private func showGoTo() {
        goToTarget = showsGoTo ? 1 : 0
        // Not on screen yet (a prefilled ask): as it will stand, at once.
        if window == nil { (goToShown, goToVelocity) = (goToTarget, 0) }
        for row in goTo { row.accessibilityElementsHidden = !showsGoTo }
    }

    /// The finder and its "In:" or "To:" row show: Channel and DM.
    var showsFinder: Bool { start != .thread }
    /// Every row's height, and the finder's rows' in all, at the person's
    /// text size: kept, as they are read on every frame.
    private(set) var rowHeight = NewTabLayout.Metrics.leastRow
    private(set) var finderHeight: CGFloat = 0
    private var sectionHeight = NewTabLayout.Metrics.leastSection
    private var textScale: TextScale { TextEnvironment(traitCollection).scale }
    /// Where the list was scrolled to when a switch gave it a shorter one:
    /// the content stays long enough for it, until it is scrolled back.
    private(set) var held: CGFloat = 0

    /// The list's scroll view.
    private let area = NewTabArea()
    /// The finder took the keyboard: the list is scrolled as far as it needs
    /// to show (`NewTabLayout.reveal`), until a finger scrolls it.
    private var followsFinder = false
    private let starts = NewTab.Start.allCases.map { NewTabRow(name: NewTabView.name($0), detail: NewTabView.detail($0), scene: NewTabView.scene($0), accessory: .check) }
    private let places = UIView()
    private let goTo = Place.allCases.map { NewTabRow(name: NewTabView.name($0), detail: NewTabView.detail($0), scene: NewTabView.scene($0), accessory: .chevron) }
    private let finder = UIView()
    let field = UISearchTextField()
    private let list = UITableView(frame: .zero, style: .plain)
    /// The layout last placed.
    private var layout: NewTabLayout?
    private var placing = false
    private let row = UIView()
    private let rowLabel = UILabel()
    private let rowValue = UILabel()
    private let sendButton = UIButton(type: .system)

    override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "new-tab"
        for (option, start) in zip(starts, NewTab.Start.allCases) {
            option.accessibilityIdentifier = "new-tab-\(start.rawValue)"
            option.addAction(UIAction { [weak self, option] _ in
                option.play()
                self?.picked(start)
            }, for: .touchUpInside)
            area.addSubview(option)
        }
        for (option, place) in zip(goTo, Place.allCases) {
            option.accessibilityIdentifier = "new-tab-go-\(place)"
            option.addAction(UIAction { [weak self, option] _ in
                option.play()
                self?.onPlace?(place)
            }, for: .touchUpInside)
            places.addSubview(option)
        }
        goTo.last?.showsSeparator = false
        field.font = Fonts.ui(.regular, size: 15)
        field.returnKeyType = .done
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.delegate = self
        field.accessibilityIdentifier = "new-tab-find"
        // Typing into the finder keeps it on screen with the keyboard up,
        // from its first row.
        field.addAction(UIAction { [weak self] _ in self?.showFinder() }, for: [.editingDidBegin, .editingChanged])
        field.addAction(UIAction { [weak self] _ in self?.onQuery?(self?.field.text ?? "") }, for: .editingChanged)
        list.dataSource = self
        list.delegate = self
        list.backgroundColor = .clear
        list.separatorStyle = .none
        list.contentInsetAdjustmentBehavior = .never
        // Its offset is the area's to give (`placeFinder`).
        list.isScrollEnabled = false
        list.scrollsToTop = false
        list.accessibilityIdentifier = "new-tab-list"
        list.register(NewTabItemCell.self, forCellReuseIdentifier: "item")
        finder.addSubview(field)
        finder.addSubview(list)
        area.delegate = self
        area.showsHorizontalScrollIndicator = false
        area.contentInsetAdjustmentBehavior = .never
        area.scrollsToTop = false
        area.accessibilityIdentifier = "new-tab-area"
        area.addSubview(places)
        area.addSubview(finder)
        rowLabel.font = Fonts.ui(.regular, size: 15)
        rowLabel.textColor = UIColor(Palette.textSecondary)
        rowValue.font = Fonts.ui(.semiBold, size: 15)
        rowValue.lineBreakMode = .byTruncatingTail
        rowValue.accessibilityIdentifier = "new-tab-target"
        var send = UIButton.Configuration.plain()
        send.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 8, bottom: 0, trailing: 0)
        sendButton.configuration = send
        sendButton.tintColor = UIColor(Palette.textLink)
        sendButton.accessibilityIdentifier = "new-tab-send"
        sendButton.isEnabled = false
        sendButton.addAction(UIAction { [weak self] _ in self?.onSend?() }, for: .touchUpInside)
        for view in [rowLabel, rowValue, sendButton] { row.addSubview(view) }
        addSubview(area)
        addSubview(row)
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in
            self.measure()
        }
        measure()
        showStart()
        showPlaces()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Every row's animated emoji, read ahead at launch (`AnimatedSceneView.preloadNewWork`).
    nonisolated static var scenes: [StateScene] {
        NewTab.Start.allCases.map(scene) + Place.allCases.map(scene)
    }

    private static func name(_ start: NewTab.Start) -> String {
        switch start {
        case .thread: Strings.NewTab.thread
        case .channel: Strings.NewTab.channel
        case .dm: Strings.NewTab.dm
        }
    }

    /// The app's own animated emoji, as Android and desktop show them.
    private nonisolated static func scene(_ start: NewTab.Start) -> StateScene {
        switch start {
        case .thread: .robot
        case .channel: .mirrorBall
        case .dm: .openHands
        }
    }

    private nonisolated static func scene(_ place: Place) -> StateScene {
        switch place {
        case .spaces: .magicWand
        case .plugins: .sparkles
        case .automations: .owl
        case .widgets: .tickets
        case .artifacts: .cloudVariation
        case .activity: .llama
        case .handbook: .wand
        case .memory: .alienMonster
        case .files: .closedLock
        }
    }

    private static func detail(_ start: NewTab.Start) -> String {
        switch start {
        case .thread: Strings.NewTab.threadDetail
        case .channel: Strings.NewTab.channelDetail
        case .dm: Strings.NewTab.dmDetail
        }
    }

    private static func name(_ place: Place) -> String {
        switch place {
        case .spaces: Strings.NewTab.spaces
        case .plugins: Strings.NewTab.plugins
        case .automations: Strings.NewTab.automations
        case .widgets: Strings.NewTab.widgets
        case .artifacts: Strings.NewTab.artifacts
        case .activity: Strings.NewTab.activity
        case .handbook: Strings.Handbook.title
        case .memory: Strings.Memory.title
        case .files: Strings.Files.title
        }
    }

    private static func detail(_ place: Place) -> String {
        switch place {
        case .spaces: Strings.NewTab.spacesDetail
        case .plugins: Strings.NewTab.pluginsDetail
        case .automations: Strings.NewTab.automationsDetail
        case .widgets: Strings.NewTab.widgetsDetail
        case .artifacts: Strings.NewTab.artifactsDetail
        case .activity: Strings.NewTab.activityDetail
        case .handbook: Strings.NewTab.handbookDetail
        case .memory: Strings.NewTab.memoryDetail
        case .files: Strings.NewTab.filesDetail
        }
    }

    private func picked(_ start: NewTab.Start) {
        guard startsAvailable.contains(start), start != self.start else { return }
        Haptics.play(.pick)
        onStart?(start)
    }

    /// The Start checked, and what is under the three and over the composer
    /// for it; at once, never animated, the three where they were.
    private func showStart() {
        UIView.performWithoutAnimation {
            for (option, start) in zip(starts, NewTab.Start.allCases) {
                option.isSelected = start == self.start
                option.isEnabled = startsAvailable.contains(start)
                option.accessibilityHint = option.isEnabled ? nil : Strings.NewTab.notAvailable
            }
            places.isHidden = showsFinder
            finder.isHidden = !showsFinder
            row.isHidden = !showsFinder
            rowLabel.text = start == .dm ? Strings.NewTab.toLabel : Strings.NewTab.inLabel
            let placeholder = start == .dm ? Strings.NewTab.findPerson : Strings.NewTab.findChannel
            field.attributedPlaceholder = NSAttributedString(string: placeholder, attributes: [.foregroundColor: UIColor(Palette.inputPlaceholder)])
            showTarget()
        }
    }

    private func showPlaces() {
        for (option, place) in zip(goTo, Place.allCases) {
            option.isEnabled = placesAvailable.contains(place)
            option.accessibilityHint = option.isEnabled ? nil : Strings.NewTab.notAvailable
        }
    }

    private func showTarget() {
        let value: String
        let picked: Bool
        switch target {
        case .channel(_, let name)?, .newChannel(let name)?: (value, picked) = (Strings.NewTab.channelName(name), true)
        case .dm(_, let title)?, .people(_, let title)?: (value, picked) = (title, true)
        case nil: (value, picked) = (start == .dm ? Strings.NewTab.pickPeople : Strings.NewTab.pickChannel, false)
        }
        rowValue.text = value
        rowValue.textColor = UIColor(picked ? Palette.text : Palette.textSecondary)
        let title = target?.isNew == true ? Strings.NewTab.createAndSend : Strings.NewTab.send
        UIView.performWithoutAnimation {
            sendButton.configuration?.attributedTitle = AttributedString(title, attributes: AttributeContainer([.font: Fonts.ui(.semiBold, size: 15)]))
            sendButton.layoutIfNeeded()
        }
        setNeedsLayout()
    }

    /// Typed into the finder is cleared, as a switch or a pick leaves it.
    func clearQuery() {
        field.text = ""
    }

    // MARK: Layout

    /// Where the layout says, at once: what moves it is the composer's
    /// motion and Go to's spring, frame by frame, never a UIView animation.
    func place(_ layout: NewTabLayout) {
        UIView.performWithoutAnimation { apply(layout) }
    }

    private func apply(_ layout: NewTabLayout) {
        placing = true
        defer { placing = false }
        self.layout = layout
        if frame != layout.frame { frame = layout.frame }
        if area.frame != layout.areaInFrame { area.frame = layout.areaInFrame }
        let content = CGSize(width: layout.area.width, height: layout.contentHeight)
        if area.contentSize != content { area.contentSize = content }
        area.isScrollEnabled = layout.scrolls
        // Held in the content as the room changes; as far as the finder
        // needs while it is typed into.
        let offset = followsFinder ? layout.reveal : min(layout.maxOffset, max(0, area.contentOffset.y))
        if !area.isDragging, !area.isDecelerating, area.contentOffset.y != offset { area.contentOffset = CGPoint(x: 0, y: offset) }
        for (option, frame) in zip(starts, layout.starts) where option.frame != frame { option.frame = frame }
        if places.frame != layout.places { places.frame = layout.places }
        for (option, frame) in zip(goTo, layout.placeRows) where option.frame != frame { option.frame = frame }
        if places.alpha != layout.placesAlpha { places.alpha = layout.placesAlpha }
        places.isUserInteractionEnabled = showsGoTo
        if field.frame != layout.field { field.frame = layout.field }
        if list.frame != layout.rows { list.frame = layout.rows }
        placeFinder()
        row.frame = layout.targetInFrame
        let size = layout.target.size
        let parts = NewTabLayout.target(size: size, label: ceil(rowLabel.sizeThatFits(size).width), send: ceil(sendButton.sizeThatFits(size).width))
        rowLabel.frame = parts.label
        rowValue.frame = parts.value
        sendButton.frame = parts.send
    }

    /// The finder and its rows, for where the list is scrolled to.
    private func placeFinder() {
        guard let layout, showsFinder else { return }
        let frame = layout.finder(at: area.contentOffset.y)
        if finder.frame != frame { finder.frame = frame }
        let offset = CGPoint(x: 0, y: layout.rowsOffset(at: area.contentOffset.y))
        if list.contentOffset != offset { list.contentOffset = offset }
    }

    /// The finder is typed into: scrolled to show, from its first row.
    private func showFinder() {
        followsFinder = true
        onChange?()
    }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        if scrollView === area { followsFinder = false }
    }

    func scrollViewDidScroll(_ scrollView: UIScrollView) {
        guard scrollView === area, !placing else { return }
        UIView.performWithoutAnimation { placeFinder() }
        let offset = max(0, area.contentOffset.y)
        if offset < held {
            held = offset
            onChange?()
        }
    }

    // MARK: Frames

    private var link: CADisplayLink?
    private var frames: (() -> Bool)?

    /// `place` is called on every frame from now until it says nothing
    /// moves any more; asked again while running, the new one replaces it.
    func follow(_ place: @escaping () -> Bool) {
        frames = place
        guard link == nil else { return }
        let link = CADisplayLink(target: FrameTarget(self), selector: #selector(FrameTarget.tick(_:)))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 60, maximum: 120, preferred: 120)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    fileprivate func tick(_ time: CFTimeInterval) {
        stepGoTo(to: time)
        guard window != nil, let frames, frames() || goToMoving else {
            link?.invalidate()
            link = nil
            frames = nil
            goToStepped = nil
            return
        }
    }

    /// Go to's spring, stepped to the frame about to be drawn; the first
    /// frame of a motion only marks its start.
    private func stepGoTo(to time: CFTimeInterval) {
        defer { goToStepped = goToMoving ? time : nil }
        guard goToMoving else { return }
        guard window != nil, !UIAccessibility.isReduceMotionEnabled else {
            (goToShown, goToVelocity) = (goToTarget, 0)
            return
        }
        guard let last = goToStepped else { return }
        // A frame held back (a hitch) takes the spring on by at most a tenth of a second.
        let dt = CGFloat(min(0.1, max(0, time - last)))
        (goToShown, goToVelocity) = NewTabMotion.step(value: goToShown, velocity: goToVelocity, target: goToTarget, dt: dt)
    }

    override func removeFromSuperview() {
        link?.invalidate()
        link = nil
        super.removeFromSuperview()
    }

    /// Only the rows and the finder's field take touches, and the area where
    /// it scrolls.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        if hit === area || hit === places || hit === finder || hit === list { return area.isScrollEnabled ? area : nil }
        return hit === self ? nil : hit
    }

    // MARK: Finder

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return false
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { items.count }

    func tableView(_ tableView: UITableView, heightForRowAt indexPath: IndexPath) -> CGFloat {
        height(of: items[indexPath.row])
    }

    private func height(of item: NewTab.Item) -> CGFloat {
        if case .section = item { return sectionHeight }
        return rowHeight
    }

    /// The rows, or the size of their words, changed.
    private func measure() {
        rowHeight = NewTabRow.height(at: textScale)
        sectionHeight = NewTabLayout.sectionHeight(line: NewTabRow.sectionFont(at: textScale).lineHeight)
        finderHeight = items.reduce(0) { $0 + height(of: $1) }
        list.reloadData()
        onChange?()
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "item", for: indexPath)
        cell.backgroundColor = .clear
        var content = UIListContentConfiguration.cell()
        typealias M = NewTabLayout.Metrics
        content.textProperties.font = NewTabRow.nameFont(at: textScale)
        content.textProperties.color = UIColor(Palette.text)
        content.textProperties.numberOfLines = 1
        content.imageProperties.tintColor = UIColor(Palette.textSecondary)
        content.imageProperties.maximumSize = CGSize(width: M.glyph, height: M.glyph)
        // Where the rows over them have their pictures and words.
        content.imageProperties.reservedLayoutSize = CGSize(width: M.icon, height: M.icon)
        content.imageToTextPadding = M.iconToText
        content.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 0, leading: M.side, bottom: 0, trailing: M.side)
        (cell as? NewTabItemCell)?.separator.isHidden = false
        cell.selectionStyle = .default
        cell.accessibilityTraits = .button
        switch items[indexPath.row] {
        case .new:
            // The words' own plus is the glyph, where the other rows have theirs.
            let words = start == .dm ? Strings.NewTab.newGroupDM : Strings.NewTab.newChannel
            content.text = words.hasPrefix("+ ") ? String(words.dropFirst(2)) : words
            content.imageProperties.tintColor = UIColor(Palette.textLink)
            content.textProperties.color = UIColor(Palette.textLink)
            content.image = Glyphs.image("add", size: M.glyph)
            cell.accessibilityIdentifier = "new-tab-item-new"
        case .section(let section):
            content.text = section == .recent ? Strings.NewTab.recent : Strings.NewTab.people
            content.textProperties.font = NewTabRow.sectionFont(at: textScale)
            (cell as? NewTabItemCell)?.separator.isHidden = true
            content.textProperties.color = UIColor(Palette.textSecondary)
            cell.selectionStyle = .none
            cell.accessibilityTraits = .header
            cell.accessibilityIdentifier = "new-tab-section"
        case .create(let name):
            content.text = Strings.NewTab.createChannel(name)
            content.imageProperties.tintColor = UIColor(Palette.textLink)
            content.textProperties.color = UIColor(Palette.textLink)
            content.image = Glyphs.image("add", size: M.glyph)
            cell.accessibilityIdentifier = "new-tab-item-create"
        case .target(let target):
            switch target {
            case .channel(let id, let name):
                content.text = name
                content.image = Glyphs.image("hash", size: M.glyph)
                cell.accessibilityIdentifier = "new-tab-item-\(id)"
            case .newChannel(let name):
                content.text = name
                content.image = Glyphs.image("hash", size: M.glyph)
            case .dm(let id, let title):
                content.text = title
                content.image = Glyphs.image("chatbubbles-outline", size: M.glyph)
                cell.accessibilityIdentifier = "new-tab-item-\(id)"
            case .people(let ids, let title):
                content.text = title
                content.image = Glyphs.image("person-outline", size: M.glyph)
                cell.accessibilityIdentifier = "new-tab-item-person-\(ids.joined(separator: ","))"
            }
        }
        cell.contentConfiguration = content
        return cell
    }

    func tableView(_ tableView: UITableView, shouldHighlightRowAt indexPath: IndexPath) -> Bool {
        if case .section = items[indexPath.row] { return false }
        return true
    }

    func tableView(_ tableView: UITableView, didSelectRowAt indexPath: IndexPath) {
        tableView.deselectRow(at: indexPath, animated: true)
        onPick?(items[indexPath.row])
    }
}

/// Holds the view weakly for its display link, which holds its target.
@MainActor
private final class FrameTarget: NSObject {
    weak var view: NewTabView?
    init(_ view: NewTabView) { self.view = view }
    @objc func tick(_ link: CADisplayLink) { view?.tick(link.targetTimestamp) }
}

/// A finder's row: the rows' own separator and pressed colour.
private final class NewTabItemCell: UITableViewCell {
    let separator = UIView()

    override init(style: UITableViewCell.CellStyle, reuseIdentifier: String?) {
        super.init(style: style, reuseIdentifier: reuseIdentifier)
        selectedBackgroundView = UIView()
        selectedBackgroundView?.backgroundColor = UIColor(Palette.surfacePressedOverlay)
        separator.backgroundColor = UIColor(Palette.itemDivider)
        addSubview(separator)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        separator.frame = NewTabLayout.row(size: bounds.size, name: 0, detail: 0, pixel: 1 / TextEnvironment(traitCollection).displayScale).separator
    }
}

/// The list's scroll view: a finger that starts on a row and moves
/// scrolls, however slowly, instead of holding the row pressed.
final class NewTabArea: UIScrollView {
    override func touchesShouldCancel(in view: UIView) -> Bool { true }
}

/// A row of the New Tab page: its animated emoji, its name over one line of
/// what it does, and a checkmark while it is picked, or a chevron where it
/// leads somewhere. The emoji (`AnimatedSceneView`, pre-rendered from its
/// Lottie) plays once as the page appears and again on a tap, holding its
/// still frame otherwise and, with Reduce Motion, only that; it draws in
/// its own fixed square, so nothing about the row moves while it plays.
/// Full colour, untinted.
final class NewTabRow: UIControl {
    enum Accessory { case check, chevron }

    private let icon: AnimatedSceneView
    /// Holds the emoji out of touches and VoiceOver: both are the row's.
    private let iconBox = UIView()
    private let name = UILabel()
    private let detail = UILabel()
    private let accessory: UIImageView
    private let separator = UIView()
    private let kind: Accessory
    var showsSeparator = true { didSet { separator.isHidden = !showsSeparator } }

    init(name text: String, detail words: String, scene: StateScene, accessory kind: Accessory) {
        self.kind = kind
        icon = AnimatedSceneView(scene: scene, size: NewTabLayout.Metrics.icon, play: .onAppear, replayLabel: text, immediate: true)
        let glyph = kind == .check ? Glyphs.image("checkmark", size: NewTabLayout.Metrics.accessory) : Glyphs.image("chevron-right", size: NewTabLayout.Metrics.chevron)
        accessory = UIImageView(image: glyph.withRenderingMode(.alwaysTemplate))
        super.init(frame: .zero)
        iconBox.isUserInteractionEnabled = false
        iconBox.accessibilityElementsHidden = true
        iconBox.addSubview(icon)
        name.text = text
        name.textColor = UIColor(Palette.text)
        name.lineBreakMode = .byTruncatingTail
        detail.text = words
        detail.textColor = UIColor(Palette.textSecondary)
        detail.lineBreakMode = .byTruncatingTail
        accessory.contentMode = .center
        accessory.tintColor = UIColor(kind == .check ? Palette.text : Palette.groupedChevron)
        separator.backgroundColor = UIColor(Palette.itemDivider)
        for view in [iconBox, name, detail, accessory, separator] {
            view.isUserInteractionEnabled = false
            addSubview(view)
        }
        isAccessibilityElement = true
        accessibilityLabel = text
        accessibilityValue = words
        accessibilityTraits = .button
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in self.setNeedsLayout() }
        showState()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    static func nameFont(at scale: TextScale) -> UIFont { Fonts.ui(.medium, size: 16 * scale.multiplier) }
    static func detailFont(at scale: TextScale) -> UIFont { Fonts.ui(.regular, size: 13 * scale.multiplier) }
    static func sectionFont(at scale: TextScale) -> UIFont { Fonts.ui(.semiBold, size: 13 * scale.multiplier) }

    static func height(at scale: TextScale) -> CGFloat {
        NewTabLayout.rowHeight(name: nameFont(at: scale).lineHeight, detail: detailFont(at: scale).lineHeight)
    }

    /// Once more, from its start; nothing with Reduce Motion.
    func play() {
        icon.replay()
    }

    private var appeared = false

    /// A scene that rests on its first frame (the magic wand) plays only
    /// when asked: asked once here, as the page appears, as the others
    /// play by themselves.
    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil, !appeared else { return }
        appeared = true
        if icon.scene.restsOnFirstFrame { icon.replay() }
    }

    override var isSelected: Bool { didSet { showState() } }
    override var isEnabled: Bool { didSet { showState() } }
    override var isHighlighted: Bool { didSet { showState() } }

    private func showState() {
        backgroundColor = isHighlighted ? UIColor(Palette.surfacePressedOverlay) : .clear
        accessory.isHidden = kind == .check && !isSelected
        alpha = isEnabled ? 1 : 0.4
        accessibilityTraits = isSelected ? [.button, .selected] : isEnabled ? .button : [.button, .notEnabled]
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let text = TextEnvironment(traitCollection)
        (name.font, detail.font) = (Self.nameFont(at: text.scale), Self.detailFont(at: text.scale))
        let frames = NewTabLayout.row(size: bounds.size, name: name.font.lineHeight, detail: detail.font.lineHeight, pixel: 1 / text.displayScale)
        iconBox.frame = frames.icon
        icon.frame = iconBox.bounds
        name.frame = frames.name
        detail.frame = frames.detail
        accessory.frame = frames.accessory
        separator.frame = frames.separator
    }
}
#endif
