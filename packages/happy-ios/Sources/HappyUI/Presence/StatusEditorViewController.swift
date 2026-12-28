#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Where a person writes their own status: the emoji and the words in one
/// card, the emoji to pick from under it, "Clear Status" while there is
/// one. Save shows it at once (`ProfileSource`) and goes back; a refusal
/// is said by the page it goes back to.
final class StatusEditorViewController: UIViewController, UITextFieldDelegate {
    private let source: ProfileSource
    /// The status to save, nil to clear it.
    private let onSave: (UserStatus?) -> Void
    private let opened: UserStatus?
    private(set) var emoji: String?

    private let card = DetailCardView()
    let emojiButton = UIButton(type: .system)
    let field = UITextField()
    private let clearCard = SettingsCardView()
    let grid = StickerGridView(style: .emoji)
    private(set) lazy var saveItem = UIBarButtonItem(title: Strings.OwnStatus.save, primaryAction: UIAction { [weak self] _ in self?.save() })

    init(source: ProfileSource, onSave: @escaping (UserStatus?) -> Void) {
        self.source = source
        self.onSave = onSave
        opened = source.state.status
        emoji = opened?.emoji
        super.init(nibName: nil, bundle: nil)
        title = Strings.OwnStatus.title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.settingsGround)
        view.accessibilityIdentifier = "status-editor"
        navigationItem.largeTitleDisplayMode = .never
        saveItem.style = .prominent
        saveItem.accessibilityIdentifier = "status-save"
        navigationItem.rightBarButtonItem = saveItem

        grid.collection.keyboardDismissMode = .onDrag
        grid.onPick = { [weak self] item in
            guard case .emoji(let emoji) = item else { return }
            self?.pick(emoji)
        }
        view.addSubview(grid)
        view.addSubview(card)

        emojiButton.titleLabel?.font = .systemFont(ofSize: 26)
        emojiButton.tintColor = UIColor(Palette.settingsSecondary)
        emojiButton.accessibilityIdentifier = "status-emoji"
        emojiButton.addAction(UIAction { [weak self] _ in self?.removeEmoji() }, for: .primaryActionTriggered)
        view.addSubview(emojiButton)

        field.font = SettingsCardView.RowView.titleFont
        field.textColor = UIColor(Palette.settingsText)
        field.tintColor = UIColor(Palette.settingsPrimary)
        field.placeholder = Strings.OwnStatus.placeholder
        field.text = opened?.text
        field.returnKeyType = .done
        field.clearButtonMode = .whileEditing
        field.accessibilityIdentifier = "status-text"
        field.delegate = self
        field.addAction(UIAction { [weak self] _ in self?.edited() }, for: .editingChanged)
        view.addSubview(field)

        clearCard.isHidden = opened == nil
        clearCard.accessibilityIdentifier = "status-clear"
        view.addSubview(clearCard)

        apply()
        let recent = source.settings?.recentEmoji ?? []
        Task { [weak self] in
            // The list is read from its text once, off the main thread.
            let groups = await Task.detached(priority: .userInitiated) { EmojiCatalog.shown(recent: recent) }.value
            self?.grid.show(groups.map { StickerGridSection(title: Strings.Stickers.group($0.kind), items: $0.emoji.map(StickerGridItem.emoji)) })
        }
    }

    // MARK: What is written

    /// Nil with neither an emoji nor words.
    var draft: UserStatus? {
        let status = UserStatus(emoji: emoji, text: UserStatus.line(field.text ?? ""))
        return status.isEmpty ? nil : status
    }

    func pick(_ emoji: String) {
        self.emoji = emoji
        if let settings = source.settings { settings.recentEmoji = EmojiCatalog.used(emoji, in: settings.recentEmoji) }
        apply()
    }

    private func removeEmoji() {
        guard emoji != nil else { return }
        emoji = nil
        apply()
    }

    private func edited() {
        // Never while an input method is still composing.
        if field.markedTextRange == nil, let text = field.text, text != UserStatus.cut(text) { field.text = UserStatus.cut(text) }
        apply()
    }

    private func apply() {
        emojiButton.setTitle(emoji, for: .normal)
        emojiButton.setImage(emoji == nil ? .icon(.ionicons("happy-outline"), size: 26) : nil, for: .normal)
        emojiButton.isUserInteractionEnabled = emoji != nil
        emojiButton.isAccessibilityElement = emoji != nil
        emojiButton.accessibilityLabel = Strings.OwnStatus.removeEmoji
        emojiButton.accessibilityValue = emoji
        saveItem.isEnabled = draft?.emoji != opened?.emoji || draft?.text ?? "" != opened?.text ?? ""
    }

    private func save() {
        finish(draft)
    }

    private func finish(_ status: UserStatus?) {
        field.resignFirstResponder()
        onSave(status)
        navigationController?.popViewController(animated: true)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return true
    }

    // MARK: Layout

    /// Turned, folded or resized, the system's controls may change sides.
    override func viewSafeAreaInsetsDidChange() {
        super.viewSafeAreaInsetsDidChange()
        view.setNeedsLayout()
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let layout = StatusEditorLayout(size: view.bounds.size, safeArea: LayoutInsets(view.safeAreaInsets), maxWidth: ContentWidth.maxWidth, clears: opened != nil)
        card.frame = layout.card
        emojiButton.frame = layout.emoji
        field.frame = layout.field
        if let clear = layout.clear {
            clearCard.frame = clear.frame
            clearCard.show([SettingsRow(id: "clear-status", title: Strings.OwnStatus.clear, accessory: .none, destructive: true, action: { [weak self] in self?.finish(nil) })], layout: clear)
        }
        grid.frame = layout.grid
        if grid.collection.contentInset.bottom != view.safeAreaInsets.bottom { grid.collection.contentInset.bottom = view.safeAreaInsets.bottom }
    }
}
#endif
