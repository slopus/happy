#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The emoji and stickers of one screen's composer, where the server has
/// stickers (`capabilities.stickers`) and says this member has one to send
/// (`StickerShelf.available`): the card's smiley, the panel it
/// opens in the keyboard's place, the stickers offered for a draft of one
/// emoji, and the preview of a held one. Without either the card
/// is as it was.
///
/// The panel is the text view's `inputView`, so the composer, the list and
/// everything riding the keyboard follow it as they follow the keyboard.
@MainActor
final class StickerComposer: NSObject, UIGestureRecognizerDelegate {
    private let session: Session
    private let card: AgentInputCardView
    private weak var host: UIViewController?
    /// Over the composer; the host places it with `place` and carries it
    /// with the keyboard.
    let offer = StickerOfferView()
    /// Sends one now: the draft and what is attached stay as they are.
    var onSend: ((Sticker) -> Void)?
    /// What it shows over the card changed: lay the screen out again.
    var onChange: (() -> Void)?
    /// This is the conversation the line about new stickers would open.
    var isAssistant: () -> Bool = { false }

    /// A forward waits on the composer, which no sticker goes with: only
    /// emoji are offered until it is sent or let go.
    var forwards = false {
        didSet {
            guard forwards != oldValue else { return }
            held(nil)
            panel?.offersStickers = !forwards
            textChanged()
        }
    }

    /// The server has stickers: its shelf is followed.
    private var follows = false
    /// The ways to send show: it has them, and one for this member.
    private(set) var served = false
    /// The panel is in the keyboard's place.
    private(set) var isOpen = false
    private(set) var state = StickerLibrary.State()
    private(set) var panel: StickerPanelView?
    private var homeWatch: Watch?
    private var following: Task<Void, Never>?
    private var preview: StickerPreviewView?
    private weak var searching: UIViewController?
    private let backToKeys = UITapGestureRecognizer()

    init(session: Session, card: AgentInputCardView, host: UIViewController) {
        self.session = session
        self.card = card
        self.host = host
        super.init()
        offer.images = session.images
        offer.onPick = { [weak self] sticker in
            guard let self else { return }
            // The sticker stands for the emoji typed.
            self.card.setText("", selection: NSRange(location: 0, length: 0))
            send(sticker)
        }
        backToKeys.addTarget(self, action: #selector(tappedText))
        backToKeys.cancelsTouchesInView = false
        backToKeys.delegate = self
        card.textView.addGestureRecognizer(backToKeys)
        NotificationCenter.default.addObserver(self, selector: #selector(announced(_:)), name: UIResponder.keyboardWillChangeFrameNotification, object: nil)
    }

    deinit { following?.cancel() }

    /// Once the host's view is loaded.
    func start() {
        guard homeWatch == nil else { return }
        homeWatch = session.watchHome { [weak self] home in self?.follow(home.serves(StickerLibrary.capability)) }
    }

    /// The ways to send come or go, live: an open panel closes as the
    /// person closes it, and the draft stays.
    private func serve(_ next: Bool) {
        guard next != served else { return }
        served = next
        if !next {
            close()
            searching?.dismiss(animated: true)
        }
        card.configuration.showsEmoji = next
    }

    /// One on its way out keeps what it showed, as when the person closes
    /// it; `open` gives it what there is then.
    private func showPanel() {
        if served { panel?.show(state, chief: session.chiefName) }
    }

    private func follow(_ next: Bool) {
        guard next != follows else {
            // The Chief of Staff may have another name.
            showPanel()
            return
        }
        follows = next
        if next {
            let library = session.engine.stickers
            following = Task { [weak self] in
                for await state in await library.states() {
                    guard let self, !Task.isCancelled else { return }
                    let refused = state.refused > self.state.refused
                    self.state = state
                    serve(state.shelf.available)
                    if refused { sayGone() }
                    showPanel()
                    textChanged()
                }
            }
        } else {
            following?.cancel()
            following = nil
            state = StickerLibrary.State()
            serve(false)
            textChanged()
        }
    }

    // MARK: The panel

    /// The smiley: the panel in the keyboard's place, or the keyboard back.
    func toggle() {
        if isOpen { close() } else { open() }
    }

    func open() {
        guard served, !isOpen, let host, host.viewIfLoaded?.window != nil else { return }
        let panel = panel ?? makePanel()
        panel.show(state, chief: session.chiefName)
        panel.show(recentEmoji: session.localSettings.recentEmoji)
        panel.showsStickers = session.localSettings.composerPanelStickers
        panel.scrollToTop()
        let input = holder(of: panel, in: host.view)
        isOpen = true
        KeyboardHeightWatch.shared.panel = panel
        KeyboardHeightWatch.shared.asks = input.size.height
        hasCleared = false
        card.configuration.emojiPanelUp = true
        KeyboardHeightWatch.shared.swaps()
        clearShortcuts()
        card.textView.inputView = input
        if card.textView.isFirstResponder { swap() } else { card.focus() }
        // It wouldn't focus: nothing is up.
        if !card.textView.isFirstResponder { close() }
    }

    /// The system's keyboard takes its place back, where the card has the
    /// caret; else nothing does.
    func close() {
        guard isOpen else { return }
        isOpen = false
        KeyboardHeightWatch.shared.panel = nil
        KeyboardHeightWatch.shared.asks = nil
        held(nil)
        card.configuration.emojiPanelUp = false
        KeyboardHeightWatch.shared.swaps()
        restoreShortcuts()
        card.textView.inputView = nil
        if card.textView.isFirstResponder { swap() }
    }

    /// An iPad's bar of shortcuts over the keys. The keyboard's height has it
    /// counted, and it would stand on top of the panel, which is as tall.
    private var shortcuts: (leading: [UIBarButtonItemGroup], trailing: [UIBarButtonItemGroup])?

    private func clearShortcuts() {
        guard shortcuts == nil else { return }
        let item = card.textView.inputAssistantItem
        shortcuts = (item.leadingBarButtonGroups, item.trailingBarButtonGroups)
        item.leadingBarButtonGroups = []
        item.trailingBarButtonGroups = []
    }

    private func restoreShortcuts() {
        guard let shortcuts else { return }
        self.shortcuts = nil
        let item = card.textView.inputAssistantItem
        item.leadingBarButtonGroups = shortcuts.leading
        item.trailingBarButtonGroups = shortcuts.trailing
    }

    /// The emoji keyboard leaves its search field standing over the panel,
    /// which is then announced taller than it asked to be: loading the input
    /// views once more takes the field away.
    private var hasCleared = false

    @objc private func announced(_ note: Notification) {
        guard isOpen, !hasCleared, let input, let window = card.window, note.userInfo?[UIResponder.keyboardIsLocalUserInfoKey] as? Bool != false,
              let end = note.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect,
              let tall = KeyboardHeights.docked(end, screen: window.screen.bounds), tall > input.size.height + 1 else { return }
        hasCleared = true
        DispatchQueue.main.async { [weak self] in
            KeyboardHeightWatch.shared.asks = nil
            guard let self, isOpen else { return }
            swap()
        }
    }

    private func swap() {
        KeyboardHeightWatch.shared.swaps()
        card.textView.reloadInputViews()
    }

    /// The card's caret came or went: the panel goes with it.
    func focusChanged() {
        if !card.isTextFocused { close() }
    }

    private func makePanel() -> StickerPanelView {
        let panel = StickerPanelView(images: session.images)
        panel.offersStickers = !forwards
        panel.onEmoji = { [weak self] emoji in self?.insert(emoji) }
        panel.onDelete = { [weak self] in self?.card.textView.deleteBackward() }
        panel.onSticker = { [weak self] sticker in self?.send(sticker) }
        panel.onSearch = { [weak self] in self?.search() }
        panel.onAssistant = { [weak self] in self?.openAssistant() }
        panel.onHold = { [weak self] sticker in self?.held(sticker) }
        panel.onTab = { [weak self] stickers in self?.session.localSettings.composerPanelStickers = stickers }
        self.panel = panel
        return panel
    }

    /// As tall as the keyboard last was on this shape of screen, so nothing
    /// over it moves as they swap.
    private func height(in view: UIView) -> CGFloat {
        guard let window = view.window else { return StickerPanelLayout.estimate(size: view.bounds.size, safeBottom: 0) }
        return KeyboardHeightWatch.shared.height(in: window) ?? StickerPanelLayout.estimate(size: window.bounds.size, safeBottom: window.safeAreaInsets.bottom)
    }

    /// What holds the panel, of the size it was last given; its own frame is
    /// the system's to set.
    private(set) var input: StickerPanelInput?

    /// The same one while the size is, else another.
    private func holder(of panel: StickerPanelView, in view: UIView) -> StickerPanelInput {
        let size = CGSize(width: view.bounds.width, height: height(in: view))
        if let input, abs(input.size.width - size.width) <= 1, abs(input.size.height - size.height) <= 1 { return input }
        let next = StickerPanelInput(panel, size: size)
        input = next
        return next
    }

    /// The screen turned, or its hinge moved: the panel takes its new height.
    private func resize(in view: UIView) {
        guard isOpen, let panel, view.window != nil else { return }
        let next = holder(of: panel, in: view)
        guard next !== card.textView.inputView else { return }
        if KeyboardHeightWatch.shared.asks != nil { KeyboardHeightWatch.shared.asks = next.size.height }
        card.textView.inputView = next
        card.textView.reloadInputViews()
    }

    /// A tap in the words brings the keyboard back, to type there.
    @objc private func tappedText() { close() }

    func gestureRecognizerShouldBegin(_ gestureRecognizer: UIGestureRecognizer) -> Bool { gestureRecognizer !== backToKeys || isOpen }
    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }

    // MARK: Picks

    private func insert(_ emoji: String) {
        card.textView.insertText(emoji)
        session.localSettings.recentEmoji = EmojiCatalog.used(emoji, in: session.localSettings.recentEmoji)
    }

    private func send(_ sticker: Sticker) {
        guard served, !forwards else { return }
        StickerImages.shared.prime(sticker, from: session.images)
        onSend?(state.shelf.sent(sticker))
        let library = session.engine.stickers
        Task { await library.used(sticker) }
    }

    private func search() {
        guard let host, host.presentedViewController == nil else { return }
        let page = StickerSearchViewController(shelf: state.shelf, images: session.images) { [weak self] sticker in
            host.dismiss(animated: true)
            self?.send(sticker)
        }
        let navigation = StickerSearchNavigation(rootViewController: page)
        navigation.onGone = { [weak self] in self?.open() }
        searching = navigation
        host.present(navigation, animated: true)
    }

    /// Who makes stickers: their conversation, or its keyboard from there.
    private func openAssistant() {
        guard let host else { return }
        if isAssistant() { return close() }
        guard let chat = ChiefOfStaffAsk.chat(session: session, snapshot: session.snapshot) else { return }
        card.blur()
        host.navigationController?.pushViewController(chat, animated: true)
    }

    /// The server no longer has a sticker just sent, or it isn't theirs.
    private func sayGone() {
        guard let host, host.viewIfLoaded?.window != nil, host.presentedViewController == nil else { return }
        Alerts.show(Strings.Common.error, Strings.Stickers.gone, on: host)
    }

    // MARK: A held sticker

    private func held(_ sticker: Sticker?) {
        guard let sticker, let view = host?.viewIfLoaded else {
            guard let preview else { return }
            self.preview = nil
            UIView.animate(withDuration: 0.15, animations: { preview.alpha = 0 }, completion: { _ in preview.removeFromSuperview() })
            return
        }
        if let preview { return preview.show(sticker) }
        let shown = StickerPreviewView(images: session.images)
        shown.frame = view.bounds
        // The screen keeps the composer on the panel, so what shows of the
        // conversation ends at its top.
        shown.covered = max(0, view.bounds.maxY - card.convert(card.bounds, to: view).minY)
        view.addSubview(shown)
        shown.show(sticker)
        preview = shown
        shown.alpha = 0
        UIView.animate(withDuration: 0.15) { shown.alpha = 1 }
    }

    // MARK: The offer

    /// The draft changed: one emoji alone offers the stickers it stands for.
    func textChanged() {
        let emoji = served && !forwards ? StickerSearch.singleEmoji(card.text) : nil
        if offer.show(emoji.map { Array(StickerSearch.matching($0, in: state.shelf).prefix(20)) } ?? []) { onChange?() }
    }

    func place(card frame: CGRect, top: CGFloat) {
        offer.place(card: frame, top: top)
        if let view = host?.viewIfLoaded { resize(in: view) }
    }
}

/// The search's sheet: tells when it is gone, so the panel comes back.
private final class StickerSearchNavigation: UINavigationController {
    var onGone: (() -> Void)?

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        guard isBeingDismissed else { return }
        onGone?()
        onGone = nil
    }
}

extension UIViewController {
    /// "View pack" for a message naming `packId`, where the server has it.
    func stickerPackItem(_ packId: String?, session: Session) -> MenuItem? {
        StickerRules.pack(packId, on: session.home).map { pack in
            MenuItem(title: Strings.Stickers.viewPack, icon: "albums-outline") { [weak self] in self?.openStickerPack(pack, session: session) }
        }
    }

    /// A pack a sent sticker names, on its own page.
    func openStickerPack(_ packId: String, session: Session) {
        view.endEditing(true)
        navigationController?.pushViewController(StickerPackViewController(session: session, packId: packId), animated: true)
    }
}
#endif
