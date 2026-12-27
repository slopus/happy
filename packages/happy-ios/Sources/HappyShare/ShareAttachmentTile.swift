#if canImport(UIKit)
import AVFoundation
import HappyCore
import HappyDrawing
import HappyLayout
import UIKit

/// One attachment in the share sheet: its picture, or a file's icon, name
/// and size, with a cross that takes it out.
final class ShareAttachmentTile: UIView {
    private typealias M = ShareComposeLayout.Metrics
    let attachment: OutgoingAttachment
    private let picture = UIImageView()
    private let play = IconView(.ionicons("play"), size: 22, tint: Palette.onAccent)
    private let icon = FileIconView()
    private let name = UILabel()
    private let size = UILabel()
    private let cross = UIButton(type: .custom)
    private let circle = UIView()
    private let mark = IconView(.ionicons("close"), size: 15, tint: Palette.onAccent)
    private var reading: Task<Void, Never>?

    static func kind(_ attachment: OutgoingAttachment) -> ShareComposeLayout.Tile {
        ["image/", "video/"].contains { attachment.mimeType.hasPrefix($0) } ? .picture : .file
    }

    init(_ attachment: OutgoingAttachment, remove: @escaping () -> Void) {
        self.attachment = attachment
        super.init(frame: .zero)
        backgroundColor = UIColor(Palette.groupedCard)
        layer.cornerRadius = M.tileRadius
        layer.cornerCurve = .continuous
        clipsToBounds = true
        accessibilityIdentifier = "share-attachment"
        name.text = attachment.name
        name.numberOfLines = 2
        name.lineBreakMode = .byTruncatingMiddle
        name.textColor = UIColor(Palette.text)
        size.text = Int64(attachment.size).formatted(.byteCount(style: .file).locale(AppLocalization.locale))
        size.textColor = UIColor(Palette.settingsSecondary)
        if Self.kind(attachment) == .picture {
            picture.contentMode = .scaleAspectFill
            picture.isAccessibilityElement = true
            picture.accessibilityLabel = attachment.name
            addSubview(picture)
            if attachment.mimeType.hasPrefix("video/") { addSubview(play) }
        } else {
            icon.fileName = attachment.name
            for view in [icon, name, size] { addSubview(view) }
        }
        circle.backgroundColor = UIColor.black.withAlphaComponent(0.55)
        circle.isUserInteractionEnabled = false
        circle.layer.cornerRadius = M.cross / 2
        cross.addSubview(circle)
        cross.addSubview(mark)
        cross.accessibilityLabel = AppLocalization.text.native_share_remove(name: attachment.name)
        cross.accessibilityIdentifier = "share-remove"
        cross.addAction(UIAction { _ in remove() }, for: .touchUpInside)
        addSubview(cross)
        applyFonts()
        registerForTraitChanges([UITraitPreferredContentSizeCategory.self]) { (self: Self, _) in self.applyFonts() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }
    deinit { reading?.cancel() }

    var removable = true { didSet { cross.isHidden = !removable } }

    private func applyFonts() {
        let scale = TextEnvironment(traitCollection).scale.multiplier
        name.font = Fonts.ui(.medium, size: M.nameSize * scale)
        size.font = Fonts.ui(.regular, size: M.sizeSize * scale)
        setNeedsLayout()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        guard window != nil, reading == nil, picture.superview != nil else { return }
        let (file, isVideo) = (attachment.fileURL, attachment.mimeType.hasPrefix("video/")), pixels = Int(M.tile * layoutScale * 1.5)
        reading = Task { [weak self] in
            let image = await Task.detached(priority: .userInitiated) { () -> UIImage? in
                guard isVideo else { return Images.decode(file, maxPixels: pixels) }
                let reader = AVAssetImageGenerator(asset: AVURLAsset(url: file))
                reader.appliesPreferredTrackTransform = true
                reader.maximumSize = CGSize(width: pixels, height: pixels)
                return (try? await reader.image(at: .zero)).map { UIImage(cgImage: $0.image) }
            }.value
            self?.picture.image = image
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        picture.frame = bounds
        play.frame = bounds
        let width = ShareComposeLayout.Metrics.fileTile - 2 * M.padding
        let file = ShareComposeLayout.FileTile(nameHeight: name.sizeThatFits(CGSize(width: width, height: .greatestFiniteMagnitude)).height.rounded(.up), sizeHeight: size.font.lineHeight.rounded(.up))
        icon.frame = file.icon
        name.frame = file.name
        size.frame = file.size
        let place = ShareComposeLayout.cross(in: bounds.size)
        cross.frame = place.hit
        circle.frame = place.circle.offsetBy(dx: -place.hit.minX, dy: -place.hit.minY)
        mark.frame = circle.frame
    }
}
#endif
