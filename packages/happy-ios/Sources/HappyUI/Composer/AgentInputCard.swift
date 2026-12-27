#if canImport(UIKit)
import AVFoundation
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

// The compact mobile composer's card, as one reusable view: the attachment
// strip, the growing text input, and the action row
//
//     [+] [ permission ········· model · effort ] [send/stop]
//
// It is AgentInput.tsx's `mobileUnifiedPanel`, which HomeDock.tsx's focused
// composer shares metric for metric (agentInputLayout.ts). The chat's
// composer is one client (`SessionComposerView`); the home dock and the
// new-session screen are others.
//
// The card is configured by a value (`AgentInputCardConfiguration`): which
// chips, which menus, which primary action. It owns the text; everything it
// does is reported to its delegate, which decides what a press means.
// `AgentInputCardLayout` places every subview. The chat's composer in a
// window wider than 700 points makes it the flat panel instead
// (`desktop`, AgentInputDesktopControls.swift), keeping the text view.
//
// Under `FollowsTextSize` (the chat's composer and Home's dock set it)
// its text is drawn at the person's text size as React Native scales it,
// and measured as drawn: the input, its placeholder and line, the
// chips and the "·". Icons, paddings, the 40 and 42 rows, the 44 minimum
// and the 120 cap stay.

/// A chip in the action row.
public enum AgentInputChip: Sendable {
    case permission
    case model
    case effort
}

/// A control in the action row that can refuse a press
/// (`refusesControls`).
public enum AgentInputControl: Sendable {
    case add
    case permission
    case model
    case effort
    /// The compact card's options button, which holds the chips.
    case options

    init(_ chip: AgentInputChip) {
        switch chip {
        case .permission: self = .permission
        case .model: self = .model
        case .effort: self = .effort
        }
    }
}

/// How the round button is painted.
public enum AgentInputPrimaryStyle: Sendable {
    /// AgentInput.tsx's chat composer: send and stop on `surfaceHighest`,
    /// idle grey. (AgentInput.tsx paints stop black, or #F5F5F5 in dark;
    /// here stop keeps send's button so only the glyph changes.)
    case standard
    /// HomeDock.tsx's focused composer: send and stop share the solid fill
    /// (`sendButtonActive`) with `primaryActionIconColor`; idle is
    /// `surfaceHighest` with a `textSecondary` arrow (Ionicons); busy is a
    /// `textSecondary` spinner on the unfilled button.
    case newSession
}

/// A native menu a chip opens (NativeSettingsMenu.ios.tsx): sections of
/// checkable rows, drawn in the order given.
public struct AgentInputMenu: Equatable, Sendable {
    public struct Option: Equatable, Sendable {
        public var key: String
        public var label: String
        public var isDisabled: Bool
        /// Grey lines under the label.
        public var subtitle: String?
        /// Checked whatever `selectedKey` says.
        public var isChecked: Bool
        /// Non-empty: the row opens these over the menu instead of
        /// picking (a submenu, stacked over its parent).
        public var children: [Section]

        public init(key: String, label: String, isDisabled: Bool = false, subtitle: String? = nil, isChecked: Bool = false, children: [Section] = []) {
            self.key = key
            self.label = label
            self.isDisabled = isDisabled
            self.subtitle = subtitle
            self.isChecked = isChecked
            self.children = children
        }
    }

    public struct Section: Equatable, Sendable {
        /// The heading above the rows; nil for none.
        public var title: String?
        public var options: [Option]

        public init(title: String? = nil, options: [Option]) {
            self.title = title
            self.options = options
        }
    }

    public var sections: [Section]
    /// The checked row.
    public var selectedKey: String?

    public init(sections: [Section], selectedKey: String?) {
        self.sections = sections
        self.selectedKey = selectedKey
    }
}

extension UIMenu {
    /// `model` as a native menu: each section inline under its heading, a
    /// row with children a submenu stacked over its parent; a pick is its key.
    @MainActor
    convenience init(_ model: AgentInputMenu, onSelect: @escaping (String) -> Void) {
        func elements(_ sections: [AgentInputMenu.Section]) -> [UIMenuElement] {
            let menus: [UIMenuElement] = sections.map { section in
                UIMenu(title: section.title ?? "", options: .displayInline, children: section.options.map { option in
                    if !option.children.isEmpty {
                        let menu = UIMenu(title: option.label, identifier: UIMenu.Identifier(option.key), children: elements(option.children))
                        menu.subtitle = option.subtitle
                        return menu
                    }
                    let action = UIAction(
                        title: option.label,
                        attributes: option.isDisabled ? .disabled : [],
                        state: option.isChecked || option.key == model.selectedKey ? .on : .off
                    ) { _ in onSelect(option.key) }
                    action.subtitle = option.subtitle
                    action.accessibilityIdentifier = option.key
                    return action
                })
            }
            if menus.count == 1, let only = menus.first as? UIMenu, only.title.isEmpty { return only.children }
            return menus
        }
        self.init(children: elements(model.sections))
    }

    /// This menu's submenu that is `visible`'s new version (by identifier),
    /// else this menu: what an open menu shows when it is replaced.
    @MainActor
    func replacing(_ visible: UIMenu) -> UIMenu {
        func find(_ menu: UIMenu) -> UIMenu? {
            if menu.identifier == visible.identifier { return menu }
            for case let child as UIMenu in menu.children {
                if let found = find(child) { return found }
            }
            return nil
        }
        return find(self) ?? self
    }
}

/// One chip: what it shows and the menu it opens.
public struct AgentInputChipConfiguration: Equatable, Sendable {
    public enum Content: Equatable, Sendable {
        case label(String)
        /// A glyph at `AgentInputCardLayout.Metrics.permissionIconSize`
        /// (the permission chip's `shield-outline` when the mode has no name).
        case icon(Icon)
    }

    public var content: Content
    public var accessibilityLabel: String
    /// Nil draws a chip that does nothing, dimmed to 0.58 (a model chip with
    /// no models to pick).
    public var menu: AgentInputMenu?
    /// The chip opens its owner's own picker instead of a menu: a press is
    /// `agentInputCard(_:didPress:)`, and `menu` is not drawn.
    public var opensPicker: Bool
    /// A usage ring before the label (`ChipRingLayout`): what is left of the
    /// window the selected account warns about. Nil draws none.
    public var ring: Ring?

    public struct Ring: Equatable, Sendable {
        public var left: Int
        public var tone: AccountUsage.Tone

        public init(left: Int, tone: AccountUsage.Tone) {
            self.left = left
            self.tone = tone
        }
    }

    public init(content: Content, accessibilityLabel: String, menu: AgentInputMenu?, opensPicker: Bool = false, ring: Ring? = nil) {
        self.content = content
        self.accessibilityLabel = accessibilityLabel
        self.menu = menu
        self.opensPicker = opensPicker
        self.ring = ring
    }
}

/// A picture waiting to be sent, as the strip shows it.
public struct AgentInputAttachmentPreview: Equatable, Sendable {
    public var id: String
    /// A local image file.
    public var fileURL: URL
    public var name: String?
    public var mimeType: String?
    /// It is a video, whatever `fileURL` is while it is being read.
    public var isVideo: Bool
    /// A video's length in seconds when it is known; else its file says.
    public var duration: TimeInterval?
    /// Still being read: `fileURL` is its thumbnail, under a turning ring.
    public var preparing: Bool
    /// A staged file that is now in the outbox, still shown while uploading.
    public var uploadProgress: Double?
    public var canRemove: Bool

    public init(id: String, fileURL: URL, name: String? = nil, mimeType: String? = nil,
                isVideo: Bool? = nil, duration: TimeInterval? = nil, preparing: Bool = false,
                uploadProgress: Double? = nil, canRemove: Bool = true) {
        self.id = id
        self.fileURL = fileURL
        self.name = name
        self.mimeType = mimeType
        self.isVideo = isVideo ?? (mimeType?.hasPrefix("video/") == true)
        self.duration = duration
        self.preparing = preparing
        self.uploadProgress = uploadProgress
        self.canRemove = canRemove
    }
}

/// Everything about the card that is not the text.
public struct AgentInputCardConfiguration: Equatable, Sendable {
    public var placeholder: String
    /// False keeps the card on screen but out of reach: no caret, no
    /// keyboard, the text at 0.58.
    public var isEditable: Bool
    /// The leading add button (`onPickImages`).
    public var showsAdd: Bool
    /// Overrides "Add photo" for VoiceOver ("Add image" on home).
    public var addAccessibilityLabel: String?
    public var attachments: [AgentInputAttachmentPreview]
    /// Nil hides the chip. The model chip shows whenever it is set; the
    /// separator and the effort chip go together.
    public var permission: AgentInputChipConfiguration?
    public var model: AgentInputChipConfiguration?
    public var effort: AgentInputChipConfiguration?
    public var primaryAction: AgentInputPrimaryAction
    /// The microphone stays under Send for a hold to go on with the text
    /// already written, or to say an attachment's caption; a tap still
    /// sends. Off, as in a channel, Send has none. Whether the hold may
    /// record is `RecordButton.canRecord`'s to say; refused, it does
    /// nothing, and never sends.
    public var resumesDictation: Bool
    /// A spinner instead of the glyph (`isAborting`).
    public var isPrimaryBusy: Bool
    /// Overrides "Send" / "Stop" for VoiceOver ("Create bot" on home).
    public var primaryAccessibilityLabel: String?
    /// `minHeight` for the input container; nil keeps 44.
    public var inputMinHeight: CGFloat?
    public var autocapitalization: UITextAutocapitalizationType
    /// The keyboard's return key ("done" for a bot's name on home).
    public var returnKey: UIReturnKeyType
    public var primaryStyle: AgentInputPrimaryStyle
    /// While true, add and the chips refuse presses: the pressed one shakes
    /// and the delegate hears `agentInputCardDidRefuse`. The primary button
    /// is unaffected (HomeDock's `RefusableControl` while a session starts).
    public var refusesControls: Bool
    /// AgentInput.tsx `zenMode` (the tablet shell's zen control): the add
    /// button and the chips go; the text, any picked pictures and the
    /// round button stay.
    public var zenMode: Bool
    /// The flat panel and its `desktopActionControls`, AgentInput.tsx in a
    /// window wider than 700 points; nil is the compact card. The chips and
    /// the primary action are then unused, `showsAdd` is the image button,
    /// and `refusesControls` is not consulted (only Home's dock refuses,
    /// and it has no panel).
    public var desktop: AgentInputDesktopConfiguration?
    /// The full-screen editor's button at the text's top right, once the
    /// text is past the lines the card shows; the delegate hears
    /// `agentInputCardDidPressExpand`. The compact card only.
    public var showsExpand: Bool
    /// The text in the action row and the chips behind an options button,
    /// for a screen too short for the card (`AgentInputCardLayout`'s
    /// `compact`). Its owner decides from `restingHeight(fitting:)`. The
    /// flat panel ignores it.
    public var compact: Bool
    /// The lines the compact card shows before its text scrolls.
    public var compactLines: Int
    /// The person may switch between the full card and the compact one
    /// (an iPad, an iPhone Duo): the full card's collapse button, and on
    /// the compact card a row in the options menu. The delegate hears
    /// `agentInputCardDidToggleRow`; its owner sets `compact`.
    public var offersRowToggle: Bool
    /// The smiley in the row before send, which opens the emoji and stickers
    /// panel; the delegate hears `agentInputCardDidPressEmoji`. Not on the
    /// flat panel.
    public var showsEmoji: Bool
    /// That panel is up: the smiley is a keyboard, which brings the
    /// system's back.
    public var emojiPanelUp: Bool

    public init(
        placeholder: String,
        isEditable: Bool = true,
        showsAdd: Bool = false,
        addAccessibilityLabel: String? = nil,
        attachments: [AgentInputAttachmentPreview] = [],
        permission: AgentInputChipConfiguration? = nil,
        model: AgentInputChipConfiguration? = nil,
        effort: AgentInputChipConfiguration? = nil,
        primaryAction: AgentInputPrimaryAction = .idle,
        resumesDictation: Bool = false,
        isPrimaryBusy: Bool = false,
        primaryAccessibilityLabel: String? = nil,
        inputMinHeight: CGFloat? = nil,
        autocapitalization: UITextAutocapitalizationType = .sentences,
        returnKey: UIReturnKeyType = .default,
        primaryStyle: AgentInputPrimaryStyle = .standard,
        refusesControls: Bool = false,
        zenMode: Bool = false,
        desktop: AgentInputDesktopConfiguration? = nil,
        showsExpand: Bool = false,
        compact: Bool = false,
        compactLines: Int = 2,
        offersRowToggle: Bool = false,
        showsEmoji: Bool = false,
        emojiPanelUp: Bool = false
    ) {
        self.placeholder = placeholder
        self.isEditable = isEditable
        self.showsAdd = showsAdd
        self.addAccessibilityLabel = addAccessibilityLabel
        self.attachments = attachments
        self.permission = permission
        self.model = model
        self.effort = effort
        self.primaryAction = primaryAction
        self.resumesDictation = resumesDictation
        self.isPrimaryBusy = isPrimaryBusy
        self.primaryAccessibilityLabel = primaryAccessibilityLabel
        self.inputMinHeight = inputMinHeight
        self.autocapitalization = autocapitalization
        self.returnKey = returnKey
        self.primaryStyle = primaryStyle
        self.refusesControls = refusesControls
        self.zenMode = zenMode
        self.desktop = desktop
        self.showsExpand = showsExpand
        self.compact = compact
        self.compactLines = compactLines
        self.offersRowToggle = offersRowToggle
        self.showsEmoji = showsEmoji
        self.emojiPanelUp = emojiPanelUp
    }
}

/// What the card reports. Every method has an empty default.
@MainActor
public protocol AgentInputCardDelegate: AnyObject {
    /// The text changed (typed, pasted or dictated).
    func agentInputCardDidChangeText(_ card: AgentInputCardView)
    /// The caret or selection moved without the text changing.
    func agentInputCardDidChangeSelection(_ card: AgentInputCardView)
    func agentInputCardDidChangeFocus(_ card: AgentInputCardView)
    /// `height(fitting:)` changed; lay the card out again (inside an
    /// animation block to animate it).
    func agentInputCardDidInvalidateHeight(_ card: AgentInputCardView)
    /// The round button. What it means depends on the live text: read
    /// `card.text`, not the configuration, which may lag a fast tap.
    func agentInputCardDidPressPrimary(_ card: AgentInputCardView)
    /// The flat panel's send, which is only send.
    func agentInputCardDidPressSend(_ card: AgentInputCardView)
    /// The flat panel's stop.
    func agentInputCardDidPressStop(_ card: AgentInputCardView)
    /// The add button, or the flat panel's image button.
    func agentInputCardDidPressAdd(_ card: AgentInputCardView)
    func agentInputCard(_ card: AgentInputCardView, didRemoveAttachment id: String)
    func agentInputCard(_ card: AgentInputCardView, didSelect key: String, in chip: AgentInputChip)
    /// A chip that `opensPicker` was pressed.
    func agentInputCard(_ card: AgentInputCardView, didPress chip: AgentInputChip)
    /// A chip's menu opened.
    func agentInputCard(_ card: AgentInputCardView, didOpenMenuIn chip: AgentInputChip)
    /// Return was typed. False swallows the newline (an autocomplete pick).
    func agentInputCardShouldInsertNewline(_ card: AgentInputCardView) -> Bool
    /// A hardware keyboard's Tab was typed. False swallows the tab (an
    /// autocomplete pick).
    func agentInputCardShouldInsertTab(_ card: AgentInputCardView) -> Bool
    /// A control was pressed while `refusesControls` is on; it has shaken.
    func agentInputCardDidRefuse(_ card: AgentInputCardView, control: AgentInputControl)
    /// The full-screen editor's button (`showsExpand`).
    func agentInputCardDidPressExpand(_ card: AgentInputCardView)
    /// The full card's collapse button, or the compact card's way back
    /// (`offersRowToggle`): the owner flips `compact`.
    func agentInputCardDidToggleRow(_ card: AgentInputCardView)
    /// The smiley (`showsEmoji`).
    func agentInputCardDidPressEmoji(_ card: AgentInputCardView)
}

extension AgentInputCardDelegate {
    public func agentInputCardDidChangeText(_ card: AgentInputCardView) {}
    public func agentInputCardDidChangeSelection(_ card: AgentInputCardView) {}
    public func agentInputCardDidChangeFocus(_ card: AgentInputCardView) {}
    public func agentInputCardDidInvalidateHeight(_ card: AgentInputCardView) {}
    public func agentInputCardDidPressPrimary(_ card: AgentInputCardView) {}
    public func agentInputCardDidPressSend(_ card: AgentInputCardView) {}
    public func agentInputCardDidPressStop(_ card: AgentInputCardView) {}
    public func agentInputCardDidPressAdd(_ card: AgentInputCardView) {}
    public func agentInputCard(_ card: AgentInputCardView, didRemoveAttachment id: String) {}
    public func agentInputCard(_ card: AgentInputCardView, didSelect key: String, in chip: AgentInputChip) {}
    public func agentInputCard(_ card: AgentInputCardView, didPress chip: AgentInputChip) {}
    public func agentInputCard(_ card: AgentInputCardView, didOpenMenuIn chip: AgentInputChip) {}
    public func agentInputCardShouldInsertNewline(_ card: AgentInputCardView) -> Bool { true }
    public func agentInputCardShouldInsertTab(_ card: AgentInputCardView) -> Bool { true }
    public func agentInputCardDidRefuse(_ card: AgentInputCardView, control: AgentInputControl) {}
    public func agentInputCardDidPressExpand(_ card: AgentInputCardView) {}
    public func agentInputCardDidToggleRow(_ card: AgentInputCardView) {}
    public func agentInputCardDidPressEmoji(_ card: AgentInputCardView) {}
}

/// The card. Give it a frame from `height(fitting:)`; it lays itself out.
public final class AgentInputCardView: UIView {
    public weak var delegate: (any AgentInputCardDelegate)?

    public var configuration: AgentInputCardConfiguration {
        didSet {
            guard configuration != oldValue else { return }
            apply(previous: oldValue)
        }
    }

    public let metrics: MobileComposerMetrics

    /// The text view, for owners that need it (input accessories, first
    /// responder chains). Don't set its delegate.
    ///
    /// TextKit 2, as RN's `RCTUITextView` is, in the frame Fabric would give
    /// it: the TextKit 1 height `ComposerTextMeasure` measures off the main
    /// thread. TextKit 2 lays a fractional line height (a scaled 22pt line)
    /// out a little shorter, more so each line, so the text sits inside its
    /// frame as it does in RN. UIKit gives a TextKit 2 view Writing Tools'
    /// inline experience and a TextKit 1 view only its panel. Never ask it
    /// for its `layoutManager`: that turns it into TextKit 1 for good.
    public let textView = AgentInputTextView(usingTextLayoutManager: true)

    private let surface = UIView()
    private let material = PartialBlurView(fraction: ComposerShadow.materialFraction)
    private let frosted = UIView()
    /// Liquid glass in place of the frosted material, its shadow and its
    /// rim (`usesGlass`): the agent chat's, over its pages. The tabs' and
    /// the strip's own glass, its corners the card's; under the surface,
    /// not in it, since clipping glass takes its edge away.
    private var glassView: GlassCapsuleView?
    /// What sits on the card (the forms' tray) takes these corners too.
    var shellRadius: CGFloat { metrics.shellRadius }
    /// On glass, the round button a shade off the card rather than white.
    var subtlePrimary = true {
        didSet { primaryButton.inked = usesGlass && subtlePrimary }
    }
    var usesGlass = false {
        didSet {
            guard usesGlass != oldValue else { return }
            surface.layer.cornerRadius = shellRadius
            if usesGlass, glassView == nil {
                let glass = GlassCapsuleView(interactive: false, tinted: false)
                glass.isUserInteractionEnabled = false
                glass.cornerConfiguration = .corners(radius: .fixed(shellRadius))
                insertSubview(glass, belowSubview: surface)
                glassView = glass
            }
            glassView?.isHidden = !usesGlass
            primaryButton.inked = usesGlass && subtlePrimary
            primaryButton.bareRecord = usesGlass
            applyAppearance()
            setNeedsLayout()
        }
    }
    /// The attachment strip and the text, and the action row: each group
    /// fills the card so its children keep card coordinates, and moves as
    /// one for `setReveal`.
    private let inputGroup = PassthroughView()
    private let actionsGroup = PassthroughView()
    private let placeholderLabel = UILabel()
    private let expandButton = ComposerLineIconButton(.expand, size: AgentInputCardLayout.Metrics.expandIconSize)
    private let attachmentStrip = AttachmentStripView()
    private let addButton = ComposerIconButton(icon: .ionicons("add"), size: MobileComposerMetrics.mobile.addIconSize)
    private let emojiButton = ComposerEmojiButton()
    /// The "+", for what it opens to sit over (the iPad's attachment card).
    var addControl: UIView { addButton }
    /// The round send button, for an owner that names it (the "+" menu's caption).
    var primaryControl: UIControl { primaryButton }
    private let actionRowBackground = UIControl()
    private let middle = PassthroughView()
    private let permissionChip = ComposerChipButton(chip: .permission)
    private let modelChip = ComposerChipButton(chip: .model)
    private let separator = UILabel()
    private let effortChip = ComposerChipButton(chip: .effort)
    /// The compact card's button for the chips.
    private let optionsButton = ComposerOptionsButton()
    /// The full card's button that makes it one row (`offersRowToggle`).
    private let collapseButton = ComposerIconButton(icon: .ionicons("chevron-collapse"), size: AgentInputCardLayout.Metrics.expandIconSize)
    private var menuPresenter: ComposerMenuPresenter?
    private let primaryHost = PassthroughView()
    private let primaryButton = ComposerPrimaryButton()
    /// The microphone in send's place while there is nothing to send
    /// (`.record`): the owner's `RecordButton`, the one home's toolbar has
    /// too. It is only a glyph, over send's own fill, so send's arrow and
    /// it morph into each other in place.
    var recordButton: RecordButton? {
        didSet {
            guard recordButton !== oldValue else { return }
            oldValue?.removeFromSuperview()
            if let recordButton {
                primaryHost.addSubview(recordButton)
                recordButton.bounds = primaryHost.bounds
                recordButton.center = CGPoint(x: primaryHost.bounds.midX, y: primaryHost.bounds.midY)
            }
            showsRecord = nil
            recordButton?.onTap = { [weak self] in self?.primaryTapped() }
            recordButton?.onPressed = { [weak self] pressed in self?.primaryButton.isHighlighted = pressed }
            updateRecord(animated: false)
        }
    }
    private var showsRecord: Bool?

    /// The action row, add to the microphone, in the card's space: the
    /// recording bar stretches out of the microphone across it, under the
    /// text, which stays in sight.
    var actionRowFrame: CGRect {
        desktopLayout(width: bounds.width)?.actionRow ?? layout(width: bounds.width).actionRow
    }

    /// The recording is over: send takes the microphone's place if the
    /// words it left are to be sent, as typing them would have.
    func recordEnded() {
        configurePrimary()
        updateRecord(animated: window != nil)
    }

    /// The round button as the configuration says, except while the
    /// microphone records or waits for its words: then it is the
    /// microphone's fill only, never Stop under the spinner (a recording
    /// held from Stop while the agent works).
    private func configurePrimary() {
        let config = configuration
        primaryButton.configure(
            action: recordButton?.isRecording == true ? .record : config.primaryAction,
            style: config.primaryStyle,
            busy: config.isPrimaryBusy,
            accessibilityLabel: config.primaryAccessibilityLabel
        )
    }

    /// Dictation writes into the text while the recording circle stands
    /// over send: the text wraps clear of it (`AgentInputCardLayout`'s
    /// `recording`).
    var isDictating = false {
        didSet {
            guard isDictating != oldValue else { return }
            reportHeightChange(animated: window != nil)
            setNeedsLayout()
        }
    }
    private var installedDesktopControls: AgentInputDesktopControlsView?
    /// A phone's compact card never mounts the hidden desktop button tree.
    /// Keep it after the first wide layout so resizing preserves its controls.
    private var desktopControls: AgentInputDesktopControlsView {
        if let installedDesktopControls { return installedDesktopControls }
        let controls = AgentInputDesktopControlsView()
        controls.onOpenSettings = { [weak self] in self?.showMenu(chip: nil) }
        controls.onSelect = { [weak self] key, chip in
            guard let self else { return }
            self.delegate?.agentInputCard(self, didSelect: key, in: chip)
        }
        controls.onStop = { [weak self] in
            guard let self else { return }
            self.delegate?.agentInputCardDidPressStop(self)
        }
        controls.onImage = { [weak self] in
            guard let self else { return }
            self.delegate?.agentInputCardDidPressAdd(self)
        }
        controls.onSend = { [weak self] in
            guard let self else { return }
            self.delegate?.agentInputCardDidPressSend(self)
        }
        installedDesktopControls = controls
        actionsGroup.addSubview(controls)
        return controls
    }
    private var primaryFlash: CGFloat = 0
    /// The text, kept off the main thread from the storage's edits, so a
    /// measurement or the draft gets it without a copy on main.
    private let textMirror = ComposerTextMirror()
    /// The text's heights, measured off the main thread.
    private var textHeights = ComposerTextHeights()
    private var measuring: Task<Void, Never>?
    /// Moves on every change to the text, so a measured height is checked
    /// without reading the text, however long it is.
    private var textRevision = 0
    /// Moves when the text is replaced (`setText`) rather than typed.
    private var textGeneration = 0
    /// A text set not to animate its height, until its own measurement
    /// lands or the person edits it.
    private var quietGrowth: ComposerTextHeights.QuietGrowth?
    /// Where dictation's dimmed tail starts, while there is one
    /// (`setDictatedText`).
    private var dimmedFrom: Int?
    /// The text was edited while some of it was dimmed: the dimmed letters
    /// may be anywhere now, and what was typed beside them dimmed too.
    private var dimsMoved = false
    /// What edits in the text view itself replaced since the text last
    /// changed, in the text as it was then, and the length now in its place
    /// (`takeReplacedRange`).
    private var replacement: (range: NSRange, length: Int)?
    /// The height a `premeasure`d text brought, for `textChanged` to file
    /// under its revision.
    private var premeasured: PremeasuredText?
    /// Someone waiting for the text's measured height (`whenTextMeasured`).
    private var textWait: TextWait?
    private var textWaits = 0

    /// Whether the height change the delegate is hearing about should
    /// animate: only one the text made, and not a text set with
    /// `animatesHeight: false`, whose height may land a moment after it
    /// was set.
    public private(set) var animatesHeightChange = true
    /// The height the owner last laid the card out at, and at what width:
    /// what a change to the text is measured against.
    private var laidOut: (width: CGFloat, height: CGFloat)?
    /// The person's text size, where the card follows it; nil draws the
    /// designed sizes.
    private var textScale: TextScale?

    /// MultiTextInput's 16/22, as drawn here.
    private var inputStyle: TextStyle {
        textScale.map { TextStyles.composerInput.scaled($0) } ?? TextStyles.composerInput
    }

    /// How far apart the text's lines are drawn: TextKit 2 sets them the
    /// style's `baselineOffset` closer than its fixed line height (21.27
    /// for 22), so five lines take a little less than 5 × 22.
    private var drawnLineHeight: CGFloat {
        let style = inputStyle
        guard let lineHeight = style.lineHeight else { return inputLineHeight }
        return lineHeight - (lineHeight - style.font.lineHeight) / 4
    }

    private var chipStyle: TextStyle {
        textScale.map { TextStyles.composerChip.scaled($0) } ?? TextStyles.composerChip
    }

    public init(configuration: AgentInputCardConfiguration, metrics: MobileComposerMetrics = .mobile) {
        self.configuration = configuration
        self.metrics = metrics
        super.init(frame: .zero)

        layer.shadowColor = UIColor(Palette.shadow).cgColor
        surface.clipsToBounds = true
        surface.layer.cornerRadius = shellRadius
        surface.layer.cornerCurve = .continuous
        addSubview(surface)
        material.clipsToBounds = true
        surface.addSubview(material)
        frosted.backgroundColor = UIColor(Palette.composerFrostedOverlay)
        frosted.isUserInteractionEnabled = false
        surface.addSubview(frosted)

        surface.addSubview(inputGroup)
        surface.addSubview(actionsGroup)

        attachmentStrip.onGone = { [weak self] in self?.setNeedsLayout() }
        attachmentStrip.onRemove = { [weak self] id in
            guard let self else { return }
            self.delegate?.agentInputCard(self, didRemoveAttachment: id)
        }
        inputGroup.addSubview(attachmentStrip)

        textView.backgroundColor = .clear
        textView.textContainerInset = UIEdgeInsets(top: metrics.inputPaddingTop, left: 0, bottom: metrics.inputPaddingBottom, right: 0)
        textView.textContainer.lineFragmentPadding = 0
        textView.font = inputStyle.font
        textView.textColor = UIColor(Palette.inputText)
        textView.typingAttributes = inputStyle.attributes(color: UIColor(Palette.inputText))
        textView.isScrollEnabled = false
        textView.autocorrectionType = .yes
        textView.keyboardType = .default
        textView.returnKeyType = .default
        textView.textContentType = nil
        textView.tintColor = UIColor(Palette.radioActive)
        textView.delegate = self
        // Every character edit, typed, marked, corrected, pasted, undone or
        // set, goes through the storage's processEditing.
        NotificationCenter.default.addObserver(
            self, selector: #selector(textStorageDidProcessEditing(_:)),
            name: NSTextStorage.didProcessEditingNotification, object: textView.textStorage
        )
        inputGroup.addSubview(textView)
        placeholderLabel.isAccessibilityElement = false
        placeholderLabel.isUserInteractionEnabled = false
        inputGroup.addSubview(placeholderLabel)
        expandButton.isHidden = true
        expandButton.accessibilityLabel = Strings.Composer.expandEditor
        expandButton.accessibilityIdentifier = "composer-expand"
        expandButton.addTarget(self, action: #selector(expandTapped), for: .touchUpInside)
        inputGroup.addSubview(expandButton)

        // Only empty space reaches this control. The chips and buttons sit above it.
        actionRowBackground.addAction(UIAction { [weak self] _ in self?.focus() }, for: .touchUpInside)
        actionsGroup.addSubview(actionRowBackground)

        addButton.accessibilityLabel = Strings.Composer.addPhoto
        addButton.addTarget(self, action: #selector(addTapped), for: .touchUpInside)
        actionsGroup.addSubview(addButton)

        emojiButton.accessibilityIdentifier = "composer-emoji"
        emojiButton.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            delegate?.agentInputCardDidPressEmoji(self)
        }, for: .touchUpInside)
        actionsGroup.addSubview(emojiButton)

        middle.clipsToBounds = true
        actionsGroup.addSubview(middle)
        for chip in [permissionChip, modelChip, effortChip] {
            chip.onSelect = { [weak self] key, which in
                guard let self else { return }
                self.delegate?.agentInputCard(self, didSelect: key, in: which)
            }
            chip.onRefuse = { [weak self] which in
                guard let self else { return }
                self.delegate?.agentInputCardDidRefuse(self, control: AgentInputControl(which))
            }
            chip.onPress = { [weak self] which in
                guard let self else { return }
                self.delegate?.agentInputCard(self, didPress: which)
            }
            chip.onMenu = { [weak self] which in
                guard let self else { return }
                self.delegate?.agentInputCard(self, didOpenMenuIn: which)
            }
            chip.onOpenMenu = { [weak self] which in self?.showMenu(chip: which) }
            middle.addSubview(chip)
        }
        middle.addSubview(separator)
        optionsButton.accessibilityLabel = Strings.Composer.options
        optionsButton.accessibilityIdentifier = "composer-options"
        optionsButton.onSelect = { [weak self] key, which in
            guard let self else { return }
            self.delegate?.agentInputCard(self, didSelect: key, in: which)
        }
        optionsButton.onPress = { [weak self] which in
            guard let self else { return }
            self.delegate?.agentInputCard(self, didPress: which)
        }
        optionsButton.onMenu = { [weak self] which in
            guard let self else { return }
            self.delegate?.agentInputCard(self, didOpenMenuIn: which)
        }
        optionsButton.onRefuse = { [weak self] in
            guard let self else { return }
            self.delegate?.agentInputCardDidRefuse(self, control: .options)
        }
        optionsButton.onOpen = { [weak self] in self?.showMenu(chip: nil) }
        actionsGroup.addSubview(optionsButton)
        collapseButton.isHidden = true
        collapseButton.tint = Palette.text
        collapseButton.accessibilityLabel = Strings.Composer.oneRow
        collapseButton.accessibilityIdentifier = "composer-one-row"
        collapseButton.addTarget(self, action: #selector(collapseTapped), for: .touchUpInside)
        actionsGroup.addSubview(collapseButton)

        primaryButton.addTarget(self, action: #selector(primaryTapped), for: .touchUpInside)
        primaryHost.addSubview(primaryButton)
        actionsGroup.addSubview(primaryHost)

        // didSet doesn't run in the initializer.
        syncTextSize()
        applyTextSize()
        apply(previous: nil)
        applyAppearance()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in
            self.applyAppearance()
        }
        registerForTraitChanges(UIView.textSizeTraits) { (self: Self, _) in
            self.textSizeMayHaveChanged()
        }
    }

    public override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { menuPresenter?.close(); menuPresenter = nil }
        textSizeMayHaveChanged()
    }

    // MARK: Text size

    /// Takes up the text size the traits now give; true if it moved. The
    /// fonts are redrawn, nothing is reported.
    @discardableResult
    private func syncTextSize() -> Bool {
        let scale = traitCollection.textEnvironment?.scale
        guard scale != textScale else { return false }
        textScale = scale
        applyTextSize()
        return true
    }

    /// The text size moved outside a measurement: redraw, and the owner
    /// lays the card out again, unanimated: only what is typed animates.
    private func textSizeMayHaveChanged() {
        guard syncTextSize() else { return }
        reportHeightChange(animated: false)
        setNeedsLayout()
    }

    /// Every font the card draws, at `textScale`.
    private func applyTextSize() {
        separator.attributedText = chipStyle.attributedString("·", color: UIColor(Palette.textSecondary))
        for chip in [permissionChip, modelChip, effortChip] {
            chip.textScale = textScale
        }
        placeholderLabel.attributedText = inputStyle.attributedString(
            configuration.placeholder,
            color: UIColor(Palette.inputPlaceholder),
            lineBreakMode: .byTruncatingTail
        )
        textView.font = inputStyle.font
        restyleText()
    }

    /// The typed text drawn again in the input style and colour, the
    /// selection kept.
    private func restyleText() {
        let selection = textView.selectedRange
        if textView.hasText {
            textView.attributedText = inputStyle.attributedString(text, color: UIColor(Palette.inputText))
            replacement = nil
            textView.selectedRange = selection
        }
        textView.typingAttributes = inputStyle.attributes(color: UIColor(Palette.inputText))
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    // MARK: Text

    /// The live text.
    public var text: String {
        get { textView.text ?? "" }
        set { setText(newValue, selection: NSRange(location: (newValue as NSString).length, length: 0)) }
    }

    /// The live text's UTF-16 as the text view stores it, not copied out
    /// as `text` is. Read it now: it changes with the text.
    public var textUnits: NSString { textView.textStorage.mutableString }

    /// The live text as a snapshot, copied out off the main thread when it
    /// is read (`ComposerTextSnapshot.text()`): the same one until the next
    /// edit, so the measurement and the draft share it.
    public var textSnapshot: ComposerTextSnapshot {
        let units = textView.textStorage.mutableString
        if textMirror.length != units.length {
            // An edit the mirror never heard of: not known to happen (the
            // UIKit tests count these); if it does, it costs this copy.
            textMirrorResets += 1
            textMirror.reset(units as String)
        }
        return textMirror.snapshot()
    }

    /// How often the mirror had to start again from the text (tests).
    private(set) var textMirrorResets = 0

    /// Moves with every edit to the text: compared in place of the text.
    public var editCount: Int { textMirror.revision }

    /// No text at all.
    public var isEmpty: Bool { !textView.hasText }

    /// Something besides whitespace (`trim().length > 0`), looked for in
    /// the text view's storage rather than in a copy of the text.
    public var hasContent: Bool {
        textUnits.rangeOfCharacter(from: Self.nonBlank).location != NSNotFound
    }

    private static let nonBlank = CharacterSet.whitespacesAndNewlines.inverted

    public var selectedRange: NSRange { textView.selectedRange }

    /// The words being dictated, as the recognizer revises them
    /// (`RecordButton.onTranscript`), the way the keyboard's dictation
    /// writes them: only what differs from the text already there is
    /// replaced, so the words before it never redraw, and the last
    /// `volatileLength` UTF-16 units, which the recognizer may still change,
    /// are drawn dimmed. A caret at the end stays at the end, the newest
    /// words in view; anywhere else it stays where it is.
    ///
    /// Words that go into the middle have `trailingLength` units of text
    /// after them, never redrawn, and ended at `previousEnd` before this
    /// reading: a caret there goes on with them, one in the text after
    /// them moves along with it, or as `moving` says, where something was
    /// typed right at the words (`DictationInsertion.offset`).
    func setDictatedText(_ text: String, volatileLength: Int, trailingLength: Int = 0, previousEnd: Int? = nil, moving: ((Int) -> Int)? = nil) {
        let storage = textView.textStorage
        let units = text as NSString
        let oldLength = storage.length
        let changed = !storage.mutableString.isEqual(to: text)
        let selection = textView.selectedRange
        let followsWords = NSMaxRange(selection) == previousEnd ?? oldLength
        let trailing = min(max(trailingLength, 0), units.length)
        let wordsEnd = units.length - trailing
        let shared = changed ? Self.sharedPrefix(storage.mutableString, units) : units.length
        let kept = changed ? Self.sharedSuffix(storage.mutableString, units, limit: min(trailing, min(oldLength, units.length) - shared)) : trailing
        let dimFrom = wordsEnd - min(max(volatileLength, 0), wordsEnd)
        let restyleFrom = min(shared, dimmedFrom ?? shared, dimFrom)
        // Edited since the last words, the whole text is drawn again.
        let restyled = dimsMoved ? NSRange(location: 0, length: units.length)
            : NSRange(location: restyleFrom, length: units.length - kept - restyleFrom)
        storage.beginEditing()
        if changed {
            storage.replaceCharacters(in: NSRange(location: shared, length: oldLength - kept - shared),
                                      with: units.substring(with: NSRange(location: shared, length: units.length - kept - shared)))
        }
        storage.setAttributes(inputStyle.attributes(color: UIColor(Palette.inputText)), range: restyled)
        if dimFrom < wordsEnd {
            storage.addAttribute(.foregroundColor, value: UIColor(Palette.inputText).withAlphaComponent(Self.dictatedTailAlpha),
                                 range: NSRange(location: dimFrom, length: wordsEnd - dimFrom))
        }
        storage.endEditing()
        dimmedFrom = dimFrom < wordsEnd ? dimFrom : nil
        dimsMoved = false
        replacement = nil
        textView.typingAttributes = inputStyle.attributes(color: UIColor(Palette.inputText))
        if followsWords {
            textView.selectedRange = NSRange(location: wordsEnd, length: 0)
        } else {
            // Past the words, with the text it is in. Never by what was
            // replaced above: words may begin as the text after them does.
            var location = selection.location
            if let previousEnd, location > previousEnd {
                location = max(0, moving?(location) ?? location + units.length - oldLength)
            }
            location = min(location, units.length)
            textView.selectedRange = NSRange(location: location, length: min(selection.length, units.length - location))
        }
        guard changed else { return }
        // The edit went under the text view's own: its undo steps would
        // point into text that is no longer there.
        textView.undoManager?.removeAllActions()
        quietGrowth = nil
        textChanged()
        if followsWords, textView.isScrollEnabled { textView.scrollRangeToVisible(NSRange(location: wordsEnd, length: 0)) }
    }

    /// Dictation lets go of the text (`DictationInsertion.abandon`): what is
    /// there is drawn as typed, the text and the caret untouched.
    func settleDictatedText() {
        guard dimmedFrom != nil else { return }
        dimmedFrom = nil
        dimsMoved = false
        // All of it: an edit since may have moved the dimmed words.
        let storage = textView.textStorage
        storage.addAttribute(.foregroundColor, value: UIColor(Palette.inputText), range: NSRange(location: 0, length: storage.length))
        textView.typingAttributes = inputStyle.attributes(color: UIColor(Palette.inputText))
    }

    /// The words the recognizer may still revise: the text's colour, fainter.
    static let dictatedTailAlpha: CGFloat = 0.5

    /// The UTF-16 length `a` and `b` start with in common, never ending
    /// inside a composed character (an emoji, a letter and its accent).
    private static func sharedPrefix(_ a: NSString, _ b: NSString) -> Int {
        let limit = min(a.length, b.length)
        var shared = 0
        while shared < limit, a.character(at: shared) == b.character(at: shared) { shared += 1 }
        if shared > 0, shared < b.length { shared = min(shared, b.rangeOfComposedCharacterSequence(at: shared).location) }
        if shared > 0, shared < a.length { shared = min(shared, a.rangeOfComposedCharacterSequence(at: shared).location) }
        return shared
    }

    /// The UTF-16 length `a` and `b` end with in common, `limit` at most,
    /// never starting inside a composed character of either.
    private static func sharedSuffix(_ a: NSString, _ b: NSString, limit: Int) -> Int {
        var shared = 0
        while shared < limit, a.character(at: a.length - shared - 1) == b.character(at: b.length - shared - 1) { shared += 1 }
        for text in [a, b] where shared > 0 {
            let start = text.length - shared
            let character = text.rangeOfComposedCharacterSequence(at: start)
            if character.location < start { shared = text.length - NSMaxRange(character) }
        }
        return shared
    }

    /// Replaces the text and moves the caret (`setTextAndSelection`).
    /// Reports the change to the delegate, as a keystroke would.
    /// `animatesHeight: false` reports the new height, then and when it is
    /// measured, with `animatesHeightChange` off.
    public func setText(_ text: String, selection: NSRange, animatesHeight: Bool = true) {
        textGeneration += 1
        // `textChanged` moves the revision to this text's.
        quietGrowth = animatesHeight ? nil : .init(generation: textGeneration, revision: textRevision + 1)
        textView.attributedText = inputStyle.attributedString(text, color: UIColor(Palette.inputText))
        dimmedFrom = nil
        dimsMoved = false
        // The whole text was, whatever of it is new.
        replacement = nil
        textView.typingAttributes = inputStyle.attributes(color: UIColor(Palette.inputText))
        let length = (text as NSString).length
        let location = min(max(0, selection.location), length)
        textView.selectedRange = NSRange(location: location, length: min(selection.length, length - location))
        textChanged()
    }

    /// A text measured off the main thread before it is set, for a card
    /// as wide and drawn as it was then (`premeasure`).
    public struct PremeasuredText: Sendable {
        public let text: String
        /// What it was measured for (`textKey(fitting:)`).
        public let key: ComposerTextHeights.Key
        fileprivate let height: CGFloat
    }

    /// What the text's height at a card `width` wide depends on besides
    /// the text: the width it wraps at, the text size and the panel. A
    /// text premeasured for another key is measured again when set.
    public func textKey(fitting width: CGFloat) -> ComposerTextHeights.Key {
        textStamp(cardWidth: width, desktop: configuration.desktop != nil).key
    }

    /// Measures `text` off the main thread for this card `width` wide, at
    /// the text size and in the panel it has now, without setting it. Set
    /// it with `setText(_:selection:animatesHeight:)` taking it, and its
    /// first frame has its height: for a text that replaces another in a
    /// card already on screen.
    public func premeasure(_ text: String, fitting width: CGFloat) async -> PremeasuredText {
        let key = textStamp(cardWidth: width, desktop: configuration.desktop != nil).key
        guard !text.isEmpty, key.width > 0 else {
            return PremeasuredText(text: text, key: key, height: key.oneLine)
        }
        let job = ComposerTextMeasure(
            stamp: .init(key: key, revision: 0, generation: 0),
            text: text,
            attributes: key.style.attributes(color: UIColor(Palette.inputText))
        )
        let height = await Task.detached(priority: .userInitiated) { job.run() }.value
        return PremeasuredText(text: text, key: key, height: height)
    }

    /// Sets a premeasured text. Its height stands if the card is still as
    /// wide and drawn as it was measured for; otherwise it is measured
    /// again, as any text is.
    public func setText(_ text: PremeasuredText, selection: NSRange, animatesHeight: Bool = true) {
        premeasured = text
        setText(text.text, selection: selection, animatesHeight: animatesHeight)
    }

    public var isTextFocused: Bool { textView.isFirstResponder }

    /// An input method is composing (marked text): replacing the text now
    /// would cut the composition off.
    public var hasMarkedText: Bool { textView.markedTextRange != nil }

    public func focus() {
        guard configuration.isEditable else { return }
        textView.becomeFirstResponder()
    }

    public func blur() {
        closeMenus()
        textView.resignFirstResponder()
    }

    func closeMenus() {
        menuPresenter?.close()
        menuPresenter = nil
    }

    private func showMenu(chip: AgentInputChip?) {
        var responder: UIResponder? = self
        var host: UIView?
        while let current = responder {
            if let controller = current as? UIViewController { host = controller.view; break }
            responder = current.next
        }
        guard let host else { return }
        menuPresenter?.close()
        let presenter = ComposerMenuPresenter(card: self, chips: menuChips)
        presenter.onSelect = { [weak self] key, chip in
            guard let self else { return }
            delegate?.agentInputCard(self, didSelect: key, in: chip)
        }
        presenter.onPress = { [weak self] chip in
            guard let self else { return }
            delegate?.agentInputCard(self, didPress: chip)
        }
        presenter.onMenu = { [weak self] chip in
            guard let self else { return }
            delegate?.agentInputCard(self, didOpenMenuIn: chip)
        }
        if isCompact, configuration.offersRowToggle {
            presenter.rootActions = [.option(key: Self.fullCardAction, label: Strings.Composer.fullComposer, checked: false, disabled: false, gauge: nil)]
            presenter.onRootAction = { [weak self] key in
                guard let self, key == Self.fullCardAction else { return }
                delegate?.agentInputCardDidToggleRow(self)
            }
        }
        menuPresenter = presenter
        presenter.show(in: host, chip: chip)
    }

    /// The options menu's row that brings the full card back.
    private static let fullCardAction = "row:full"

    private var menuChips: [(AgentInputChip, AgentInputChipConfiguration)] {
        let chips: [(AgentInputChip, AgentInputChipConfiguration)] = [configuration.model.map { (.model, $0) }, configuration.effort.map { (.effort, $0) }].compactMap { $0 }
        guard let settings = configuration.desktop?.settings else { return chips }
        return settings.sections.filter { $0.chip != .permission }.map { section in
            if let existing = chips.first(where: { $0.0 == section.chip }) { return existing }
            return (section.chip, AgentInputChipConfiguration(content: .label(section.title), accessibilityLabel: section.title, menu: AgentInputMenu(sections: [.init(options: section.options)], selectedKey: section.selectedKey)))
        }
    }

    /// Where a chip stands, in `view`: what its owner's picker opens over.
    /// Nil while the chip is hidden. On the compact card, the options
    /// button that holds it.
    public func chipFrame(_ chip: AgentInputChip, in view: UIView) -> CGRect? {
        if configuration.desktop != nil { return installedDesktopControls?.settingsFrame(in: view) }
        if isCompact {
            guard !optionsButton.isHidden, optionsButton.window != nil else { return nil }
            return optionsButton.convert(optionsButton.bounds, to: view)
        }
        let button = switch chip {
        case .permission: permissionChip
        case .model: modelChip
        case .effort: effortChip
        }
        guard !middle.isHidden, !button.isHidden, button.window != nil else { return nil }
        return button.convert(button.bounds, to: view)
    }

    // MARK: Feedback

    /// The whole card shakes: a send the agent refuses (`sendBlockShakerRef`).
    public func shake() {
        Self.shake(self)
    }

    /// Only the round button shakes, or the flat panel's stop: a stop that
    /// failed (`shakerRef`).
    public func shakePrimary() {
        if configuration.desktop != nil {
            desktopControls.shakeStop()
        } else {
            Self.shake(primaryButton)
        }
    }

    /// Shaker.tsx (`ComposerShake.shaker`).
    static func shake(_ view: UIView, _ shake: ComposerShake = .shaker) {
        let animation = CAKeyframeAnimation(keyPath: "transform.translation.x")
        animation.values = shake.values.map { Double($0) }
        animation.keyTimes = shake.keyTimes.map { NSNumber(value: $0) }
        animation.duration = shake.duration
        // Animated.timing's ease-in-out per step; Reanimated's quad is close.
        animation.timingFunctions = Array(
            repeating: CAMediaTimingFunction(name: .easeInEaseOut),
            count: max(0, shake.values.count - 1)
        )
        animation.isAdditive = true
        view.layer.add(animation, forKey: "shake")
    }

    // MARK: Home's motion

    /// HomeDock.tsx's refusal flash, driven by Home (0…1): the round button
    /// swells by a tenth and, on Stop, a lighter wash rises under the glyph.
    public func setPrimaryFlash(_ amount: CGFloat) {
        primaryFlash = amount
        let scale = AgentInputPrimaryFlash.scale(amount)
        primaryHost.transform = CGAffineTransform(scaleX: scale, y: scale)
        primaryButton.flash = AgentInputPrimaryFlash.overlayAlpha(amount)
    }

    /// HomeDock.tsx's open animation: `input` moves the attachment strip and
    /// the text, `actions` the action row. Transform and alpha only
    /// (`AgentInputCardReveal` has HomeDock's ranges).
    public func setReveal(input: (alpha: CGFloat, offsetY: CGFloat), actions: (alpha: CGFloat, offsetY: CGFloat)) {
        inputGroup.alpha = input.alpha
        inputGroup.transform = CGAffineTransform(translationX: 0, y: input.offsetY)
        actionsGroup.alpha = actions.alpha
        actionsGroup.transform = CGAffineTransform(translationX: 0, y: actions.offsetY)
    }

    // MARK: Layout

    /// The card's frames at `width`.
    public func layout(width: CGFloat) -> AgentInputCardLayout {
        let layout = AgentInputCardLayout(layoutInput(width: width))
        laidOut = (width, layout.size.height)
        return layout
    }

    /// The flat panel's frames at `width`; nil for the compact card.
    public func desktopLayout(width: CGFloat) -> AgentInputDesktopLayout? {
        guard let input = desktopLayoutInput(width: width) else { return nil }
        let layout = AgentInputDesktopLayout(input)
        laidOut = (width, layout.size.height)
        return layout
    }

    /// The card's height at `width`, with the text's height as last
    /// measured off the main thread; the delegate hears when it moves.
    public func height(fitting width: CGFloat) -> CGFloat {
        desktopLayout(width: width)?.size.height ?? layout(width: width).size.height
    }

    /// The full card's height at `width` with one line of text: what an
    /// owner decides `compact` from. Neither the text nor `compact` moves
    /// it, so the decision can't undo itself. Measures nothing.
    public func restingHeight(fitting width: CGFloat) -> CGFloat {
        guard configuration.desktop == nil else { return height(fitting: width) }
        syncTextSize()
        return AgentInputCardLayout(layoutInput(width: width, textContentHeight: 0, hasText: false, compact: false)).size.height
    }

    /// The compact card's height at `width` with its text `lines` tall:
    /// what an owner fits `compactLines` to the room it has with. Measures
    /// nothing.
    public func compactHeight(lines: Int, fitting width: CGFloat) -> CGFloat {
        syncTextSize()
        let cap = AgentInputCardLayout.compactTextCap(lineHeight: inputLineHeight, lines: lines, metrics: metrics)
        var input = layoutInput(width: width, textContentHeight: cap - 2, hasText: true, compact: true)
        input.compactLines = lines
        return AgentInputCardLayout(input).size.height
    }

    /// The compact card is drawn (never the flat panel).
    private var isCompact: Bool {
        configuration.compact && configuration.desktop == nil
    }

    /// What `AgentInputLayout` places between its rows.
    public func panelInput(width: CGFloat) -> AgentInputLayout.Panel {
        if let input = desktopLayoutInput(width: width) {
            laidOut = (width, AgentInputDesktopLayout(input).size.height)
            return .desktop(input)
        }
        let input = layoutInput(width: width)
        laidOut = (width, AgentInputCardLayout(input).size.height)
        return .card(input)
    }

    /// The live text's stamp for a card (or flat panel) `width` wide: the
    /// width it wraps at, its padding and cap, at the text size it is
    /// drawn at.
    private func textStamp(cardWidth width: CGFloat, desktop: Bool) -> ComposerTextHeights.Stamp {
        // Measured before its first trait update: measure what it will draw.
        syncTextSize()
        let key: ComposerTextHeights.Key
        if desktop {
            typealias M = AgentInputDesktopLayout.Metrics
            key = ComposerTextHeights.Key(
                width: AgentInputDesktopLayout.textWidth(panelWidth: width),
                style: inputStyle,
                lineHeight: inputLineHeight,
                paddingTop: M.textPaddingTop,
                paddingBottom: M.textPaddingBottom,
                maxHeight: M.inputMaxHeight
            )
        } else {
            let compact = isCompact
            // The text's width needs only which buttons stand beside it.
            let columns = layoutInput(width: width, textContentHeight: 0, hasText: false, compact: compact, measuresChips: false)
            key = ComposerTextHeights.Key(
                width: AgentInputCardLayout.textWidth(columns),
                style: inputStyle,
                lineHeight: inputLineHeight,
                paddingTop: metrics.inputPaddingTop,
                paddingBottom: metrics.inputPaddingBottom,
                maxHeight: compact ? AgentInputCardLayout.compactTextCap(lineHeight: inputLineHeight, lines: configuration.compactLines, metrics: metrics) : metrics.inputMaxHeight
            )
        }
        return ComposerTextHeights.Stamp(key: key, revision: textRevision, generation: textGeneration)
    }

    /// The text's height for a card `width` wide, its padding included:
    /// as measured off the main thread, or a guess until it is, which
    /// starts the measurement (`ComposerTextHeights`).
    private func textHeight(cardWidth width: CGFloat, desktop: Bool) -> CGFloat {
        let lookup = textHeights.lookup(textStamp(cardWidth: width, desktop: desktop), isEmpty: !textView.hasText)
        if let measure = lookup.measure {
            startMeasuring(measure)
        }
        return lookup.height
    }

    /// Whether `height(fitting: width)` is the text's measured height
    /// rather than a guess. Measures nothing.
    public func isTextMeasured(fitting width: CGFloat) -> Bool {
        textHeights.isMeasured(textStamp(cardWidth: width, desktop: configuration.desktop != nil), isEmpty: !textView.hasText)
    }

    /// Measures the text as it is now off the main thread, where its
    /// snapshot is copied out: nothing here passes over it.
    private func startMeasuring(_ stamp: ComposerTextHeights.Stamp) {
        let snapshot = textSnapshot
        let job = ComposerTextMeasure(
            stamp: stamp,
            text: "",
            attributes: stamp.key.style.attributes(color: UIColor(Palette.inputText))
        )
        measuring = Task { [weak self] in
            let height = await Task.detached(priority: .userInitiated) {
                var job = job
                job.text = await snapshot.text()
                return job.run()
            }.value
            self?.measured(stamp, height: height)
        }
    }

    private func measured(_ stamp: ComposerTextHeights.Stamp, height: CGFloat) {
        measuring = nil
        let live = ComposerTextHeights.Live(revision: textRevision, generation: textGeneration, isEmpty: !textView.hasText)
        let finish = textHeights.finish(stamp, height: height, live: live)
        let animated = quietGrowth?.animates(generation: stamp.generation) ?? true
        // Only the quiet text's own measurement ends it: an earlier text's,
        // landing after it was set, doesn't.
        if quietGrowth?.isEnded(by: stamp) == true {
            quietGrowth = nil
        }
        if let next = finish.measure {
            startMeasuring(next)
        }
        if finish.changed {
            reportHeightChange(animated: animated)
            setNeedsLayout()
        }
        checkTextWait()
    }

    private func reportHeightChange(animated: Bool) {
        animatesHeightChange = animated
        delegate?.agentInputCardDidInvalidateHeight(self)
        animatesHeightChange = true
    }

    // MARK: Waiting for the height

    /// What ended a wait for the text's height (`whenTextMeasured`).
    public enum TextReadiness: Equatable, Sendable {
        /// `height(fitting:)` at the width is the text's measured height.
        case measured
        /// The wait ran out first. The height is the one known then, and
        /// moves (the delegate hears of it) when the measurement lands.
        case timedOut
        /// A newer wait replaced it, or it was cancelled.
        case superseded
    }

    private struct TextWait {
        let id: Int
        let width: CGFloat
        let ready: @MainActor (TextReadiness) -> Void
        let deadline: Task<Void, Never>
    }

    /// Calls `ready` once, on the main thread, when `height(fitting:
    /// width)` gives the text's height as measured off the main thread
    /// (before returning, if it already does), or after `timeout` with the
    /// height known then; nothing is measured on the main thread either
    /// way. It follows the text: an edit or `setText` meanwhile is waited
    /// for too. For an owner that keeps the card hidden until its height
    /// is real (a restored draft), so its first frame is its last.
    public func whenTextMeasured(fitting width: CGFloat, timeout: Duration, _ ready: @escaping @MainActor (TextReadiness) -> Void) {
        endTextWait(.superseded)
        if isTextMeasured(fitting: width) {
            ready(.measured)
            return
        }
        textWaits += 1
        let id = textWaits
        let deadline = Task { [weak self] in
            try? await Task.sleep(for: timeout)
            guard !Task.isCancelled, let self, self.textWait?.id == id else { return }
            self.endTextWait(.timedOut)
        }
        textWait = TextWait(id: id, width: width, ready: ready, deadline: deadline)
        // Starts (or joins) the measurement.
        _ = textHeight(cardWidth: width, desktop: configuration.desktop != nil)
    }

    /// Ends a wait `whenTextMeasured` started, `.superseded`.
    public func cancelTextReadiness() {
        endTextWait(.superseded)
    }

    private func endTextWait(_ readiness: TextReadiness) {
        guard let wait = textWait else { return }
        textWait = nil
        wait.deadline.cancel()
        wait.ready(readiness)
    }

    /// The wait's text is measured: it ends. Otherwise its text, which may
    /// have moved since, is measured.
    private func checkTextWait() {
        guard let wait = textWait else { return }
        if isTextMeasured(fitting: wait.width) {
            endTextWait(.measured)
        } else {
            _ = textHeight(cardWidth: wait.width, desktop: configuration.desktop != nil)
        }
    }

    /// Returns once the text's height is measured (tests).
    func textMeasured() async {
        while let measuring {
            await measuring.value
        }
    }

    /// One line of the input as drawn.
    private var inputLineHeight: CGFloat {
        inputStyle.lineHeightValue
    }

    func desktopLayoutInput(width: CGFloat) -> AgentInputDesktopLayout.Input? {
        let config = configuration
        guard let desktop = config.desktop else { return nil }
        // First: it takes up the text size the rest is measured at.
        let height = textHeight(cardWidth: width, desktop: true)
        return AgentInputDesktopLayout.Input(
            width: width,
            attachmentCount: config.attachments.count,
            textContentHeight: height,
            hasText: textView.hasText,
            lineHeight: inputLineHeight,
            inputMinHeight: config.inputMinHeight,
            showsSettings: desktop.settings?.sections.contains(where: { $0.chip != .permission }) == true,
            stopContentWidth: desktop.showsStop ? desktopControls.stopContentWidth : nil,
            imageContentWidth: config.showsAdd ? desktopControls.imageContentWidth : nil,
            zenMode: config.zenMode
        )
    }

    func layoutInput(width: CGFloat) -> AgentInputCardLayout.Input {
        // First: it takes up the text size the chips are measured at.
        let height = textHeight(cardWidth: width, desktop: false)
        return layoutInput(width: width, textContentHeight: height, hasText: textView.hasText, compact: isCompact)
    }

    /// `measuresChips: false` leaves the chips' labels unmeasured, for
    /// what needs only which chips there are.
    private func layoutInput(width: CGFloat, textContentHeight: CGFloat, hasText: Bool, compact: Bool, measuresChips: Bool = true) -> AgentInputCardLayout.Input {
        let config = configuration
        func chip(_ button: ComposerChipButton) -> AgentInputCardLayout.Chip {
            .init(labelSize: measuresChips ? button.contentSize : .zero)
        }
        return AgentInputCardLayout.Input(
            width: width,
            metrics: metrics,
            borderWidth: hairline,
            attachmentCount: config.attachments.count,
            textContentHeight: textContentHeight,
            hasText: hasText,
            lineHeight: textScale == nil ? nil : inputLineHeight,
            inputMinHeight: config.inputMinHeight,
            showsAdd: config.showsAdd,
            permission: nil,
            model: config.model.map { _ in chip(modelChip) },
            modelIsMenu: config.model?.menu != nil,
            effort: config.effort.map { _ in chip(effortChip) },
            separator: config.effort == nil || !measuresChips ? .zero : separator.sizeThatFits(.zero),
            zenMode: config.zenMode,
            offersExpand: config.showsExpand,
            compact: compact,
            compactLines: config.compactLines,
            offersRowToggle: config.offersRowToggle,
            recording: isDictating,
            showsEmoji: config.showsEmoji
        )
    }

    public override func sizeThatFits(_ size: CGSize) -> CGSize {
        CGSize(width: size.width, height: height(fitting: size.width))
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        defer { menuPresenter?.follow() }
        surface.frame = bounds
        material.frame = surface.bounds
        frosted.frame = surface.bounds
        glassView?.frame = surface.frame
        for group in [inputGroup, actionsGroup] {
            group.bounds = CGRect(origin: .zero, size: surface.bounds.size)
            group.center = CGPoint(x: surface.bounds.midX, y: surface.bounds.midY)
        }
        actionRowBackground.isHidden = isCompact || configuration.desktop != nil
        if let desktop = desktopLayout(width: bounds.width) {
            layoutDesktop(desktop)
            return
        }
        let layout = layout(width: bounds.width)
        layer.shadowPath = UIBezierPath(roundedRect: bounds, cornerRadius: shellRadius).cgPath

        if let strip = layout.attachments {
            attachmentStrip.isHidden = false
            attachmentStrip.insets = layout.attachmentInsets
            attachmentStrip.setLayoutFrame(strip)
        } else {
            // The last picture shrinking out stays where it was until it has gone.
            attachmentStrip.isHidden = attachmentStrip.drawnThumbnails.isEmpty
        }
        let padded = textView.textContainerInset.top != layout.textPaddingTop || textView.textContainerInset.bottom != layout.textPaddingBottom
        if padded {
            textView.textContainerInset.top = layout.textPaddingTop
            textView.textContainerInset.bottom = layout.textPaddingBottom
        }
        var textFrame = layout.text
        if isCompact, layout.textScrolls {
            // Its lines as drawn, from the top: scrolled to its end, the top
            // line is whole and nothing of the one above it shows.
            let drawn = CGFloat(max(1, configuration.compactLines)) * drawnLineHeight
            let trim = max(0, textFrame.height - drawn)
            textFrame.origin.y += trim
            textFrame.size.height -= trim
        }
        textView.setLayoutFrame(textFrame)
        if textView.isScrollEnabled != layout.textScrolls {
            textView.isScrollEnabled = layout.textScrolls
        }
        // The padding went or came back under a scrolled text: back to the
        // caret, which rests on a whole line.
        if padded, layout.textScrolls { textView.scrollRangeToVisible(textView.selectedRange) }
        setTextTrailingInset(layout.textTrailingInset)
        showExpand(at: layout.expand)
        placeholderLabel.setLayoutFrame(CGRect(
            x: layout.text.minX,
            y: layout.text.minY + metrics.inputPaddingTop,
            width: layout.text.width,
            height: inputLineHeight
        ))
        if let add = layout.add {
            addButton.setLayoutFrame(add)
        }
        emojiButton.isHidden = layout.emoji == nil
        if let emoji = layout.emoji {
            emojiButton.setLayoutFrame(emoji)
        }
        optionsButton.isHidden = layout.options == nil
        if let options = layout.options {
            optionsButton.setLayoutFrame(options)
        }
        collapseButton.isHidden = layout.collapse == nil
        if let collapse = layout.collapse {
            collapseButton.setLayoutFrame(collapse)
        }
        // The chips stay in the hierarchy, unseen, while the options
        // button holds them; faded, not hidden, so they go and come back
        // with the card's fold.
        actionRowBackground.setLayoutFrame(layout.actionRow)
        fadeChips(shown: !isCompact)
        middle.setLayoutFrame(layout.middle)
        let content = layout.middleContent
        place(permissionChip, content.permission)
        place(modelChip, content.model)
        place(effortChip, content.effort)
        if let frame = content.separator {
            separator.setLayoutFrame(frame)
        }
        // Bounds and centre, so the flash's scale is about the middle.
        let primary = PixelGrid.snap(layout.primary, scale: max(1, traitCollection.displayScale))
        primaryHost.bounds = CGRect(origin: .zero, size: primary.size)
        primaryHost.center = CGPoint(x: primary.midX, y: primary.midY)
        primaryButton.frame = primaryHost.bounds
        // Bounds and centre, not frame: the microphone may be mid-scale.
        recordButton?.bounds = primaryHost.bounds
        recordButton?.center = CGPoint(x: primaryHost.bounds.midX, y: primaryHost.bounds.midY)
    }

    /// The flat panel: the strip and text where `AgentInputDesktopLayout`
    /// puts them, and its own action row.
    private func layoutDesktop(_ layout: AgentInputDesktopLayout) {
        typealias M = AgentInputDesktopLayout.Metrics
        layer.shadowPath = nil
        expandButton.isHidden = true
        emojiButton.isHidden = true
        optionsButton.isHidden = true
        collapseButton.isHidden = true
        setTextTrailingInset(0)
        if let strip = layout.attachments {
            attachmentStrip.isHidden = false
            attachmentStrip.insets = .panel
            attachmentStrip.setLayoutFrame(strip)
        } else {
            // The last picture shrinking out stays where it was until it has gone.
            attachmentStrip.isHidden = attachmentStrip.drawnThumbnails.isEmpty
        }
        textView.setLayoutFrame(layout.text)
        if textView.isScrollEnabled != layout.textScrolls {
            textView.isScrollEnabled = layout.textScrolls
        }
        placeholderLabel.setLayoutFrame(CGRect(
            x: layout.text.minX,
            y: layout.text.minY + M.textPaddingTop,
            width: layout.text.width,
            height: inputLineHeight
        ))
        desktopControls.frame = actionsGroup.bounds
        desktopControls.place(layout)
    }

    /// The expand button shows where it stands, never carried there by
    /// the card's own animation (it came in from the left as the card
    /// grew): its frame set outside any animation, then a 0.1s fade in.
    private func showExpand(at frame: CGRect?) {
        guard let frame else {
            expandButton.layer.removeAllAnimations()
            expandButton.isHidden = true
            return
        }
        let appearing = expandButton.isHidden
        UIView.performWithoutAnimation {
            expandButton.setLayoutFrame(frame)
            expandButton.layoutIfNeeded()
            if appearing {
                expandButton.alpha = 0
                expandButton.isHidden = false
            }
        }
        guard appearing else { return }
        UIView.animate(withDuration: 0.1, delay: 0, options: [.allowUserInteraction, .overrideInheritedDuration, .overrideInheritedCurve]) {
            self.expandButton.alpha = 1
        }
    }

    /// The text wraps clear of the expand button while it shows. Its height
    /// is measured at the full width: past the cap either way, it scrolls.
    private func setTextTrailingInset(_ inset: CGFloat) {
        guard textView.textContainerInset.right != inset else { return }
        textView.textContainerInset.right = inset
    }

    /// The chips going or coming with the card's fold: inside its
    /// animation they leave quickly, before the text slides down over
    /// their row, and come back only once the row has opened under them.
    private func fadeChips(shown: Bool) {
        middle.isUserInteractionEnabled = shown
        let alpha: CGFloat = shown ? 1 : 0
        guard middle.alpha != alpha else { return }
        guard UIView.inheritedAnimationDuration > 0 else { return middle.alpha = alpha }
        // Its own timing, not the fold's spring: a fade of its own on the
        // layer, from where it is drawn now.
        let timing = shown ? ComposerMorph.chipsIn : ComposerMorph.chipsOut
        let from = middle.layer.presentation()?.opacity ?? Float(middle.alpha)
        UIView.performWithoutAnimation { middle.alpha = alpha }
        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = from
        fade.toValue = Float(alpha)
        fade.beginTime = CACurrentMediaTime() + timing.delay
        fade.duration = timing.duration
        fade.fillMode = .backwards
        fade.timingFunction = CAMediaTimingFunction(name: shown ? .easeOut : .easeIn)
        middle.layer.add(fade, forKey: "chipsFade")
    }

    /// Set where they stand, never carried there by an animation around
    /// them (a changed label slid and stretched); the chip fades instead.
    private func place(_ chip: ComposerChipButton, _ frame: AgentInputCardLayout.ChipFrame?) {
        guard let frame else { return }
        UIView.performWithoutAnimation {
            chip.setLayoutFrame(frame.frame)
            chip.labelFrame = frame.label
            chip.layoutIfNeeded()
        }
    }

    // MARK: Configuration

    private func apply(previous: AgentInputCardConfiguration?) {
        let config = configuration
        placeholderLabel.attributedText = inputStyle.attributedString(
            config.placeholder,
            color: UIColor(Palette.inputPlaceholder),
            lineBreakMode: .byTruncatingTail
        )
        textView.isEditable = config.isEditable
        textView.isSelectable = config.isEditable
        textView.alpha = config.isEditable ? 1 : AgentInputCardLayout.Metrics.readOnlyTextOpacity
        placeholderLabel.alpha = textView.alpha
        if !config.isEditable, textView.isFirstResponder {
            textView.resignFirstResponder()
        }
        if textView.autocapitalizationType != config.autocapitalization || textView.returnKeyType != config.returnKey {
            textView.autocapitalizationType = config.autocapitalization
            textView.returnKeyType = config.returnKey
            // The keyboard is up through the change; it takes new traits
            // only when asked.
            if textView.isFirstResponder { textView.reloadInputViews() }
        }
        textView.accessibilityLabel = config.placeholder

        let isDesktop = config.desktop != nil
        if isDesktop != (previous?.desktop != nil) || previous == nil {
            applyPanel()
        }
        addButton.isHidden = !config.showsAdd || config.zenMode || isDesktop
        addButton.accessibilityLabel = config.addAccessibilityLabel ?? Strings.Composer.addPhoto
        // The glyph turns blue while pictures are attached.
        addButton.tint = config.attachments.isEmpty ? Palette.text : Palette.radioActive
        attachmentStrip.attachments = config.attachments
        emojiButton.showsKeyboard = config.emojiPanelUp
        emojiButton.accessibilityLabel = config.emojiPanelUp ? Strings.Stickers.keyboard : Strings.Stickers.open

        for chip in [permissionChip, modelChip, effortChip] {
            chip.refuses = config.refusesControls
        }
        permissionChip.configure(nil)
        modelChip.configure(config.zenMode ? nil : config.model)
        effortChip.configure(config.zenMode ? nil : config.effort)
        separator.isHidden = config.zenMode || config.effort == nil
        optionsButton.refuses = config.refusesControls
        optionsButton.configure(config.zenMode ? [] : [config.model.map { (.model, $0) }, config.effort.map { (.effort, $0) }].compactMap { $0 })
        optionsButton.opensEmpty = config.offersRowToggle
        if config.refusesControls || config.zenMode { menuPresenter?.close(); menuPresenter = nil }
        else { menuPresenter?.update(chips: menuChips) }

        configurePrimary()
        updateRecord(animated: previous != nil && window != nil)
        if let recordButton, !config.attachments.isEmpty,
           previous?.attachments.count != config.attachments.count || previous?.primaryAction != config.primaryAction {
            DictationLog.note("composer attachments=\(config.attachments.count) action=\(config.primaryAction.rawValue) hold=\(recordButton.holdsFirst)")
        }
        if let desktop = config.desktop {
            desktopControls.configure(
                desktop,
                showsImage: config.showsAdd,
                hasAttachments: !config.attachments.isEmpty,
                imageAccessibilityLabel: config.addAccessibilityLabel ?? Strings.Composer.addPhoto
            )
        }
        updatePlaceholder()

        guard let previous else { return }
        if previous.showsExpand != config.showsExpand { setNeedsLayout() }
        if previous.attachments.count != config.attachments.count
            || previous.inputMinHeight != config.inputMinHeight
            || previous.showsAdd != config.showsAdd
            || previous.permission != config.permission
            || previous.model != config.model
            || previous.effort != config.effort
            || previous.zenMode != config.zenMode
            || previous.compact != config.compact
            || previous.compactLines != config.compactLines
            || previous.offersRowToggle != config.offersRowToggle
            || previous.showsEmoji != config.showsEmoji
            || Self.panelShape(previous.desktop) != Self.panelShape(config.desktop) {
            // Chips that come with the session's record, the panel: the
            // card takes its new height at once. What is typed, and a
            // picture added or taken out on screen, animates.
            let picturesOnly = previous.attachments.count != config.attachments.count
                && previous.inputMinHeight == config.inputMinHeight && previous.showsAdd == config.showsAdd
                && previous.permission == config.permission && previous.model == config.model
                && previous.effort == config.effort && previous.zenMode == config.zenMode
                && previous.compact == config.compact && previous.compactLines == config.compactLines
                && previous.offersRowToggle == config.offersRowToggle && previous.showsEmoji == config.showsEmoji && Self.panelShape(previous.desktop) == Self.panelShape(config.desktop)
            reportHeightChange(animated: picturesOnly && window != nil)
            setNeedsLayout()
        }
    }

    /// The row under the recording bar: add and the chips fade as the bar
    /// stretches over them, as Telegram's attach button does under its
    /// recording panel, and come back as it shrinks away.
    private func fadeRow(recording: Bool) {
        let row: [UIView?] = [addButton, emojiButton, middle, optionsButton, collapseButton, installedDesktopControls]
        UIView.animate(withDuration: recording ? 0.15 : 0.25, delay: recording ? 0 : 0.1, options: [.beginFromCurrentState, .allowUserInteraction]) {
            for view in row { view?.alpha = recording ? 0 : 1 }
        }
    }

    /// Stop, and Send over a draft or an attachment to go on with
    /// (`resumesDictation`), keep their tap. A hold on any of them starts
    /// dictation. While recording, the microphone owns the button.
    private func updateRecord(animated: Bool) {
        guard let recordButton else { return }
        let action = configuration.primaryAction
        let shows = action == .record || recordButton.isRecording
        let heldSend = action == .send && configuration.resumesDictation
        let holds = !shows && !configuration.isPrimaryBusy && (action == .stop || heldSend)
        let holdsChanged = holds != recordButton.holdsFirst
        recordButton.tapAction = holds ? action : nil
        primaryButton.isUserInteractionEnabled = !shows && !holds
        recordButton.isUserInteractionEnabled = shows || holds
        guard shows != showsRecord else {
            // The microphone must receive touches even with its glyph hidden.
            if holdsChanged, !shows {
                recordButton.layer.removeAllAnimations()
                recordButton.alpha = holds ? 1 : 0
            }
            return
        }
        let first = showsRecord == nil
        showsRecord = shows
        guard animated, !first, !holds else {
            recordButton.layer.removeAllAnimations()
            recordButton.alpha = shows || holds ? 1 : 0
            return
        }
        AgentInputPrimaryGlyphMotion.fade(recordButton, in: shows)
    }

    /// What of the flat panel moves its frames: whether it is there, the
    /// gear, stop and stop's spinner.
    private static func panelShape(_ desktop: AgentInputDesktopConfiguration?) -> [Bool]? {
        desktop.map { [$0.settings != nil, $0.showsStop, $0.isStopBusy] }
    }

    /// The compact card's frosted glass and its controls, or the flat
    /// panel's fill and its row. The text view stays, with its padding.
    private func applyPanel() {
        let isDesktop = configuration.desktop != nil
        material.isHidden = isDesktop
        frosted.isHidden = isDesktop
        middle.isHidden = isDesktop
        primaryHost.isHidden = isDesktop
        installedDesktopControls?.isHidden = !isDesktop
        surface.layer.cornerRadius = isDesktop ? AgentInputDesktopLayout.Metrics.panelRadius : shellRadius
        let padding = isDesktop
            ? (top: AgentInputDesktopLayout.Metrics.textPaddingTop, bottom: AgentInputDesktopLayout.Metrics.textPaddingBottom)
            : (top: metrics.inputPaddingTop, bottom: metrics.inputPaddingBottom)
        textView.textContainerInset = UIEdgeInsets(top: padding.top, left: 0, bottom: padding.bottom, right: 0)
        applyAppearance()
    }

    private func applyAppearance() {
        let dark = traitCollection.userInterfaceStyle == .dark
        // The flat panel (`unifiedPanel`) has no shadow and no rim; its
        // fill is input.background.
        let isDesktop = configuration.desktop != nil
        layer.shadowOffset = CGSize(width: 0, height: dark ? ComposerShadow.darkOffsetY : ComposerShadow.lightOffsetY)
        layer.shadowRadius = dark ? ComposerShadow.darkRadius : ComposerShadow.lightRadius
        layer.shadowOpacity = isDesktop || usesGlass ? 0 : dark ? ComposerShadow.darkOpacity : ComposerShadow.lightOpacity
        surface.backgroundColor = isDesktop ? UIColor(Palette.inputBackground) : nil
        surface.layer.borderWidth = isDesktop || usesGlass ? 0 : hairline
        material.isHidden = isDesktop || usesGlass
        frosted.isHidden = isDesktop || usesGlass
        surface.layer.borderColor = UIColor(Palette.composerRim).resolvedColor(with: traitCollection).cgColor
        // The typed text keeps the colour it was typed in; re-colour it.
        restyleText()
    }

    private func updatePlaceholder() {
        placeholderLabel.isHidden = textView.hasText
    }

    @objc private func textStorageDidProcessEditing(_ notification: Notification) {
        let storage = textView.textStorage
        guard storage.editedMask.contains(.editedCharacters) else { return }
        // Dictation's own edits too: `setDictatedText` ends by clearing it.
        if dimmedFrom != nil { dimsMoved = true }
        noteReplaced(by: storage.editedRange, changeInLength: storage.changeInLength)
        textMirror.edited(range: storage.editedRange, changeInLength: storage.changeInLength, in: storage.mutableString)
    }

    /// `edited`, one more edit's text as it is now, joined to `replacement`.
    private func noteReplaced(by edited: NSRange, changeInLength change: Int) {
        let earlier = replacement ?? (NSRange(location: edited.location, length: 0), 0)
        // Between the two edits: where each began and ended.
        let earlierEnd = earlier.range.location + earlier.length
        let start = min(earlier.range.location, edited.location)
        let end = max(earlierEnd, NSMaxRange(edited) - change)
        replacement = (NSRange(location: start, length: NSMaxRange(earlier.range) + end - earlierEnd - start), end - start + change)
    }

    /// What the edits since the text last changed took the place of, in the
    /// text before them, asked once. Nil where the text was set from outside.
    func takeReplacedRange() -> NSRange? {
        defer { replacement = nil }
        return replacement?.range
    }

    fileprivate func textChanged() {
        defer { replacement = nil }
        textRevision += 1
        if let premeasured {
            self.premeasured = nil
            textHeights.seed(.init(key: premeasured.key, revision: textRevision, generation: textGeneration), height: premeasured.height)
        }
        let width = bounds.width
        // Against what the owner laid out for the text before: measuring
        // it now would measure the new text.
        let before = laidOut
        let after = width > 0 ? height(fitting: width) : nil
        updatePlaceholder()
        delegate?.agentInputCardDidChangeText(self)
        if let after, before?.width != width || before?.height != after {
            reportHeightChange(animated: quietGrowth?.animates(generation: textGeneration) ?? true)
        }
        setNeedsLayout()
        checkTextWait()
    }

    // MARK: Actions

    @objc private func addTapped() {
        if configuration.refusesControls {
            Self.shake(addButton, .refusal)
            delegate?.agentInputCardDidRefuse(self, control: .add)
            return
        }
        delegate?.agentInputCardDidPressAdd(self)
    }

    @objc private func primaryTapped() {
        delegate?.agentInputCardDidPressPrimary(self)
    }

    @objc private func expandTapped() {
        delegate?.agentInputCardDidPressExpand(self)
    }

    @objc private func collapseTapped() {
        delegate?.agentInputCardDidToggleRow(self)
    }
}

extension AgentInputCardView: RecordButtonHosting {
    func recordButton(_ button: RecordButton, isRecording: Bool) {
        fadeRow(recording: isRecording)
        configurePrimary()
        // The microphone's fill is send's: it goes with the microphone's
        // glyph as the bar grows out of the button, and comes back with it.
        UIView.animate(
            withDuration: isRecording ? RecordMotion.Metrics.appearFade : RecordMotion.Metrics.disappearDuration,
            delay: 0,
            options: [.beginFromCurrentState, .allowUserInteraction]
        ) {
            self.primaryButton.alpha = isRecording ? 0 : 1
        }
    }
}

extension AgentInputCardView: UITextViewDelegate {
    public func textViewDidChange(_ textView: UITextView) {
        // The person's edit grows as they type it.
        quietGrowth = nil
        textChanged()
    }

    public func textViewDidChangeSelection(_ textView: UITextView) {
        delegate?.agentInputCardDidChangeSelection(self)
    }

    public func textView(_ textView: UITextView, shouldChangeTextIn range: NSRange, replacementText text: String) -> Bool {
        switch text {
        case "\n": delegate?.agentInputCardShouldInsertNewline(self) ?? true
        case "\t": delegate?.agentInputCardShouldInsertTab(self) ?? true
        default: true
        }
    }

    public func textViewDidBeginEditing(_ textView: UITextView) {
        delegate?.agentInputCardDidChangeFocus(self)
    }

    public func textViewDidEndEditing(_ textView: UITextView) {
        delegate?.agentInputCardDidChangeFocus(self)
    }
}

// MARK: - Parts

/// BubblePressable's press: 0.7 opacity and a 1.025 swell, settling back.
class ComposerPressableButton: UIControl {
    override var isHighlighted: Bool {
        didSet {
            guard isHighlighted != oldValue else { return }
            let pressed = isHighlighted && isEnabled
            UIView.animate(
                withDuration: pressed ? 0.065 : 0.25,
                delay: 0,
                usingSpringWithDamping: pressed ? 1 : 0.55,
                initialSpringVelocity: 0,
                options: [.beginFromCurrentState, .allowUserInteraction]
            ) {
                self.transform = pressed ? CGAffineTransform(scaleX: 1.025, y: 1.025) : .identity
                self.pressedAlphaChanged(pressed)
            }
        }
    }

    func pressedAlphaChanged(_ pressed: Bool) {
        alpha = pressed ? 0.7 : 1
    }

    /// `hitSlop={6}`.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        bounds.insetBy(dx: -6, dy: -6).contains(point)
    }
}

/// The add button: a 26pt Ionicon centred in a 42pt circle.
final class ComposerIconButton: ComposerPressableButton {
    private let iconView: IconView

    var tint: ColorToken = Palette.text {
        didSet { iconView.tintColor = UIColor(tint) }
    }

    var icon: Icon? {
        get { iconView.icon }
        set { iconView.icon = newValue }
    }

    init(icon: Icon, size: CGFloat) {
        iconView = IconView(icon, size: size, tint: Palette.text)
        super.init(frame: .zero)
        addSubview(iconView)
        accessibilityTraits = .button
        isAccessibilityElement = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = bounds.height / 2
        iconView.frame = bounds
    }
}

/// The full-screen editor's button: a `LineIcon` centred, faint in the
/// secondary grey so it stays out of the words' way.
final class ComposerLineIconButton: ComposerPressableButton {
    private let iconView: LineIconView
    private let size: CGFloat

    init(_ icon: LineIcon, size: CGFloat) {
        iconView = LineIconView(icon, tint: Palette.textSecondary)
        self.size = size
        super.init(frame: .zero)
        iconView.alpha = 0.55
        addSubview(iconView)
        accessibilityTraits = .button
        isAccessibilityElement = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        iconView.frame = CGRect(x: (bounds.width - size) / 2, y: (bounds.height - size) / 2, width: size, height: size)
    }
}

/// The smiley, and the keyboard it brings back while the panel is up, one
/// fading into the other where it stands.
final class ComposerEmojiButton: ComposerPressableButton {
    private let smiley = IconView(.ionicons("happy-outline"), size: AgentInputCardLayout.Metrics.emojiIconSize, tint: Palette.textSecondary)
    private let keyboard = LineIconView(.keyboard, tint: Palette.textSecondary)

    var showsKeyboard = false {
        didSet {
            guard showsKeyboard != oldValue else { return }
            let show = { [self] in
                smiley.alpha = showsKeyboard ? 0 : 1
                keyboard.alpha = showsKeyboard ? 1 : 0
            }
            guard window != nil else { return show() }
            UIView.animate(withDuration: 0.2, delay: 0, options: [.beginFromCurrentState, .allowUserInteraction, .curveEaseInOut], animations: show)
        }
    }

    init() {
        super.init(frame: .zero)
        keyboard.alpha = 0
        addSubview(smiley)
        addSubview(keyboard)
        accessibilityTraits = .button
        isAccessibilityElement = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = bounds.height / 2
        smiley.frame = bounds
        let size = AgentInputCardLayout.Metrics.emojiIconSize
        keyboard.frame = CGRect(x: (bounds.width - size) / 2, y: (bounds.height - size) / 2, width: size, height: size)
    }
}

/// A chip that opens its menu on tap, with the label where the native
/// trigger draws it.
final class ComposerChipButton: UIButton {
    let chip: AgentInputChip
    var onSelect: ((String, AgentInputChip) -> Void)?
    var onRefuse: ((AgentInputChip) -> Void)?
    /// A press on a chip that opens its owner's picker.
    var onPress: ((AgentInputChip) -> Void)?
    /// The chip's menu opened.
    var onMenu: ((AgentInputChip) -> Void)?
    var onOpenMenu: ((AgentInputChip) -> Void)?
    /// Presses shake the chip instead of opening its menu.
    var refuses = false {
        didSet {
            guard refuses != oldValue else { return }
            applyMenu()
        }
    }
    private let label = UILabel()
    private let iconView = IconView(size: AgentInputCardLayout.Metrics.permissionIconSize, tint: Palette.text)
    private let ringView = UsageRingView()
    private var chipConfiguration: AgentInputChipConfiguration?

    /// The label, in the chip, from the layout.
    var labelFrame: CGRect = .zero {
        didSet { setNeedsLayout() }
    }

    init(chip: AgentInputChip) {
        self.chip = chip
        super.init(frame: .zero)
        label.lineBreakMode = .byTruncatingTail
        label.isUserInteractionEnabled = false
        addSubview(label)
        addSubview(iconView)
        ringView.isHidden = true
        addSubview(ringView)
        showsMenuAsPrimaryAction = false
        // The menus list their rows top-down in our order (SwiftUI's
        // `.menuOrder(.fixed)`, which happy-app gets by pre-reversing).
        preferredMenuElementOrder = .fixed
        addTarget(self, action: #selector(tapped), for: .touchUpInside)
        addTarget(self, action: #selector(menuOpened), for: .menuActionTriggered)
    }

    @objc private func menuOpened() {
        onMenu?(chip)
    }

    @objc private func tapped() {
        if refuses {
            AgentInputCardView.shake(self, .refusal)
            onRefuse?(chip)
        } else if chipConfiguration?.opensPicker == true {
            onPress?(chip)
        } else if chipConfiguration?.menu != nil {
            onOpenMenu?(chip)
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    /// The label's or glyph's one-line size, with the ring before it.
    var contentSize: CGSize {
        switch chipConfiguration?.content {
        case .icon: iconView.sizeThatFits(.zero)
        case .label:
            chipConfiguration?.ring == nil ? labelSize : ChipRingLayout.contentSize(label: labelSize)
        case nil: .zero
        }
    }

    private var labelSize: CGSize {
        label.sizeThatFits(CGSize(width: CGFloat.greatestFiniteMagnitude, height: .greatestFiniteMagnitude))
    }

    /// The card's text size; nil draws the designed 14.
    var textScale: TextScale? {
        didSet {
            guard textScale != oldValue else { return }
            renderLabel()
        }
    }

    func configure(_ configuration: AgentInputChipConfiguration?) {
        guard configuration != chipConfiguration else { return }
        // A chip that comes or changes its words cross-fades on its layer.
        if window != nil, !UIAccessibility.isReduceMotionEnabled, configuration?.content != chipConfiguration?.content {
            let fade = CATransition()
            fade.type = .fade
            fade.duration = ComposerMorph.chipChange
            fade.timingFunction = CAMediaTimingFunction(name: .easeOut)
            layer.add(fade, forKey: "chipChange")
        }
        chipConfiguration = configuration
        isHidden = configuration == nil
        guard let configuration else { return }
        switch configuration.content {
        case .label:
            renderLabel()
            label.isHidden = false
            iconView.isHidden = true
        case .icon(let icon):
            iconView.icon = icon
            iconView.isHidden = false
            label.isHidden = true
        }
        accessibilityLabel = configuration.accessibilityLabel
        alpha = configuration.menu != nil || configuration.opensPicker ? 1 : AgentInputCardLayout.Metrics.disabledChipOpacity
        ringView.isHidden = configuration.ring == nil
        if let ring = configuration.ring { ringView.reading = (ring.left, ring.tone) }
        setNeedsLayout()
        applyMenu()
    }

    private func renderLabel() {
        guard case .label(let text) = chipConfiguration?.content else { return }
        let style = textScale.map { TextStyles.composerChip.scaled($0) } ?? TextStyles.composerChip
        label.attributedText = style.attributedString(text, color: UIColor(Palette.text), lineBreakMode: .byTruncatingTail)
    }

    /// A refusing chip takes the press itself (RefusableControl's blocker
    /// covers dimmed chips too); otherwise the menu opens on tap.
    private func applyMenu() {
        let model = chipConfiguration?.menu
        let opensPicker = chipConfiguration?.opensPicker == true
        menu = nil
        showsMenuAsPrimaryAction = false
        isEnabled = refuses || opensPicker || model != nil
    }

    private func makeMenu(_ model: AgentInputMenu) -> UIMenu {
        let chip = self.chip
        return UIMenu(model) { [weak self] key in self?.onSelect?(key, chip) }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        iconView.frame = labelFrame
        if chipConfiguration?.ring != nil {
            let split = ChipRingLayout(content: labelFrame, labelHeight: labelSize.height)
            ringView.frame = split.ring
            label.frame = split.label
        } else {
            label.frame = labelFrame
        }
    }

    override var isHighlighted: Bool {
        didSet { label.alpha = isHighlighted ? 0.7 : 1; iconView.alpha = label.alpha; ringView.alpha = label.alpha }
    }

    /// `hitSlop={6}`.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        bounds.insetBy(dx: -6, dy: -6).contains(point)
    }
}

/// The compact card's options button: the chips, which the full card shows
/// in its row, as one native menu, each as its chip would act. A chip with
/// a menu is a submenu named for the chip and what it is set to; opening
/// it is that chip's menu opening. One that opens its owner's picker is a
/// row that does. One with neither is a dimmed row. Under
/// `refusesControls` a press shakes it, as the chips would.
final class ComposerOptionsButton: UIButton {
    var onSelect: ((String, AgentInputChip) -> Void)?
    var onPress: ((AgentInputChip) -> Void)?
    var onMenu: ((AgentInputChip) -> Void)?
    var onRefuse: (() -> Void)?
    var onOpen: (() -> Void)?
    var refuses = false {
        didSet {
            guard refuses != oldValue else { return }
            applyMenu()
        }
    }
    private var chips: [(AgentInputChip, AgentInputChipConfiguration)] = []
    /// It opens with no chips: its menu holds the way back to the full card.
    var opensEmpty = false
    private let iconView = IconView(.ionicons("options-outline"), size: AgentInputCardLayout.Metrics.expandIconSize, tint: Palette.text)

    override init(frame: CGRect) {
        super.init(frame: frame)
        iconView.isUserInteractionEnabled = false
        addSubview(iconView)
        // Listed top-down in the row's order, as the chips' menus are.
        preferredMenuElementOrder = .fixed
        addTarget(self, action: #selector(tapped), for: .touchUpInside)
        isHidden = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    func configure(_ chips: [(AgentInputChip, AgentInputChipConfiguration)]) {
        guard !chips.elementsEqual(self.chips, by: { $0.0 == $1.0 && $0.1 == $1.1 }) else { return }
        self.chips = chips
        applyMenu()
    }

    @objc private func tapped() {
        if refuses {
            AgentInputCardView.shake(self, .refusal)
            onRefuse?()
        } else if !chips.isEmpty || opensEmpty {
            onOpen?()
        }
    }

    private func applyMenu() {
        menu = nil
        showsMenuAsPrimaryAction = false
    }

    private func makeMenu() -> UIMenu {
        UIMenu(children: chips.map { chip, configuration in
            if configuration.opensPicker {
                return UIAction(title: configuration.accessibilityLabel) { [weak self] _ in self?.onPress?(chip) }
            }
            guard let model = configuration.menu else {
                return UIAction(title: configuration.accessibilityLabel, attributes: .disabled) { _ in }
            }
            let items = UIMenu(model) { [weak self] key in self?.onSelect?(key, chip) }.children
            // Its rows load as the submenu opens: the chip's menu opening.
            let opening = UIDeferredMenuElement.uncached { [weak self] completion in
                self?.onMenu?(chip)
                completion(items)
            }
            return UIMenu(title: configuration.accessibilityLabel, children: [opening])
        })
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = bounds.height / 2
        iconView.frame = bounds
    }
}

/// The round send / stop button (`mobilePrimaryButton`): 42pt.
final class ComposerPrimaryButton: ComposerPressableButton {
    private let flashOverlay = UIView()
    private let iconView = IconView(size: AgentInputCardLayout.Metrics.primaryIconSize)
    /// Stop's rounded square, in place of the icon.
    let stopView = StopGlyphView(glyphSize: AgentInputCardLayout.Metrics.primaryIconSize)
    private let spinner = UIActivityIndicatorView(style: .medium)
    private var action: AgentInputPrimaryAction = .idle
    private var style: AgentInputPrimaryStyle = .standard
    private var busy = false
    /// On glass the white fill washes out: send, record and stop take
    /// the glass control's fill, a step off the card.
    var inked = false {
        didSet { if inked != oldValue { applyColors() } }
    }
    /// On glass the microphone is a bare glyph, no disc under it.
    var bareRecord = false {
        didSet { if bareRecord != oldValue { applyColors() } }
    }
    private var configured = false

    /// The refusal wash's alpha, drawn under the glyph on Stop only.
    var flash: CGFloat = 0 {
        didSet { applyFlash() }
    }

    override init(frame: CGRect) {
        super.init(frame: frame)
        clipsToBounds = true
        flashOverlay.isUserInteractionEnabled = false
        addSubview(flashOverlay)
        addSubview(iconView)
        stopView.isHidden = true
        addSubview(stopView)
        spinner.hidesWhenStopped = true
        addSubview(spinner)
        isAccessibilityElement = true
        accessibilityTraits = .button
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in
            self.applyColors()
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    func configure(action: AgentInputPrimaryAction, style: AgentInputPrimaryStyle, busy: Bool, accessibilityLabel: String?) {
        // Send to stop, or to the microphone, and back is the one button
        // changing its glyph, so the glyph changes in place: the old one
        // fades out, then the new one fades in.
        let old = configured ? glyph : nil
        let wasBusy = self.busy
        let wasConfigured = configured
        configured = true
        self.action = action
        self.style = style
        self.busy = busy
        switch action {
        case .stop, .record:
            // Stop draws its square; the microphone over the button its
            // own glyph. Send's arrow is left to fade away.
            break
        case .blocked:
            iconView.icon = .ionicons("lock-closed")
            iconView.size = AgentInputCardLayout.Metrics.lockIconSize
        case .send, .idle:
            // HomeDock draws Ionicons' arrow; AgentInput Octicons'.
            iconView.icon = style == .newSession ? .ionicons("arrow-up") : .octicons("arrow-up")
            iconView.size = AgentInputCardLayout.Metrics.primaryIconSize
        }
        // `disabled={!canPressSendButton}`: idle can't be pressed, nor can
        // anything while a stop is in flight.
        isEnabled = !busy && action != .idle
        accessibilityTraits = isEnabled ? .button : [.button, .notEnabled]
        if busy {
            spinner.startAnimating()
        } else {
            spinner.stopAnimating()
        }
        self.accessibilityLabel = accessibilityLabel ?? (action == .stop ? Strings.Composer.stop : Strings.Composer.send)
        if wasConfigured, glyph === old, busy == wasBusy {
            // The same glyph (a keystroke more to send): one still fading
            // in keeps fading.
            applyColors()
        } else {
            showGlyph(from: old, animated: wasConfigured && !busy && !wasBusy && window != nil)
        }
    }

    /// What the action draws: the icon, stop's square, or nothing under
    /// the chat's microphone (`.record`), which draws its own glyph on
    /// this fill.
    private var glyph: UIView? {
        switch action {
        case .stop: stopView
        case .record: nil
        default: iconView
        }
    }

    /// The glyph the action draws, in place. `old`, the one going away,
    /// fades out, and only then the new one fades in, so the two never
    /// overlap; the fill changes across both. A glyph caught on its way
    /// out turns back from where it is, so typing and deleting fast never
    /// jumps.
    private func showGlyph(from old: UIView?, animated: Bool) {
        let new = glyph
        guard animated, old !== new else {
            for view in [iconView, stopView] as [UIView] {
                view.layer.removeAllAnimations()
                view.alpha = 1
                view.isHidden = busy || view !== new
            }
            applyColors()
            return
        }
        if let new {
            let fresh = new.isHidden
            if fresh {
                new.isHidden = false
                new.alpha = 0
            }
            AgentInputPrimaryGlyphMotion.fade(new, in: true, fromCurrentState: !fresh)
        }
        if let old {
            AgentInputPrimaryGlyphMotion.fade(old, in: false) {
                // A later change may have made the old glyph the shown one again.
                guard old !== self.glyph else { return }
                old.isHidden = true
                old.alpha = 1
            }
        }
        UIView.animate(
            withDuration: AgentInputPrimaryGlyphMotion.fadeOut + AgentInputPrimaryGlyphMotion.fadeIn,
            delay: 0,
            options: [.beginFromCurrentState, .allowUserInteraction],
            animations: applyColors
        )
    }

    private func applyColors() {
        layer.borderWidth = 0
        flashOverlay.backgroundColor = UIColor(Palette.composerPrimaryFlash)
        applyFlash()
        if style == .newSession {
            // HomeDock's 'busy' is its own action, on the unfilled button.
            let filled = !busy && (action == .send || action == .stop)
            backgroundColor = UIColor(filled ? Palette.composerNewSessionPrimaryFill : Palette.surfaceHighest)
            iconView.tintColor = UIColor(filled ? Palette.composerNewSessionPrimaryIcon : Palette.textSecondary)
            stopView.tintColor = iconView.tintColor
            spinner.color = UIColor(Palette.textSecondary)
            return
        }
        // Stop first: a blank composer on a non-steerable agent is both
        // blocked and abortable, and must not look locked.
        switch action {
        case .stop:
            // Send's fill and tint: the one button, its glyph changed.
            backgroundColor = UIColor(inked ? Palette.composerGlassControl : Palette.composerControl)
            stopView.tintColor = UIColor(Palette.text)
        case .blocked:
            backgroundColor = UIColor(Palette.surfaceHigh)
            layer.borderWidth = 1
            layer.borderColor = UIColor(Palette.legacyDivider).resolvedColor(with: traitCollection).cgColor
            iconView.tintColor = UIColor(Palette.textSecondary)
        case .record where bareRecord:
            backgroundColor = .clear
        case .send, .record:
            backgroundColor = UIColor(inked ? Palette.composerGlassControl : Palette.composerControl)
            iconView.tintColor = UIColor(Palette.text)
        case .idle:
            backgroundColor = UIColor(Palette.composerPrimaryInactive)
            iconView.tintColor = UIColor(Palette.textSecondary)
        }
        spinner.color = UIColor(Palette.text)
    }

    private func applyFlash() {
        flashOverlay.isHidden = action != .stop || (busy && style == .newSession)
        flashOverlay.alpha = flash
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        layer.cornerRadius = bounds.height / 2
        flashOverlay.frame = bounds
        // Bounds and centre, not frame: a glyph may be mid-scale.
        let center = CGPoint(x: bounds.midX, y: bounds.midY)
        for glyph in [iconView, stopView] as [UIView] {
            glyph.bounds = CGRect(origin: .zero, size: bounds.size)
            glyph.center = center
        }
        spinner.center = center
    }
}

extension AgentInputPrimaryGlyphMotion {
    /// `view` fading out at once, or in once the glyph it replaces is gone,
    /// from wherever an earlier change left it. A glyph just unhidden at
    /// zero fades from zero: its layer on screen still has the alpha it
    /// was hidden with.
    @MainActor
    static func fade(_ view: UIView, in shows: Bool, fromCurrentState: Bool = true, completion: (() -> Void)? = nil) {
        var options: UIView.AnimationOptions = [.allowUserInteraction, shows ? .curveEaseOut : .curveEaseIn]
        if fromCurrentState { options.insert(.beginFromCurrentState) }
        UIView.animate(
            withDuration: shows ? fadeIn : fadeOut,
            delay: shows ? fadeOut : 0,
            options: options,
            animations: { view.alpha = shows ? 1 : 0 },
            completion: { _ in completion?() }
        )
    }
}

/// A container that takes no touches itself, only its subviews'.
final class PassthroughView: UIView {
    override func hitTest(_ point: CGPoint, with event: UIEvent?) -> UIView? {
        let hit = super.hitTest(point, with: event)
        return hit === self ? nil : hit
    }
}

/// AgentInputAttachmentStrip: 64pt thumbnails in a horizontal scroll, each
/// with a remove button hanging over its corner. The scroll view clips, as
/// React Native's does; `insets` leave the buttons room inside it.
final class AttachmentStripView: UIScrollView {
    var onRemove: ((String) -> Void)?
    /// A picture finished going.
    var onGone: (() -> Void)?

    var insets: AgentInputCardLayout.AttachmentInsets = .panel {
        didSet { if insets != oldValue { setNeedsLayout() } }
    }

    var attachments: [AgentInputAttachmentPreview] = [] {
        didSet {
            guard attachments != oldValue else { return }
            rebuild()
        }
    }

    private var thumbnails: [AttachmentThumbnailView] = []
    /// Come in since the last layout: they grow in where they land.
    private var arriving: Set<ObjectIdentifier> = []
    private var animatesNext = false

    override init(frame: CGRect) {
        super.init(frame: frame)
        showsHorizontalScrollIndicator = false
        showsVerticalScrollIndicator = false
        alwaysBounceHorizontal = false
        clipsToBounds = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    /// Telegram's input panel: a picture that comes in grows from the
    /// middle of its place as it fades in, one that goes shrinks and fades
    /// where it was, and the rest slide to their new places, on the
    /// 0.4 s `.spring` curve. Only on screen; a draft restored arrives as it is.
    private func rebuild() {
        let animated = window != nil
        let existing = Dictionary(thumbnails.map { ($0.attachment.id, $0) }, uniquingKeysWith: { first, _ in first })
        var next: [AttachmentThumbnailView] = []
        for attachment in attachments {
            if let view = existing[attachment.id], view.attachment == attachment {
                next.append(view)
            } else if let view = existing[attachment.id], view.attachment.preparing || attachment.uploadProgress != nil {
                // Read: the picture takes its thumbnail's place, where it is.
                view.attachment = attachment
                next.append(view)
            } else {
                let view = AttachmentThumbnailView(attachment: attachment)
                view.onRemove = { [weak self] id in self?.onRemove?(id) }
                addSubview(view)
                next.append(view)
                if animated { arriving.insert(ObjectIdentifier(view)) }
            }
        }
        let kept = Set(next.map(ObjectIdentifier.init))
        for view in thumbnails where !kept.contains(ObjectIdentifier(view)) {
            guard animated else {
                view.removeFromSuperview()
                continue
            }
            view.isUserInteractionEnabled = false
            let animator = UIViewPropertyAnimator(duration: Self.duration, timingParameters: AttachMenuSprings.openCurve())
            animator.addAnimations {
                view.alpha = 0
                view.transform = CGAffineTransform(scaleX: 0.2, y: 0.2)
            }
            animator.addCompletion { [weak self] _ in
                view.removeFromSuperview()
                self?.onGone?()
            }
            animator.startAnimation()
        }
        thumbnails = next
        animatesNext = animated
        setNeedsLayout()
    }

    private static let duration: TimeInterval = 0.4

    override func layoutSubviews() {
        super.layoutSubviews()
        let placed = AgentInputCardLayout.attachmentThumbnails(count: thumbnails.count, insets: insets)
        let animated = animatesNext
        animatesNext = false
        var moves: [() -> Void] = []
        for (view, frame) in zip(thumbnails, placed.frames) {
            if arriving.remove(ObjectIdentifier(view)) != nil {
                UIView.performWithoutAnimation {
                    view.setLayoutFrame(frame)
                    view.alpha = 0
                    view.transform = CGAffineTransform(scaleX: 0.2, y: 0.2)
                }
                moves.append {
                    view.alpha = 1
                    view.transform = .identity
                }
            } else if animated, view.transform == .identity {
                moves.append { view.setLayoutFrame(frame) }
            } else {
                view.setLayoutFrame(frame)
            }
        }
        contentSize = CGSize(width: placed.contentWidth, height: bounds.height)
        guard !moves.isEmpty else { return }
        let animator = UIViewPropertyAnimator(duration: Self.duration, timingParameters: AttachMenuSprings.openCurve())
        animator.addAnimations { moves.forEach { $0() } }
        animator.isUserInteractionEnabled = true
        animator.startAnimation()
    }

    /// For tests: the thumbnails as drawn, those on their way out too.
    var drawnThumbnails: [UIView] { subviews.filter { $0 is AttachmentThumbnailView } }
}

/// One thumbnail: the picture (cover, radius 8) in a 1pt divider ring,
/// and an 18pt remove button. A video's is its first frame, with what says
/// so and its length in the corner.
final class AttachmentThumbnailView: UIView {
    var attachment: AgentInputAttachmentPreview {
        didSet {
            guard attachment != oldValue else { return }
            if attachment.fileURL != oldValue.fileURL { load() }
            applyVideo()
            applyPreparing()
        }
    }
    var onRemove: ((String) -> Void)?
    private let imageView = UIImageView()
    /// A video's badge, and the length its file gave.
    private(set) var videoBadge: AttachmentVideoBadgeView?
    private var measured: TimeInterval?
    /// The picture as it is drawn, for tests.
    var shownImage: UIImage? { imageView.image }
    /// Telegram's ring, turning while the picture is still being read.
    private var progress: MediaRingView?
    /// The ring is a view of its own under the remove button: a layer's
    /// border is drawn over its sublayers, and would cross the button.
    private let ring = UIView()
    private let removeButton = ComposerIconButton(icon: .ionicons("close"), size: AgentInputCardLayout.Metrics.attachmentRemoveIconSize)

    init(attachment: AgentInputAttachmentPreview) {
        self.attachment = attachment
        super.init(frame: .zero)
        layer.cornerRadius = AgentInputCardLayout.Metrics.attachmentRadius
        imageView.contentMode = .scaleAspectFill
        imageView.clipsToBounds = true
        imageView.layer.cornerRadius = AgentInputCardLayout.Metrics.attachmentRadius
        imageView.alpha = 0
        addSubview(imageView)
        ring.layer.cornerRadius = AgentInputCardLayout.Metrics.attachmentRadius
        ring.layer.borderWidth = AgentInputCardLayout.Metrics.attachmentBorder
        ring.isUserInteractionEnabled = false
        addSubview(ring)
        removeButton.backgroundColor = UIColor(Palette.surfaceHigh)
        removeButton.addTarget(self, action: #selector(removeTapped), for: .touchUpInside)
        removeButton.accessibilityIdentifier = "composer-attachment-remove"
        addSubview(removeButton)
        accessibilityIdentifier = "composer-attachment"
        applyColors()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in
            self.applyColors()
        }
        load()
        applyVideo()
        applyPreparing()
    }

    /// The badge, with the length once it is known.
    private func applyVideo() {
        guard attachment.isVideo else {
            videoBadge?.removeFromSuperview()
            videoBadge = nil
            return
        }
        let badge = videoBadge ?? AttachmentVideoBadgeView()
        if videoBadge == nil {
            videoBadge = badge
            insertSubview(badge, belowSubview: ring)
        }
        badge.length = (attachment.duration ?? measured).map { LibraryPickerLayout.duration(seconds: $0) }
        accessibilityLabel = badge.length.map { Strings.Library.video($0, index: nil) } ?? attachment.name
        setNeedsLayout()
    }

    private func applyPreparing() {
        removeButton.isHidden = !attachment.canRemove
        if attachment.preparing || attachment.uploadProgress != nil {
            let ring = progress ?? MediaRingView()
            if progress == nil {
                progress = ring
                insertSubview(ring, belowSubview: self.ring)
                setNeedsLayout()
            }
            if let fraction = attachment.uploadProgress {
                ring.set(fraction >= 1 ? .done : fraction > 0 ? .progress(fraction) : .waiting, animated: true)
                accessibilityValue = "\(Int(fraction * 100))%"
            } else {
                ring.set(.waiting, animated: false)
                accessibilityValue = Strings.SessionDetail.loading
            }
        } else if let ring = progress {
            progress = nil
            accessibilityValue = nil
            UIView.animate(withDuration: 0.2) { ring.alpha = 0 } completion: { _ in ring.removeFromSuperview() }
        }
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) {
        fatalError("init(coder:) is not supported")
    }

    private func applyColors() {
        ring.layer.borderColor = UIColor(Palette.legacyDivider).resolvedColor(with: traitCollection).cgColor
    }

    private func load() {
        let url = attachment.fileURL
        let side = AgentInputCardLayout.Metrics.attachmentSize * max(1, traitCollection.displayScale)
        if let mime = attachment.mimeType, !mime.hasPrefix("image/") {
            let video = mime.hasPrefix("video/")
            // Read from the library, a video keeps the thumbnail it came
            // with until its own frame is drawn, and if it can't be.
            if imageView.image == nil {
                imageView.image = UIImage.icon(.ionicons(video ? "videocam" : "document-outline"), size: AgentInputCardLayout.Metrics.attachmentSize)
                imageView.contentMode = .scaleAspectFit
                imageView.tintColor = UIColor(Palette.textSecondary)
                imageView.alpha = 1
            }
            if !video { accessibilityLabel = attachment.name }
            guard video else { return }
            Task { [weak self] in
                let (image, length) = await Self.poster(url, side: side)
                guard let self, attachment.fileURL == url else { return }
                measured = length
                applyVideo()
                guard let image else { return }
                imageView.image = image
                imageView.contentMode = .scaleAspectFill
                imageView.alpha = 1
            }
            return
        }
        Task { [weak self] in
            let image = await Task.detached(priority: .userInitiated) { () -> UIImage? in
                guard let image = UIImage(contentsOfFile: url.path) else { return nil }
                let scale = side / max(1, min(image.size.width, image.size.height))
                let size = CGSize(width: image.size.width * min(1, scale), height: image.size.height * min(1, scale))
                return image.preparingThumbnail(of: size) ?? image
            }.value
            guard let self, let image, attachment.fileURL == url else { return }
            self.imageView.image = image
            // expo-image's `transition={150}`.
            UIView.animate(withDuration: 0.15) { self.imageView.alpha = 1 }
        }
    }

    /// A video's first frame, upright and about as large as a tile
    /// `side` pixels wide fills with it, and its length: either nil when
    /// the file doesn't give it. Off the main thread.
    private nonisolated static func poster(_ url: URL, side: CGFloat) async -> (UIImage?, TimeInterval?) {
        let asset = AVURLAsset(url: url)
        let seconds = (try? await asset.load(.duration)).map(CMTimeGetSeconds).flatMap { $0.isFinite && $0 > 0 ? $0 : nil }
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: side * 2, height: side * 2)
        let frame = try? await generator.image(at: .zero)
        return (frame.map { UIImage(cgImage: $0.image) }, seconds)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        imageView.frame = bounds
        ring.frame = bounds
        progress?.frame = attachment.isVideo ? AgentInputCardLayout.attachmentVideoProgress : AgentInputCardLayout.attachmentProgress
        videoBadge?.place()
        removeButton.frame = AgentInputCardLayout.attachmentRemoveButton
    }

    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        super.point(inside: point, with: event) || (attachment.canRemove && removeButton.frame.insetBy(dx: -4, dy: -4).contains(point))
    }

    @objc private func removeTapped() {
        onRemove?(attachment.id)
    }
}

/// What says a thumbnail is a video (`AttachmentVideoBadge`): a camera
/// glyph and the length on a dark capsule.
final class AttachmentVideoBadgeView: UIView {
    var length: String? {
        didSet {
            guard length != oldValue else { return }
            label.text = length
            place()
        }
    }
    private let icon = UIImageView(image: UIImage.icon(.ionicons("videocam"), size: 12))
    private let label = UILabel()

    init() {
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        backgroundColor = UIColor(Palette.mediaBadge)
        icon.tintColor = UIColor(Palette.mediaBadgeText)
        icon.contentMode = .scaleAspectFit
        label.font = .monospacedDigitSystemFont(ofSize: 11, weight: .semibold)
        label.textColor = UIColor(Palette.mediaBadgeText)
        addSubview(icon)
        addSubview(label)
        accessibilityIdentifier = "composer-attachment-video"
        place()
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func place() {
        let layout = AgentInputCardLayout.AttachmentVideoBadge(length: length == nil ? nil : label.intrinsicContentSize)
        frame = layout.frame
        layer.cornerRadius = layout.frame.height / 2
        icon.frame = layout.icon
        label.isHidden = layout.length == nil
        label.frame = layout.length ?? .zero
    }
}
#endif
