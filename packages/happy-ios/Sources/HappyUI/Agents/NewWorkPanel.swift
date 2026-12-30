#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// What new work will be, in the middle of its empty conversation
/// (`NewWorkLayout`), on both homes. The composer stays where it is, and
/// its first message makes what was chosen here.
///
/// - `.work` (Happy Agent): Task (the default) or Bot. A bot takes an
///   optional name and a line saying what it is, as desktop asks it
///   ("generated if left blank"); a task asks nothing and names itself
///   from its first message, as one sent with a blank name always has.
///   It keeps the bot's room empty, so Task | Bot moves nothing. For now
///   no screen offers a bot (`offersBot` false, Kirill): there is no
///   choice, a task, and no Task | Bot.
/// - `.session` (a legacy account): the computer, the project on it, and
///   the harness, each row two columns lined up across the rows, what it
///   picks and the pick (`NewWorkRowColumns`). Where a computer's Happy
///   Agent makes tasks, the kinds the caller gives head it (Session | Task
///   for now; Session | Bot | Task when bots come back), as home's dock
///   did: a task asks only the computer, a bot the computer and its
///   name, which it can't go without. Between the kind and the rows a
///   line says what the kind is: a bot's and a task's are `.work`'s words.
///   While the kind is a choice the block keeps its tallest kind's room
///   (the picture's, the longest line's, three rows'), so the choice holds
///   still as it changes (Kirill).
///
/// `.work` made private (`isPrivate`, Private picked in the bar's
/// Shared | Private where the server makes private tasks) says so in the
/// task's note's place, its title over its lede, with the self-destruct
/// timer in the name's place, and the hear-no-evil monkey stands in the
/// magic wand's, played once as it comes. Its room is kept either way, so
/// the mode moves nothing.
///
/// A bot stands under the robot and a task under the magic wand, the
/// empty states' 128 (`NewWorkLayout.Metrics.art`), less or gone where the
/// room is short, or 77 for a legacy
/// account (`givingWayArt`), still: each plays only when tapped, once, and
/// comes back to rest. A session has none.
final class NewWorkPanel: UIView, UITextFieldDelegate {
    enum Mode {
        case work
        case session
    }

    let mode: Mode
    /// `.work`: Bot is offered beside Task.
    let offersBot: Bool
    let kind = UISegmentedControl(items: [Strings.newWorkTask, Strings.newWorkBot])
    let name = UITextField()
    private let field = UIView()
    /// `.session`'s rows.
    let machine = NewWorkMenuRow(icon: .ionicons("desktop-outline"), showsStatus: true)
    let folder = NewWorkMenuRow(icon: .ionicons("folder-outline"))
    let harness = NewWorkMenuRow(icon: .ionicons("hardware-chip-outline"))
    let note = UILabel()
    /// `.work`, private: the self-destruct timer, in the name's place.
    let timer = NewWorkMenuRow(icon: .ionicons("timer-outline"))
    /// `.work`, private: its title over what it means, in the note's place.
    let privateNote = UILabel()
    let art = AnimatedSceneView(scene: .magicWand, size: NewWorkLayout.Metrics.art, play: .onDemand, replayLabel: Strings.Tablet.replayIllustration, immediate: true)
    /// The kind's picture; nil for a session.
    private(set) var artScene: StateScene?

    /// `.session`: why the bot's name is refused, until it is typed into:
    /// a red edge on the field and the reason, in red, in place of its
    /// placeholder. Nothing is added around the field, so nothing moves.
    var validation: String? {
        didSet {
            guard validation != oldValue else { return }
            field.layer.borderWidth = validation == nil ? 0 : 1
            name.attributedPlaceholder = validation.map { Self.placeholder($0, color: UIColor(Palette.textDestructive)) }
                ?? Self.placeholder(NewSessionChoices.botNamePlaceholder)
            name.accessibilityHint = validation
        }
    }

    /// `.session`: the bot needs a name before it is made. The field takes
    /// the keyboard and says why; false when what is typed hides the
    /// reason, for the caller to say it another way.
    @discardableResult
    func askName(_ reason: String) -> Bool {
        validation = reason
        name.becomeFirstResponder()
        Haptics.play(.pick)
        return name.text?.isEmpty ?? true
    }

    /// Every change, as it is made.
    var onChange: ((NewTask.Choice) -> Void)?
    /// Return in the name: on to the composer.
    var onReturn: (() -> Void)?
    /// `.session`: Session | Bot | Task picked.
    var onSessionKind: ((HomeDockKind) -> Void)?
    /// `.session`: the bot's name as typed; returns what the field keeps.
    var onBotName: ((String) -> String)?

    var choice: NewTask.Choice {
        get {
            let bot = offersBot && kind.selectedSegmentIndex == 1
            // A task is never named here: it goes as a blank name does.
            return NewTask.Choice(kind: bot ? .bot : .task, name: bot ? name.text ?? "" : "",
                                  isPrivate: !bot && isPrivate, selfDestructAfterMs: !bot && isPrivate ? selfDestruct.afterMs : nil)
        }
        set {
            let bot = offersBot && newValue.kind == .bot
            kind.selectedSegmentIndex = bot ? 1 : 0
            if bot, name.text != newValue.name { name.text = newValue.name }
            selfDestruct = SelfDestructTimer(afterMs: newValue.selfDestructAfterMs)
            setPrivate(!bot && newValue.isPrivate, playing: false)
            showNote()
            showArt(bot ? .robot : workArt)
        }
    }

    /// `.work`: made private, its owner's alone for good.
    private(set) var isPrivate = false
    /// `.work`, private: when it deletes itself.
    private(set) var selfDestruct = SelfDestructTimer.off {
        didSet {
            timer.title = Strings.PrivateTasks.timer(selfDestruct)
            timer.menu = timerMenu()
        }
    }

    /// A task's picture: the monkey while private.
    private var workArt: StateScene { isPrivate ? .monkeyHearNoEvil : .magicWand }

    /// `.work`: Shared or Private, as the bar's mode says; `playing`, the
    /// monkey plays once as it comes.
    func setPrivate(_ on: Bool, playing: Bool = true) {
        guard mode == .work, on != isPrivate else { return }
        isPrivate = on
        guard kind.selectedSegmentIndex != 1 else { return }
        showNote()
        showArt(workArt)
        if on, playing { art.replay() }
        onChange?(choice)
    }

    private func timerMenu() -> UIMenu {
        UIMenu(title: Strings.PrivateTasks.selfDestruct, options: .singleSelection, children: SelfDestructTimer.allCases.map { timer in
            UIAction(title: Strings.PrivateTasks.timer(timer), state: timer == selfDestruct ? .on : .off) { [weak self] _ in
                guard let self, timer != selfDestruct else { return }
                Haptics.play(.pick)
                selfDestruct = timer
                onChange?(choice)
            }
        })
    }

    /// `.session`: whether the computer is asked.
    var showsMachine = false {
        didSet {
            guard showsMachine != oldValue else { return }
            machine.isHidden = !showsMachine
            superview?.setNeedsLayout()
        }
    }

    /// `.session`: the kinds this computer makes; one alone hides the
    /// control.
    private(set) var sessionKinds: [HomeDockKind] = [.session]
    /// `.session`: what the first send makes.
    private(set) var sessionKind: HomeDockKind = .session

    /// `.session`: the kinds shown, those that can be picked (the rest
    /// show disabled), the one picked, and the bot's name.
    func setSessionKinds(_ kinds: [HomeDockKind], enabled: Set<HomeDockKind>? = nil, current: HomeDockKind, botName: String) {
        guard mode == .session else { return }
        if kinds != sessionKinds {
            sessionKinds = kinds
            kind.removeAllSegments()
            for (index, offered) in kinds.enumerated() {
                kind.insertSegment(withTitle: Strings.Home.composerKind(offered), at: index, animated: false)
            }
        }
        for (index, shown) in kinds.enumerated() {
            kind.setEnabled(enabled?.contains(shown) ?? true, forSegmentAt: index)
        }
        let current = kinds.contains(current) ? current : .session
        kind.selectedSegmentIndex = kinds.firstIndex(of: current) ?? 0
        if name.text != botName { name.text = botName }
        let hidesKind = kinds.count < 2
        guard current != sessionKind || kind.isHidden != hidesKind else { return }
        sessionKind = current
        kind.isHidden = hidesKind
        folder.isHidden = current != .session
        harness.isHidden = current != .session
        field.isHidden = current != .bot
        note.text = Self.note(current)
        showArt(Self.art(current))
        if current != .bot { validation = nil }
        if current != .bot, name.isFirstResponder { onReturn?() }
        superview?.setNeedsLayout()
    }

    init(mode: Mode, offersBot: Bool = true) {
        self.mode = mode
        self.offersBot = offersBot
        super.init(frame: .zero)
        accessibilityIdentifier = "new-work"
        kind.accessibilityIdentifier = "new-work-kind"
        kind.addTarget(self, action: #selector(kindChanged), for: .valueChanged)
        field.backgroundColor = UIColor(Palette.inputBackground)
        field.layer.cornerRadius = NewWorkLayout.Metrics.rowHeight / 2
        field.layer.cornerCurve = .continuous
        name.font = Fonts.ui(.regular, size: 16)
        name.textColor = UIColor(Palette.inputText)
        name.textAlignment = .center
        name.returnKeyType = .next
        name.delegate = self
        name.accessibilityIdentifier = "new-work-name"
        name.addTarget(self, action: #selector(nameChanged), for: .editingChanged)
        note.font = Fonts.ui(.regular, size: 13)
        note.textColor = UIColor(Palette.textSecondary)
        note.textAlignment = .center
        note.numberOfLines = 0
        for (room, text) in [(botNoteRoom, Strings.newWorkBotNote), (taskNoteRoom, Strings.newWorkTaskNote)] {
            room.font = note.font
            room.numberOfLines = 0
            room.text = text
        }
        privateNote.attributedText = Self.privateText
        privateNote.textAlignment = .center
        privateNote.numberOfLines = 0
        privateNote.accessibilityIdentifier = "new-work-private-note"
        privateNote.isHidden = true
        privateNoteRoom.attributedText = privateNote.attributedText
        privateNoteRoom.numberOfLines = 0
        timer.label = Strings.PrivateTasks.selfDestruct
        timer.title = Strings.PrivateTasks.timer(selfDestruct)
        timer.menu = timerMenu()
        timer.accessibilityIdentifier = "new-work-self-destruct"
        timer.isHidden = true
        art.accessibilityIdentifier = "new-work-art"
        art.isHidden = true
        addSubview(art)
        field.addSubview(name)
        switch mode {
        case .work:
            kind.selectedSegmentIndex = 0
            kind.isHidden = !offersBot
            name.attributedPlaceholder = Self.placeholder(Strings.newWorkName)
            name.autocapitalizationType = .sentences
            for view in [kind, field, note, timer, privateNote] { addSubview(view) }
            showNote()
            showArt(.magicWand)
        case .session:
            kind.accessibilityLabel = Strings.Home.composerKindLabel
            kind.removeAllSegments()
            kind.insertSegment(withTitle: Strings.Home.composerKind(.session), at: 0, animated: false)
            kind.selectedSegmentIndex = 0
            kind.isHidden = true
            name.attributedPlaceholder = Self.placeholder(NewSessionChoices.botNamePlaceholder)
            name.autocapitalizationType = .words
            field.isHidden = true
            note.text = Self.note(.session)
            note.accessibilityIdentifier = "new-work-note"
            machine.label = Strings.Home.machineTitle
            folder.label = Strings.Home.projectTitle
            harness.label = Strings.Home.harnessTitle
            let font = Fonts.ui(.regular, size: 16)
            let widest = [machine, folder, harness].map { (($0.label ?? "") as NSString).size(withAttributes: [.font: font]).width }.max() ?? 0
            for row in [machine, folder, harness] { row.labelWidth = widest }
            // A path is cut from its start, so its folder shows (Kirill).
            folder.pickBreakMode = .byTruncatingHead
            machine.accessibilityIdentifier = "new-work-machine"
            folder.accessibilityIdentifier = "new-work-folder"
            harness.accessibilityIdentifier = "new-work-harness"
            machine.isHidden = true
            field.layer.borderColor = UIColor(Palette.textDestructive).cgColor
            for view in [kind, machine, folder, harness, field, note] { addSubview(view) }
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    private static func placeholder(_ text: String, color: UIColor = UIColor(Palette.inputPlaceholder)) -> NSAttributedString {
        NSAttributedString(string: text, attributes: [
            .font: Fonts.ui(.regular, size: 16),
            .foregroundColor: color,
        ])
    }

    /// `.session`'s rows, top to bottom, as the kind lays them out.
    private var sessionRows: [UIView] {
        [machine, folder, harness].filter { !$0.isHidden } + (sessionKind == .bot ? [field] : [])
    }

    /// `.session`: the kind is a choice, and holds still as it changes.
    private var holdsKind: Bool { mode == .session && !kind.isHidden }

    /// `.work`: a bot's note, laid out for either kind, so Task | Bot moves
    /// nothing; a task's stands in the name's place, over that room.
    private let botNoteRoom = UILabel()
    private let taskNoteRoom = UILabel()
    /// A private task's words, under the timer: laid out for every kind,
    /// so Shared | Private moves nothing either.
    private let privateNoteRoom = UILabel()
    private var measuredRoom: Measurable { noteRoom([botNoteRoom, privateNoteRoom]) }
    /// Short of room, only what this screen can show has any.
    private var shortRoom: Measurable { noteRoom((offersBot ? [botNoteRoom] : []) + (offersPrivate || isPrivate ? [privateNoteRoom] : [])) }

    /// The tallest of `notes` under the row, or a task's in the row's place.
    private func noteRoom(_ notes: [UILabel]) -> Measurable {
        let notes = notes.map(Self.measured), task = Self.measured(taskNoteRoom)
        return Measurable { width in
            let task = task.size(fitting: width).height - NewWorkLayout.Metrics.rowHeight - NewWorkLayout.Metrics.rowsToNote
            return CGSize(width: width, height: max(0, task, notes.map { $0.size(fitting: width).height }.max() ?? 0))
        }
    }

    /// `.work`: Shared | Private is in the bar.
    var offersPrivate = false {
        didSet { if offersPrivate != oldValue { superview?.setNeedsLayout() } }
    }

    /// "Create a private thread" over what that means, centred.
    private static var privateText: NSAttributedString {
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = .center
        paragraph.paragraphSpacing = 4
        let text = NSMutableAttributedString(string: Strings.PrivateTasks.title + "\n", attributes: [
            .font: Fonts.ui(.semiBold, size: 15),
            .foregroundColor: UIColor(Palette.text),
            .paragraphStyle: paragraph,
        ])
        text.append(NSAttributedString(string: Strings.PrivateTasks.lede, attributes: [
            .font: Fonts.ui(.regular, size: 13),
            .foregroundColor: UIColor(Palette.textSecondary),
            .paragraphStyle: paragraph,
        ]))
        return text
    }

    private static func measured(_ label: UILabel) -> Measurable {
        Measurable { width in
            let size = label.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude))
            return CGSize(width: ceil(size.width), height: ceil(size.height))
        }
    }

    /// Laid out between `top` and `bottom` in its superview, which it
    /// fills across; it places itself.
    func layout(width: CGFloat, sides: LayoutInsets = .zero, top: CGFloat, bottom: CGFloat) -> NewWorkLayout {
        switch mode {
        case .work:
            return NewWorkLayout(
                width: width, sides: sides, top: top, bottom: bottom,
                // A task lays out a bot's name and note's room too.
                kindHeight: offersBot ? kind.intrinsicContentSize.height : nil, rows: 1,
                note: measuredRoom, shortNote: shortRoom, art: artScene != nil
            )
        case .session:
            return NewWorkLayout(
                width: width, sides: sides, top: top, bottom: bottom,
                kindHeight: kind.isHidden ? nil : kind.intrinsicContentSize.height,
                givingWay: sessionRows.count,
                note: sessionNoteRoom, art: artScene != nil,
                reserveArt: holdsKind, reserveRows: holdsKind ? 3 : 0
            )
        }
    }

    func place(_ layout: NewWorkLayout) {
        frame = layout.block
        art.isHidden = artScene == nil || layout.art == nil
        if let frame = layout.art { art.frame = frame }
        if let frame = layout.kind { kind.frame = frame }
        // A note that gave way has no place: none, rather than its last.
        note.frame = layout.note ?? .zero
        switch mode {
        case .work:
            kind.alpha = layout.kind == nil ? 0 : 1
            let row = layout.rows.first
            for view in [field, timer] {
                view.alpha = row == nil ? 0 : 1
                if let row { view.frame = row }
            }
            privateNote.alpha = layout.showsNote ? 1 : 0
            if let room = layout.note {
                privateNote.frame = CGRect(x: room.minX, y: room.minY, width: room.width, height: Self.measured(privateNote).size(fitting: room.width).height)
            }
            note.alpha = layout.showsNote ? 1 : 0
            // A task's note, in the name's place.
            if field.isHidden {
                let words = layout.words(Self.measured(note).size(fitting: layout.block.width).height)
                note.alpha = words == nil ? 0 : 1
                if let words { note.frame = words }
            }
        case .session:
            for (row, frame) in zip(sessionRows, layout.rows) { row.frame = frame }
            // At the top of the longest kind's room.
            if let room = layout.note {
                note.frame = CGRect(x: room.minX, y: room.minY, width: room.width, height: Self.measured(note).size(fitting: room.width).height)
            }
            // Covered by the rows as they rise to the kind (`NewWorkLayout`).
            note.alpha = layout.noteAlpha
        }
        name.frame = field.bounds.insetBy(dx: 16, dy: 0)
    }

    /// Only the controls take touches: a drag anywhere else is the
    /// transcript's, which takes the keyboard down.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        let controls: [UIView] = mode == .work ? [art, kind, field, timer] : [art, kind, machine, folder, harness, field]
        return controls.contains { !$0.isHidden && $0.alpha > 0.01 && $0.frame.insetBy(dx: -8, dy: -8).contains(point) }
    }

    /// Made, or on its way: nothing here changes it now.
    var isLocked = false {
        didSet {
            kind.isEnabled = !isLocked
            name.isEnabled = !isLocked
            timer.isEnabled = !isLocked
            machine.isEnabled = !isLocked
            folder.isEnabled = !isLocked
            harness.isEnabled = !isLocked
        }
    }

    /// The first message is in: the panel fades, and the conversation is
    /// an ordinary one.
    func dismiss() {
        isLocked = true
        UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
            self.alpha = 0
        } completion: { _ in
            self.isHidden = true
        }
    }

    /// `.work`: a bot's name and what a bot is; a task says what a task is
    /// in the name's place, keeping a bot's room.
    private func showNote() {
        let bot = kind.selectedSegmentIndex == 1
        let text = bot ? Strings.newWorkBotNote : Strings.newWorkTaskNote
        if note.text != text { note.text = text }
        // Private: the timer and its words, in the task's note's place.
        let secret = !bot && isPrivate
        note.isHidden = secret
        timer.isHidden = !secret
        privateNote.isHidden = !secret
        guard field.isHidden == bot else { return }
        field.isHidden = !bot
        if !bot, name.isFirstResponder { onReturn?() }
        superview?.setNeedsLayout()
    }

    /// `.session`: what the kind is.
    private static func note(_ kind: HomeDockKind) -> String {
        switch kind {
        case .session: Strings.Home.sessionNote
        case .bot: Strings.newWorkBotNote
        case .task: Strings.newWorkTaskNote
        }
    }

    /// `.session`: the note's room, the longest of the kinds shown, so
    /// switching kinds keeps it.
    private var sessionNoteRoom: Measurable {
        let rooms = sessionKinds.map { kind in
            let label = UILabel()
            label.font = note.font
            label.numberOfLines = 0
            label.text = Self.note(kind)
            return Self.measured(label)
        }
        return Measurable { width in
            rooms.map { $0.size(fitting: width) }.max { $0.height < $1.height } ?? .zero
        }
    }

    private static func art(_ kind: HomeDockKind) -> StateScene? {
        switch kind {
        case .session: nil
        case .bot: .robot
        case .task: .magicWand
        }
    }

    /// The kind's picture, at rest: it plays only when tapped.
    private func showArt(_ scene: StateScene?) {
        guard scene != artScene else { return }
        artScene = scene
        superview?.setNeedsLayout()
        guard let scene else {
            art.isHidden = true
            return
        }
        art.isHidden = false
        art.scene = scene
    }

    @objc private func kindChanged() {
        Haptics.play(.pick)
        switch mode {
        case .work:
            showNote()
            showArt(kind.selectedSegmentIndex == 1 ? .robot : workArt)
            onChange?(choice)
        case .session:
            guard sessionKinds.indices.contains(kind.selectedSegmentIndex) else { return }
            onSessionKind?(sessionKinds[kind.selectedSegmentIndex])
        }
    }

    @objc private func nameChanged() {
        switch mode {
        case .work:
            onChange?(choice)
        case .session:
            validation = nil
            guard let kept = onBotName?(name.text ?? ""), kept != name.text else { return }
            name.text = kept
        }
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        onReturn?()
        return false
    }
}

/// One of `.session`'s rows: an icon, what it picks, what is chosen, and
/// the menu that chooses it, on the name field's ground: with a
/// `labelWidth`, two columns from its start (`NewWorkRowColumns`), else
/// centred. The computer's row
/// also says whether it answers, in a small chip on its top-right corner
/// (`NewWorkStatusLayout`): laid over the row, it takes no part in its
/// layout, so the icon and the name sit as in any row and a status
/// coming, going or changing moves nothing.
final class NewWorkMenuRow: UIButton {
    let showsStatus: Bool
    private let chip = UIView()
    private let statusLabel = UILabel()
    private let iconView = UIImageView()
    private let labelView = UILabel()
    private let valueView = UILabel()

    /// Two columns, the label's as wide as `labelWidth` (the widest
    /// label's) and the glyph; nil, centred.
    var labelWidth: CGFloat? {
        didSet {
            for view in [iconView, labelView, valueView] { view.isHidden = labelWidth == nil }
            showTitle()
            setNeedsLayout()
        }
    }

    /// How the pick is cut, in two columns: at its end, or a path from its start.
    var pickBreakMode: NSLineBreakMode {
        get { valueView.lineBreakMode }
        set { valueView.lineBreakMode = newValue }
    }

    /// The glyph and the pick in two columns, for tests.
    var glyphView: UIImageView { iconView }
    var pickLabel: UILabel { valueView }

    init(icon: Icon, showsStatus: Bool = false) {
        self.showsStatus = showsStatus
        super.init(frame: .zero)
        var configuration = UIButton.Configuration.plain()
        configuration.image = .icon(icon, size: 16)
        configuration.imagePadding = 8
        configuration.baseForegroundColor = UIColor(Palette.inputText)
        configuration.titleLineBreakMode = .byTruncatingMiddle
        configuration.background.backgroundColor = UIColor(Palette.inputBackground)
        configuration.cornerStyle = .capsule
        configuration.contentInsets = NSDirectionalEdgeInsets(top: 0, leading: 16, bottom: 0, trailing: 16)
        configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = Fonts.ui(.regular, size: 16)
            return attributes
        }
        self.configuration = configuration
        showsMenuAsPrimaryAction = true
        self.icon = icon
        iconView.image = .icon(icon, size: 16)
        iconView.tintColor = UIColor(Palette.inputText)
        iconView.contentMode = .center
        labelView.font = Fonts.ui(.regular, size: 16)
        labelView.textColor = UIColor(Palette.textSecondary)
        valueView.font = Fonts.ui(.regular, size: 16)
        valueView.textColor = UIColor(Palette.inputText)
        valueView.lineBreakMode = .byTruncatingTail
        for view in [iconView, labelView, valueView] {
            view.isUserInteractionEnabled = false
            view.isHidden = true
            addSubview(view)
        }
        if showsStatus {
            chip.backgroundColor = UIColor(Palette.surface)
            chip.layer.cornerRadius = NewWorkStatusLayout.height / 2
            chip.layer.cornerCurve = .continuous
            chip.layer.borderWidth = 1
            chip.layer.borderColor = UIColor(Palette.legacyDivider).cgColor
            chip.isUserInteractionEnabled = false
            chip.isHidden = true
            chip.accessibilityIdentifier = "new-work-machine-status"
            statusLabel.font = Fonts.ui(.medium, size: NewWorkStatusLayout.fontSize)
            statusLabel.lineBreakMode = .byTruncatingTail
            chip.addSubview(statusLabel)
            addSubview(chip)
        }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    var title: String = "" {
        didSet {
            guard title != oldValue else { return }
            showTitle()
            updateAccessibility()
        }
    }

    /// What the row picks ("Machine", "Folder", "Harness"), in the
    /// secondary colour before the pick; nil for the pick alone.
    var label: String? {
        didSet {
            guard label != oldValue else { return }
            showTitle()
            updateAccessibility()
        }
    }

    private func showTitle() {
        if labelWidth != nil {
            configuration?.image = nil
            configuration?.attributedTitle = nil
            configuration?.title = nil
            labelView.text = label
            valueView.text = title
            return
        }
        guard let label else {
            configuration?.attributedTitle = nil
            configuration?.title = title
            return
        }
        var text = AttributedString(label + "  ")
        text.foregroundColor = UIColor(Palette.textSecondary)
        var pick = AttributedString(title)
        pick.foregroundColor = UIColor(Palette.inputText)
        configuration?.attributedTitle = text + pick
    }

    var icon: Icon? {
        didSet {
            guard let icon, icon != oldValue else { return }
            iconView.image = .icon(icon, size: 16)
            if labelWidth == nil { configuration?.image = .icon(icon, size: 16) }
        }
    }

    /// The computer's row: "● Online", or a warning ("● Offline · 2h",
    /// "● Happy Agent offline") in its colour, "● …" while the computers are
    /// still arriving; nil for no chip.
    var status: (text: String, color: UIColor)? {
        didSet {
            guard showsStatus, status?.text != oldValue?.text || status?.color != oldValue?.color else { return }
            statusLabel.text = status?.text
            statusLabel.textColor = status?.color
            chip.isHidden = status == nil
            setNeedsLayout()
            updateAccessibility()
        }
    }

    /// The chip's text, for tests.
    var statusText: String? { statusLabel.text }
    /// Where the chip is, in the row, for tests.
    var statusFrame: CGRect { chip.frame }

    override func layoutSubviews() {
        super.layoutSubviews()
        if let labelWidth {
            let frames = NewWorkRowColumns(size: bounds.size, labelWidth: labelWidth, lineHeight: valueView.font.lineHeight)
            iconView.frame = frames.icon
            labelView.frame = frames.label
            valueView.frame = frames.value
        }
        guard showsStatus else { return }
        let text = statusLabel.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: NewWorkStatusLayout.height))
        chip.frame = NewWorkStatusLayout.chip(rowWidth: bounds.width, textWidth: text.width)
        statusLabel.frame = chip.bounds.insetBy(dx: NewWorkStatusLayout.padding, dy: 0)
        bringSubviewToFront(chip)
    }

    override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        chip.layer.borderColor = UIColor(Palette.legacyDivider).resolvedColor(with: traitCollection).cgColor
    }

    private func updateAccessibility() {
        if let label { accessibilityLabel = label }
        accessibilityValue = [title, status?.text].compactMap { $0 }.joined(separator: ", ")
    }
}
#endif
