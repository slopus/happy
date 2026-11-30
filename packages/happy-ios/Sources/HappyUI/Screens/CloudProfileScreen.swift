#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// Create your profile, as agreed with desktop: a Happy Cloud member's name
/// and picture, asked once, before a server that has neither opens. The
/// picture is round over Add photo (Change photo once there is one), the
/// person's placeholder until then with a camera badge; either opens the
/// photo picker Settings › Profile uses. The name is offered as Apple gave
/// it, else as the server suggests it, with the keyboard up.
///
/// Continue spins while `save` keeps the name, then the picture: the name
/// first, as the server refuses everything else until there is one, and on
/// until `finished` has opened the server. A name that isn't kept says so
/// under the field, in the same words whatever went wrong, in room kept for
/// it; a picture that isn't is said once the person has landed, and never
/// holds them up. Back leaves without saving anything.
final class CloudProfileViewController: CloudStageViewController, UITextFieldDelegate {
    /// Saves the name, then `photo` (JPEG) when there is one; throws when
    /// the name isn't saved, else answers whether the picture was.
    typealias Save = @MainActor (_ name: String, _ photo: Data?) async throws -> Bool

    private let save: Save
    /// The person's picture over the title. Its placeholder is picked by the
    /// server's identity, as the app seeds that server's own picture
    /// (`AgentConnections.placeholderSeed`), never a name, so a name offered
    /// late or typed never swaps it.
    let picture: CloudPictureSlot
    let nameField = CloudField(prefix: nil, placeholder: Strings.CloudConnect.profileNamePlaceholder)
    let status = CloudStageViewController.bodyLabel("")
    /// Told once: whether the picture was saved, or nil when the person
    /// left without saving. Continue spins until it returns.
    var finished: ((Bool?) async -> Void)?
    private var done = false

    init(context: AppContext, handle: String, prefill: String?, seed: String, save: @escaping Save) {
        let offered = prefill?.trimmingCharacters(in: .whitespacesAndNewlines)
        let named = offered?.isEmpty == false ? offered : nil
        self.save = save
        picture = CloudPictureSlot(seed: seed, round: true, add: Strings.CloudConnect.addPhoto, change: Strings.CloudConnect.changePhoto, id: "cloud-profile")
        super.init(context: context, scene: nil, title: Strings.CloudConnect.profileTitle, body: Strings.CloudConnect.profileMessage(handle),
                   primary: Strings.CloudConnect.continueAction)
        nameField.text.text = named
        bodyLabel.decoration = { text in
            StartGalleryView.noOrphan(text)
            Self.bold(handle, in: text)
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "cloud-profile"
        primary.accessibilityIdentifier = "cloud-profile-continue"
        primary.action = { [weak self] in await self?.submit() }
        picture.install(on: self)

        let field = nameField.text
        field.autocapitalizationType = .words
        field.textContentType = .name
        field.keyboardType = .default
        field.returnKeyType = .continue
        field.accessibilityIdentifier = "cloud-profile-name"
        field.accessibilityLabel = Strings.CloudConnect.profileNamePlaceholder
        field.delegate = self
        field.addTarget(self, action: #selector(edited), for: .editingChanged)
        status.textColor = UIColor(Palette.textDestructive)
        for subview in [nameField, status] { content.addSubview(subview) }
        edited()
    }

    /// The name has the keyboard until it is saved.
    override var typingField: UITextField? { done ? nil : nameField.text }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        // Back, or the whole flow put away: nothing saved.
        guard !done, isMovingFromParent || isBeingDismissed || navigationController?.isBeingDismissed == true else { return }
        done = true
        let finished = finished
        Task { await finished?(nil) }
    }

    /// The server's name in the line, in the line's face at its weight.
    private static func bold(_ name: String, in text: NSMutableAttributedString) {
        let range = (text.string as NSString).range(of: name)
        guard range.location != NSNotFound else { return }
        text.enumerateAttribute(.font, in: range) { value, part, _ in
            guard let font = value as? UIFont else { return }
            text.addAttribute(.font, value: Fonts.ui(.semiBold, size: font.pointSize), range: part)
        }
    }

    // MARK: Layout

    override var artSide: CGFloat { CloudProfileLayout.Metrics.avatar }
    override var captionSize: CGSize { picture.captionSize }
    override func layoutArt(_ art: CGRect, caption: CGRect, shown: Bool) { picture.layout(art: art, caption: caption, shown: shown) }

    /// The status line's room is kept whether or not it says anything.
    private func items(width: CGFloat, steady: Bool = false) -> [CloudColumnLayout.Item] {
        [
            .init(height: CloudField.height),
            .init(height: steady ? Self.statusRoom : Self.statusHeight(status, width: width), gap: 12),
        ]
    }

    override func contentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width), width: width).height }
    override func steadyContentHeight(width: CGFloat) -> CGFloat { CloudColumnLayout.stack(items(width: width, steady: true), width: width).height }

    override func layoutContent() {
        let frames = CloudColumnLayout.stack(items(width: content.bounds.width), width: content.bounds.width).frames
        nameField.setLayoutFrame(frames[0])
        status.setLayoutFrame(frames[1])
    }

    /// Shows `image` as the picture to save, as picking it does.
    func choose(_ image: UIImage) { picture.choose(image) }

    // MARK: The name

    private var name: String { (nameField.text.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }

    @objc func edited() { primary.isEnabled = !name.isEmpty }

    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        if primary.isEnabled { primary.tapped() }
        return false
    }

    /// Continue: the name, then the picture. Like `join`, it leaves
    /// `isLoading` to the button.
    /// Saved, the screen stays as it is, keyboard and all, while the
    /// server opens and the flow ends over it.
    func submit() async {
        let name = name
        guard !name.isEmpty, !done else { return }
        status.string = ""
        relayout()
        setBusy(true)
        let picked = picture.photo
        var jpeg: Data?
        if let picked { jpeg = await ProfilePhotoPicker.jpeg(picked) }
        do {
            let photoSaved = try await save(name, jpeg)
            done = true
            await finished?(photoSaved && (picked == nil || jpeg != nil))
        } catch {
            status.string = Strings.CloudConnect.nameFailed
            relayout()
            setBusy(false)
        }
    }

    /// Nothing else is touched while saving, Back included.
    private func setBusy(_ busy: Bool) {
        navigationItem.hidesBackButton = busy
        navigationItem.leftBarButtonItem?.isEnabled = !busy
        navigationController?.interactivePopGestureRecognizer?.isEnabled = !busy
        nameField.text.isEnabled = !busy
        picture.isEnabled = !busy
    }

    #if DEBUG
    /// A made-up picture for the harness: a sunset over the sea.
    static func previewPhoto() -> UIImage {
        let side: CGFloat = 512
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: side, height: side), format: format).image { context in
            let colors = [UIColor(red: 0.98, green: 0.62, blue: 0.36, alpha: 1).cgColor, UIColor(red: 0.85, green: 0.33, blue: 0.52, alpha: 1).cgColor]
            if let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors as CFArray, locations: [0, 1]) {
                context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 0, y: side * 0.62), options: [])
            }
            UIColor(red: 1, green: 0.88, blue: 0.55, alpha: 1).setFill()
            UIBezierPath(ovalIn: CGRect(x: side * 0.32, y: side * 0.36, width: side * 0.36, height: side * 0.36)).fill()
            UIColor(red: 0.16, green: 0.24, blue: 0.48, alpha: 1).setFill()
            UIRectFill(CGRect(x: 0, y: side * 0.6, width: side, height: side * 0.4))
        }
    }
    #endif
}
/// The picture over a step's title, as Create your profile and Create your
/// server have it: the one picked, else the placeholder `seed` picks, with
/// a camera badge, and its button under it ("Add photo", "Change photo"
/// once there is one); either opens the photo picker Settings › Profile
/// uses. A person's is round; a server's a rounded square.
@MainActor
final class CloudPictureSlot: NSObject {
    let avatar = UIImageView()
    let badge = UIView()
    private let badgeGlyph = UIImageView()
    let button = UIButton(type: .system)
    private let placeholder = AvatarPlaceholderSlot()
    private lazy var picker = ProfilePhotoPicker { [weak self] in self?.choose($0) }
    let seed: String
    private let round: Bool
    private let titles: (add: String, change: String)
    private weak var screen: CloudStageViewController?
    /// The picture picked, kept on the phone until the step saves it.
    private(set) var photo: UIImage?

    private static let buttonFont = Fonts.ui(.semiBold, size: 17)
    static var side: CGFloat { CloudProfileLayout.Metrics.avatar }
    var radius: CGFloat { round ? Self.side / 2 : Self.side / 4 }

    init(seed: String, round: Bool, add: String, change: String, id: String) {
        self.seed = seed
        self.round = round
        titles = (add, change)
        super.init()
        avatar.accessibilityIdentifier = "\(id)-avatar"
        button.accessibilityIdentifier = "\(id)-photo"
    }

    /// Over `screen`'s title, in its art's place.
    func install(on screen: CloudStageViewController) {
        self.screen = screen
        avatar.clipsToBounds = true
        avatar.contentMode = .scaleAspectFill
        avatar.layer.cornerRadius = radius
        avatar.layer.cornerCurve = .continuous
        avatar.backgroundColor = UIColor(Palette.startDot)
        avatar.isUserInteractionEnabled = true
        avatar.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(pick)))
        avatar.isAccessibilityElement = true
        avatar.accessibilityTraits = .button
        placeholder.liveHost = avatar
        badge.isUserInteractionEnabled = false
        badge.layer.borderWidth = CloudProfileLayout.Metrics.badgeBorder
        badgeGlyph.image = Glyphs.image("camera", size: CloudProfileLayout.Metrics.badgeGlyph).withRenderingMode(.alwaysTemplate)
        badgeGlyph.contentMode = .center
        badge.addSubview(badgeGlyph)
        button.titleLabel?.font = Self.buttonFont
        button.addTarget(self, action: #selector(pick), for: .touchUpInside)
        for subview in [avatar, badge, button] { screen.scroll.addSubview(subview) }
        applyColors()
        screen.registerForTraitChanges([UITraitUserInterfaceStyle.self]) { [weak self] (_: UIViewController, _) in self?.applyColors() }
        show()
    }

    private func applyColors() {
        guard let traits = screen?.traitCollection else { return }
        let ink = UIColor(Palette.startText).resolvedColor(with: traits)
        let ground = StartViewController.Colors.grain.back.resolvedColor(with: traits)
        badge.backgroundColor = ink
        badge.layer.borderColor = ground.cgColor
        badgeGlyph.tintColor = ground
        button.tintColor = ink
    }

    var isEnabled: Bool {
        get { button.isEnabled }
        set {
            avatar.isUserInteractionEnabled = newValue
            button.isEnabled = newValue
        }
    }

    var captionSize: CGSize {
        let title = button.title(for: .normal) ?? ""
        return CloudProfileLayout.caption(textWidth: (title as NSString).size(withAttributes: [.font: Self.buttonFont]).width)
    }

    func layout(art: CGRect, caption: CGRect, shown: Bool = true) {
        for view in [avatar, badge, button] as [UIView] { view.alpha = shown ? 1 : 0 }
        avatar.setLayoutFrame(art)
        let badgeFrame = CloudProfileLayout.badge(avatar: art, radius: radius)
        badge.setLayoutFrame(badgeFrame)
        badge.layer.cornerRadius = badgeFrame.width / 2
        badgeGlyph.setLayoutFrame(badge.bounds)
        button.setLayoutFrame(caption)
    }

    @objc private func pick() {
        guard let screen else { return }
        picker.present(from: screen)
    }

    /// Shows `image` as the picture to save, as picking it does.
    func choose(_ image: UIImage) {
        photo = image
        show()
    }

    /// What is shown, as a JPEG for the server: the picture picked, else
    /// the placeholder still.
    func jpeg() async -> Data? {
        if let photo { return await ProfilePhotoPicker.jpeg(photo) }
        guard let still = await AvatarPlaceholderImages.image(seed: seed, side: 512) else { return nil }
        return await ProfilePhotoPicker.jpeg(still)
    }

    private func show() {
        if let photo {
            placeholder.show(seed: nil, side: Self.side) { _ in }
            avatar.image = photo
        } else {
            placeholder.show(seed: seed, side: Self.side) { [weak self] image in
                guard let self, self.photo == nil else { return }
                avatar.image = image
            }
        }
        let title = photo == nil ? titles.add : titles.change
        button.setTitle(title, for: .normal)
        avatar.accessibilityLabel = title
        screen?.relayout()
    }
}
#endif
