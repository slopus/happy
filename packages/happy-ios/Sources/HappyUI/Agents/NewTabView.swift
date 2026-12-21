#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The New Tab page's cards over new work's composer (`NewTabLayout`), in
/// the kind's picture and note's place: Thread, Channel and DM, one picked,
/// over a slot of one size whichever it is: Thread's six "Go to" cards in
/// two rows, or the
/// finder of a channel or of the people to message, whose list scrolls
/// inside it. Over the composer, the "In:" or "To:" row of what a channel
/// or DM message goes to; its room is kept for a thread too, so a switch
/// moves nothing, and nothing animates.
///
/// A card is its animation over its name and what it does, three across,
/// each as tall as two lines of that, whatever it says. Each animation
/// plays once as the page appears and again when its card is tapped; at
/// rest, and only, with Reduce Motion, it is its last frame.
///
/// It spans the screen's width from the header's foot to the row's foot,
/// and is placed again on every frame the composer moves (`follow`), from
/// where the composer is drawn: the row stays on the composer, and the
/// cards are the content of one plain scroll view between the header and
/// the row (`NewTabLayout`). With room for them all nothing scrolls, and
/// only the cards, the slot and the row take touches: a drag anywhere
/// else is the transcript's. Short of room it all scrolls together, from
/// the top. A switch of Start puts it back at its top.
///
/// While the composer is written in, Thread's Go to gives way
/// (`showsGoTo`): the slot fades and sinks behind the composer as the
/// Starts glide down onto it, on a spring stepped on the same frames.
final class NewTabView: UIView, UITextFieldDelegate, UITableViewDataSource, UITableViewDelegate, UIScrollViewDelegate {
    enum Place: CaseIterable {
        case spaces, plugins, automations, widgets, artifacts, activity, handbook, memory, files
    }

    /// The Start picked: the slot and the row follow it.
    var start: NewTab.Start = .thread {
        didSet {
            if start != oldValue { showStart() }
            showGoTo()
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
        didSet { if items != oldValue { list.reloadData() } }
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
    /// The finder's field took or gave up the keyboard.
    var onFinding: (() -> Void)?

    /// The composer is written in: focused, or holding words or pictures.
    /// Thread's Go to gives way to it; a Channel's or DM's finder stays.
    /// A change glides on `NewTabMotion`'s spring, from wherever it is,
    /// once the host follows the page (`follow`).
    var writing = false {
        didSet { showGoTo() }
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
    /// Where Go to was when it began riding the keyboard's motion.
    private var rideStart: CGFloat?

    /// Go to rides the composer's motion from here (`ride`), not the spring.
    func beginRide() {
        rideStart = goToShown
        goToVelocity = 0
    }

    /// The composer has come `progress` of its way.
    func ride(_ progress: CGFloat) {
        guard let rideStart else { return }
        goToShown = rideStart + (goToTarget - rideStart) * progress
    }

    /// The motion is over: what is left of the way, if anything, is the spring's.
    func endRide() {
        rideStart = nil
    }

    var isRiding: Bool { rideStart != nil }

    private func showGoTo() {
        let target: CGFloat = showsGoTo ? 1 : 0
        // Turned back mid-ride: the rest of the way back is the spring's.
        if target != goToTarget { rideStart = nil }
        goToTarget = target
        // Not on screen yet (a prefilled ask): as it will stand, at once.
        if window == nil { (goToShown, goToVelocity) = (goToTarget, 0) }
        for card in goTo { card.accessibilityElementsHidden = !showsGoTo }
    }

    /// The finder is being typed into.
    var isFinding: Bool { start != .thread && field.isFirstResponder }
    /// The "In:" or "To:" row shows: Channel and DM.
    var showsRow: Bool { start != .thread }

    /// The scroll view, the Starts' row in it over the slot.
    private let area = NewTabArea()
    private let startsRow = UIView()
    /// The finder took the keyboard: the area rests at its end, the
    /// finder's field showing, until a finger scrolls it.
    private var followsFinder = false
    private let starts = NewTab.Start.allCases.map { NewTabCard(name: NewTabView.name($0), detail: NewTabView.detail($0), scene: NewTabView.scene($0)) }
    private let slot = UIView()
    private let goTo = Place.allCases.map { NewTabCard(name: Strings.NewTab.goTo(NewTabView.name($0)), detail: NewTabView.detail($0), scene: NewTabView.scene($0)) }
    private let finder = UIView()
    let field = UISearchTextField()
    private let list = UITableView(frame: .zero, style: .plain)
    private let row = UIView()
    private let rowLabel = UILabel()
    private let rowValue = UILabel()
    private let sendButton = UIButton(type: .system)

    override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "new-tab"
        for (card, start) in zip(starts, NewTab.Start.allCases) {
            card.accessibilityIdentifier = "new-tab-\(start.rawValue)"
            card.addAction(UIAction { [weak self, card] _ in
                card.play()
                self?.picked(start)
            }, for: .touchUpInside)
            startsRow.addSubview(card)
        }
        for (card, place) in zip(goTo, Place.allCases) {
            card.accessibilityIdentifier = "new-tab-go-\(place)"
            card.addAction(UIAction { [weak self, card] _ in
                card.play()
                self?.onPlace?(place)
            }, for: .touchUpInside)
            slot.addSubview(card)
        }
        HomeCardView.styleSurface(finder)
        finder.layer.cornerRadius = NewTabLayout.Metrics.radius
        finder.clipsToBounds = true
        field.font = Fonts.ui(.regular, size: 15)
        field.returnKeyType = .done
        field.autocapitalizationType = .none
        field.autocorrectionType = .no
        field.delegate = self
        field.accessibilityIdentifier = "new-tab-find"
        field.addAction(UIAction { [weak self] _ in self?.onQuery?(self?.field.text ?? "") }, for: .editingChanged)
        // Typing into the finder keeps it on screen with the keyboard up.
        field.addAction(UIAction { [weak self] _ in self?.onFinding?() }, for: [.editingDidBegin, .editingDidEnd])
        list.dataSource = self
        list.delegate = self
        list.backgroundColor = .clear
        list.separatorStyle = .none
        list.keyboardDismissMode = .none
        list.showsVerticalScrollIndicator = true
        list.accessibilityIdentifier = "new-tab-list"
        list.register(UITableViewCell.self, forCellReuseIdentifier: "item")
        finder.addSubview(field)
        finder.addSubview(list)
        slot.addSubview(finder)
        area.delegate = self
        area.showsHorizontalScrollIndicator = false
        area.contentInsetAdjustmentBehavior = .never
        area.scrollsToTop = false
        area.accessibilityIdentifier = "new-tab-area"
        area.addSubview(startsRow)
        area.addSubview(slot)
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
        showStart()
        showPlaces()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Every card's animated emoji, read ahead at launch (`AnimatedSceneView.preloadNewWork`).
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

    /// The cards lit for the Start, and its slot and row; at once, never
    /// animated, and laid out where they were.
    private func showStart() {
        UIView.performWithoutAnimation {
            for (card, start) in zip(starts, NewTab.Start.allCases) {
                card.isSelected = start == self.start
                card.isEnabled = startsAvailable.contains(start)
                card.accessibilityHint = card.isEnabled ? nil : Strings.NewTab.notAvailable
            }
            let finds = start != .thread
            for card in goTo { card.isHidden = finds }
            finder.isHidden = !finds
            row.isHidden = !finds
            rowLabel.text = start == .dm ? Strings.NewTab.toLabel : Strings.NewTab.inLabel
            let placeholder = start == .dm ? Strings.NewTab.findPerson : Strings.NewTab.findChannel
            field.attributedPlaceholder = NSAttributedString(string: placeholder, attributes: [.foregroundColor: UIColor(Palette.inputPlaceholder)])
            showTarget()
            // Back at the area's top, at once.
            followsFinder = false
            area.contentOffset = .zero
            setNeedsLayout()
            layoutIfNeeded()
        }
    }

    private func showPlaces() {
        for (card, place) in zip(goTo, Place.allCases) {
            card.isEnabled = placesAvailable.contains(place)
            card.accessibilityHint = card.isEnabled ? nil : Strings.NewTab.notAvailable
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
        if frame != layout.frame { frame = layout.frame }
        if area.frame != layout.areaInFrame { area.frame = layout.areaInFrame }
        let content = CGSize(width: layout.area.width, height: layout.contentHeight)
        if area.contentSize != content { area.contentSize = content }
        area.isScrollEnabled = layout.scrolls
        // Held in the content as the room changes; at its end while the
        // finder has the keyboard.
        let offset = followsFinder ? layout.maxOffset : min(layout.maxOffset, max(0, area.contentOffset.y))
        if !area.isDragging, !area.isDecelerating, area.contentOffset.y != offset { area.contentOffset = CGPoint(x: 0, y: offset) }
        if startsRow.frame != layout.startsRow { startsRow.frame = layout.startsRow }
        // By its centre, under the scale Go to gives way with.
        let slotBounds = CGRect(origin: .zero, size: layout.slot.size)
        if slot.bounds != slotBounds { slot.bounds = slotBounds }
        let slotCenter = CGPoint(x: layout.slot.midX, y: layout.slot.midY)
        if slot.center != slotCenter { slot.center = slotCenter }
        let slotTransform = CGAffineTransform(scaleX: layout.slotScale, y: layout.slotScale)
        if slot.transform != slotTransform { slot.transform = slotTransform }
        if slot.alpha != layout.slotAlpha { slot.alpha = layout.slotAlpha }
        slot.isUserInteractionEnabled = showsGoTo
        for (card, frame) in zip(starts, layout.starts) where card.frame != frame { card.frame = frame }
        for (card, frame) in zip(goTo, layout.goTo) where card.frame != frame { card.frame = frame }
        finder.frame = CGRect(origin: .zero, size: layout.slot.size)
        field.frame = layout.field
        list.frame = layout.list
        row.frame = layout.targetInFrame
        let size = layout.target.size
        let parts = NewTabLayout.target(size: size, label: ceil(rowLabel.sizeThatFits(size).width), send: ceil(sendButton.sizeThatFits(size).width))
        rowLabel.frame = parts.label
        rowValue.frame = parts.value
        sendButton.frame = parts.send
    }

    /// The finder took or gave up the keyboard.
    func findingChanged() {
        followsFinder = isFinding
    }

    func scrollViewWillBeginDragging(_ scrollView: UIScrollView) {
        if scrollView === area { followsFinder = false }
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
        defer { goToStepped = goToMoving && rideStart == nil ? time : nil }
        guard goToMoving, rideStart == nil else { return }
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

    /// Only the cards, the slot and the row take touches, and the area
    /// where it scrolls.
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        if hit === area || hit === startsRow || hit === slot { return area.isScrollEnabled ? area : nil }
        return hit === self ? nil : hit
    }

    // MARK: Finder

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return false
    }

    func tableView(_ tableView: UITableView, numberOfRowsInSection section: Int) -> Int { items.count }

    func tableView(_ tableView: UITableView, heightForRowAt indexPath: IndexPath) -> CGFloat {
        if case .section = items[indexPath.row] { return NewTabLayout.Metrics.sectionHeight }
        return NewTabLayout.Metrics.itemHeight
    }

    func tableView(_ tableView: UITableView, cellForRowAt indexPath: IndexPath) -> UITableViewCell {
        let cell = tableView.dequeueReusableCell(withIdentifier: "item", for: indexPath)
        cell.backgroundColor = .clear
        var content = UIListContentConfiguration.cell()
        content.textProperties.font = Fonts.ui(.regular, size: 15)
        content.textProperties.color = UIColor(Palette.text)
        content.imageProperties.tintColor = UIColor(Palette.textSecondary)
        content.imageProperties.maximumSize = CGSize(width: 18, height: 18)
        content.imageToTextPadding = 10
        content.directionalLayoutMargins = NSDirectionalEdgeInsets(top: 0, leading: 14, bottom: 0, trailing: 14)
        cell.selectionStyle = .default
        cell.accessibilityTraits = .button
        switch items[indexPath.row] {
        case .new:
            content.text = start == .dm ? Strings.NewTab.newGroupDM : Strings.NewTab.newChannel
            content.textProperties.color = UIColor(Palette.textLink)
            cell.accessibilityIdentifier = "new-tab-item-new"
        case .section(let section):
            content.text = section == .recent ? Strings.NewTab.recent : Strings.NewTab.people
            content.textProperties.font = Fonts.ui(.semiBold, size: 13)
            content.textProperties.color = UIColor(Palette.textSecondary)
            cell.selectionStyle = .none
            cell.accessibilityTraits = .header
            cell.accessibilityIdentifier = "new-tab-section"
        case .create(let name):
            content.text = Strings.NewTab.createChannel(name)
            content.textProperties.color = UIColor(Palette.textLink)
            content.image = Glyphs.image("add", size: 18)
            cell.accessibilityIdentifier = "new-tab-item-create"
        case .target(let target):
            switch target {
            case .channel(let id, let name):
                content.text = name
                content.image = Glyphs.image("hash", size: 18)
                cell.accessibilityIdentifier = "new-tab-item-\(id)"
            case .newChannel(let name):
                content.text = name
                content.image = Glyphs.image("hash", size: 18)
            case .dm(let id, let title):
                content.text = title
                content.image = Glyphs.image("chatbubbles-outline", size: 18)
                cell.accessibilityIdentifier = "new-tab-item-\(id)"
            case .people(let ids, let title):
                content.text = title
                content.image = Glyphs.image("person-outline", size: 18)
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

/// A New Tab card: its animated emoji over its name and what it does,
/// lit while picked. The emoji (`AnimatedSceneView`, pre-rendered from its
/// Lottie) plays once as the page
/// appears and again on a tap, holding its still frame otherwise and,
/// with Reduce Motion, only that; it draws in its own fixed square, so
/// nothing about the card moves while it plays. Full colour, untinted.
/// The cards' scroll view: a finger that starts on a card and moves
/// scrolls, however slowly, instead of holding the card pressed.
final class NewTabArea: UIScrollView {
    override func touchesShouldCancel(in view: UIView) -> Bool { true }
}

final class NewTabCard: UIControl {
    private let icon: AnimatedSceneView
    /// Holds the emoji out of touches and VoiceOver: both are the card's.
    private let iconBox = UIView()
    private let name = UILabel()
    private let detail = UILabel()

    init(name text: String, detail words: String, scene: StateScene) {
        icon = AnimatedSceneView(scene: scene, size: NewTabLayout.Metrics.cardIcon, play: .onAppear, replayLabel: text, immediate: true)
        super.init(frame: .zero)
        HomeCardView.styleSurface(self)
        layer.cornerRadius = NewTabLayout.Metrics.radius
        iconBox.isUserInteractionEnabled = false
        iconBox.accessibilityElementsHidden = true
        iconBox.addSubview(icon)
        name.text = text
        name.font = Self.nameFont
        name.textColor = UIColor(Palette.text)
        name.textAlignment = .center
        name.lineBreakMode = .byTruncatingTail
        detail.text = words
        detail.font = Self.detailFont
        detail.textColor = UIColor(Palette.textSecondary)
        detail.textAlignment = .center
        detail.numberOfLines = NewTabLayout.Metrics.detailLines
        detail.lineBreakMode = .byTruncatingTail
        for view in [iconBox, name, detail] {
            view.isUserInteractionEnabled = false
            addSubview(view)
        }
        isAccessibilityElement = true
        accessibilityLabel = text
        accessibilityValue = words
        accessibilityTraits = .button
        registerForTraitChanges([UITraitUserInterfaceStyle.self]) { (self: Self, _) in self.showState() }
        showState()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private static let nameFont = Fonts.ui(.semiBold, size: 14)
    private static let detailFont = Fonts.ui(.regular, size: 12)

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
        let traits = traitCollection
        layer.borderWidth = isSelected ? 2 : 1
        layer.borderColor = UIColor(isSelected ? Palette.text : Palette.itemDivider).resolvedColor(with: traits).cgColor
        backgroundColor = UIColor(isHighlighted ? Palette.surfacePressedOverlay : isSelected ? Palette.surfaceHighest : Palette.surfaceHigh)
        alpha = isEnabled ? 1 : 0.4
        accessibilityTraits = isSelected ? [.button, .selected] : isEnabled ? .button : [.button, .notEnabled]
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let width = max(0, bounds.width - 2 * NewTabLayout.Metrics.nameInset)
        let fits = detail.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height
        let frames = NewTabLayout.card(size: bounds.size, nameHeight: ceil(Self.nameFont.lineHeight), detailLine: ceil(Self.detailFont.lineHeight), detailFits: fits)
        iconBox.frame = frames.icon
        icon.frame = iconBox.bounds
        name.frame = frames.name
        detail.frame = frames.detail
    }
}
#endif
