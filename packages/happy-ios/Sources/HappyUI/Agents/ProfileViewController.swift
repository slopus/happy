#if canImport(UIKit)
import HappyAnalytics
import HappyCore
import HappyLayout
import UIKit

/// The person's own profile on a paired computer, opened from Settings'
/// Profile row: their picture (else the placeholder their ID picks), large
/// and round, with "Change Photo" (the system's photo picker) under it, the
/// name as a field in a settings card, their status where the server keeps
/// one (`StatusEditorViewController`), and "Remove Photo" while there is a
/// picture. A change shows at once and stays until the computer answers
/// (`ProfileSource`); a failure puts the computer's back and says so.
final class ProfileViewController: UIViewController, UITextFieldDelegate, AnalyticsPlaced {
    var analyticsScreen: AnalyticsEvent.Screen? { .settingsProfile }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        placeDisappeared(analyticsScreen)
    }

    private let source: ProfileSource
    private let scroll = UIScrollView()
    private let avatar = UIImageView()
    private let livePlaceholder = AvatarPlaceholderSlot()
    private let changePhoto = UIButton(type: .system)
    /// Where the name is typed, over its card's row.
    let nameField = UITextField()
    private var cards: [SettingsCardView] = []
    private var rows: [[SettingsRow]] = []
    private var watch: Watch?
    private var appeared = false
    private lazy var photoPicker = ProfilePhotoPicker { [weak self] in self?.setPhoto($0) }

    /// What the page shows now, card by card: for the tests.
    var shownRowIDs: [[String]] { rows.map { $0.map(\.id) } }
    /// Runs the row `id`'s action, as a finger on it would.
    func tapRow(_ id: String) { rows.joined().first { $0.id == id }?.action?() }
    var shownPhoto: UIImage? { avatar.image === source.placeholder ? nil : avatar.image }
    /// What the circle shows: the photo, or the placeholder without one.
    var shownAvatar: UIImage? { avatar.image }

    init(source: ProfileSource) {
        self.source = source
        super.init(nibName: nil, bundle: nil)
        title = Strings.Profile.title
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(Palette.settingsGround)
        view.accessibilityIdentifier = "profile"
        navigationItem.largeTitleDisplayMode = .never
        scroll.alwaysBounceVertical = true
        scroll.keyboardDismissMode = .interactive
        view.addSubview(scroll)
        HeaderBar.edge(scroll, in: self)
        avatar.clipsToBounds = true
        avatar.layer.cornerRadius = ProfileLayout.Metrics.avatar / 2
        avatar.accessibilityIdentifier = "profile-avatar"
        livePlaceholder.liveHost = avatar
        avatar.isUserInteractionEnabled = true
        avatar.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(pickPhoto)))
        scroll.addSubview(avatar)
        changePhoto.setTitle(Strings.Profile.changePhoto, for: .normal)
        changePhoto.titleLabel?.font = SettingsCardView.RowView.titleFont
        changePhoto.tintColor = UIColor(Palette.textLink)
        changePhoto.accessibilityIdentifier = "profile-change-photo"
        changePhoto.addTarget(self, action: #selector(pickPhoto), for: .touchUpInside)
        scroll.addSubview(changePhoto)
        nameField.font = SettingsCardView.RowView.titleFont
        nameField.textColor = UIColor(Palette.settingsText)
        nameField.tintColor = UIColor(Palette.settingsPrimary)
        nameField.placeholder = Strings.Profile.name
        nameField.returnKeyType = .done
        nameField.autocapitalizationType = .words
        nameField.autocorrectionType = .no
        nameField.clearButtonMode = .whileEditing
        nameField.textContentType = .name
        nameField.accessibilityIdentifier = "profile-name"
        nameField.delegate = self
        watch = source.watch { [weak self] in self?.apply() }
    }

    override func viewWillAppear(_ animated: Bool) {
        super.viewWillAppear(animated)
        // Every time it shows, not only when the computer says so.
        source.refresh()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        placeAppeared(analyticsScreen)
        appeared = true
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        placeWillDisappear()
        // Going back keeps a name being typed.
        if nameField.isFirstResponder { nameField.resignFirstResponder() }
    }

    // MARK: Showing

    private func apply() {
        let state = source.state
        // Their own picture (dissolved in over its thumbhash), else the one
        // their ID picks, over an empty circle until it is decoded.
        let picture = source.photo ?? source.placeholder
        ImageFade.show(picture, in: avatar, fade: avatar.image != nil)
        avatar.contentMode = .scaleAspectFill
        avatar.backgroundColor = picture == nil ? UIColor(Palette.settingsAddFill) : nil
        livePlaceholder.animate(seed: source.photo == nil ? source.placeholderSeed : nil)
        // Never under the person's fingers.
        if !nameField.isFirstResponder, nameField.text != state.name { nameField.text = state.name }
        var rows: [[SettingsRow]] = [[SettingsRow(id: "profile-name", title: "", accessory: .none, action: { [weak self] in self?.nameField.becomeFirstResponder() })]]
        // Once read, so it never offers to set one that is there.
        if source.servesStatus(), state.profile != nil {
            rows.append([SettingsRow(id: "status", title: Strings.OwnStatus.title, value: Strings.OwnStatus.line(state.status) ?? Strings.OwnStatus.set, action: { [weak self] in self?.editStatus() })])
        }
        if state.hasPhoto {
            rows.append([SettingsRow(id: "remove-photo", title: Strings.Profile.removePhoto, accessory: .none, destructive: true, action: { [weak self] in self?.removePhoto() })])
        }
        let values = rows.map { $0.map(\.value) }
        guard rows.map({ $0.map(\.id) }) != shownRowIDs || values != self.rows.map({ $0.map(\.value) }) || cards.isEmpty else { return }
        self.rows = rows
        while cards.count < rows.count { let card = SettingsCardView(); scroll.insertSubview(card, belowSubview: changePhoto); cards.append(card) }
        while cards.count > rows.count { cards.removeLast().removeFromSuperview() }
        if nameField.superview == nil { scroll.addSubview(nameField) }
        // Asked for by itself: a value alone changes no subview.
        view.setNeedsLayout()
        if appeared { UIView.animate(withDuration: 0.2) { self.view.layoutIfNeeded() } }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        scroll.frame = view.bounds
        let width = scroll.readableColumn(width: view.bounds.width)
        let specs = rows.map { card in
            card.map { SettingsLayout.RowSpec(hasIcon: $0.hasIcon, valueWidth: SettingsCardView.valueWidth($0.value), accessory: $0.accessory) }
        }
        let layout = ProfileLayout(width: width, buttonWidth: changePhoto.titleLabel?.intrinsicContentSize.width ?? 0, cards: specs)
        avatar.frame = layout.avatar
        changePhoto.frame = layout.changePhoto
        nameField.frame = layout.nameField
        for (index, card) in cards.enumerated() where layout.cards.indices.contains(index) {
            card.frame = layout.cards[index].frame
            card.show(rows[index], layout: layout.cards[index])
        }
        scroll.contentSize = CGSize(width: width, height: layout.contentHeight)
    }

    // MARK: Name

    func textFieldDidBeginEditing(_ textField: UITextField) {
        Analytics.shared.controlUsed(.profileEditName, on: .settingsProfile)
    }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        textField.resignFirstResponder()
        return true
    }

    func textFieldDidEndEditing(_ textField: UITextField) {
        let name = (textField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        // A name can't be cleared: an empty field shows the name again.
        guard !name.isEmpty, name != source.state.name else {
            textField.text = source.state.name
            return
        }
        textField.text = name
        save(name)
    }

    /// Shown at once by the source; an alert if the computer refuses it.
    private func save(_ name: String) {
        Haptics.play(.renamed)
        let attempt = Analytics.shared.configStarted(.profileSave, on: .settingsProfile)
        let saving = source.rename(name)
        Task { [weak self, source] in
            do {
                try await saving.value
                attempt.succeeded()
            } catch {
                attempt.ended(error)
                guard let self else { return }
                if !nameField.isFirstResponder { nameField.text = source.state.name }
                fail(Strings.Profile.couldNotSave, error)
            }
        }
    }

    // MARK: Status

    private func editStatus() {
        if nameField.isFirstResponder { nameField.resignFirstResponder() }
        navigationController?.pushViewController(StatusEditorViewController(source: source) { [weak self] in self?.setStatus($0) }, animated: true)
    }

    private func setStatus(_ status: UserStatus?) {
        let saving = source.setStatus(status)
        Task { [weak self] in
            do { try await saving.value } catch { self?.fail(Strings.OwnStatus.couldNotSave, error) }
        }
    }

    private func fail(_ title: String, _ error: Error) {
        // Refused before the editor has slid away: said once it has.
        let waits = navigationController?.transitionCoordinator?.animate(alongsideTransition: nil) { [weak self] _ in self?.say(title, error) }
        if waits != true { say(title, error) }
    }

    private func say(_ title: String, _ error: Error) {
        let message = Store.describe(error)
        // Gone back already: Settings is where it is said.
        let host = view.window != nil ? self : navigationController?.topViewController ?? self
        guard host.view.window != nil, host.presentedViewController == nil else { return }
        Alerts.show(title, message.isEmpty ? error.localizedDescription : message, on: host)
    }

    // MARK: Photo

    @objc private func pickPhoto() {
        if nameField.isFirstResponder { nameField.resignFirstResponder() }
        Analytics.shared.controlUsed(.profileEditPhoto, on: .settingsProfile)
        photoPicker.present(from: self)
    }

    func setPhoto(_ image: UIImage) {
        let attempt = Analytics.shared.configStarted(.profilePhotoChange, on: .settingsProfile)
        let saving = source.setPhoto(image)
        Task { [weak self] in
            do {
                try await saving.value
                attempt.succeeded()
            } catch {
                attempt.ended(error)
                self?.fail(Strings.Profile.couldNotChangePhoto, error)
            }
        }
    }

    private func removePhoto() {
        Analytics.shared.controlUsed(.profileEditPhoto, on: .settingsProfile)
        let attempt = Analytics.shared.configStarted(.profilePhotoChange, on: .settingsProfile)
        let removing = source.removePhoto()
        Task { [weak self] in
            do {
                try await removing.value
                attempt.succeeded()
            } catch {
                attempt.ended(error)
                self?.fail(Strings.Profile.couldNotRemovePhoto, error)
            }
        }
    }
}

#endif
