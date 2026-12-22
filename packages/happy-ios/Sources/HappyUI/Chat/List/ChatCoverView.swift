#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// An artifact's picture across its card's top, read through the
/// conversation's computer (`ChatFaceProviding`, up the responder chain)
/// once it is on screen, over its ThumbHash.
final class ChatCoverView: UIView {
    private var cover: ChatCover?
    private var shown: (cover: ChatCover, size: CGSize)?
    private var drawn: FeedCoverView?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        clipsToBounds = true
        layer.cornerCurve = .continuous
        layer.maskedCorners = .top
        backgroundColor = UIColor(Palette.cardChip)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func apply(_ cover: ChatCover?) {
        self.cover = cover
        isHidden = cover == nil
        layer.cornerRadius = cover?.radius ?? 0
        layer.maskedCorners = cover?.rounded == true ? .all : .top
        show()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        show()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        show()
        drawn?.frame = bounds
    }

    /// The picture at its size, made again only when it or the size changed.
    private func show() {
        guard let cover, window != nil, bounds.width > 0, bounds.height > 0 else {
            if cover == nil { drawn?.removeFromSuperview(); drawn = nil; shown = nil }
            return
        }
        if let shown, shown.cover == cover, shown.size == bounds.size { return }
        drawn?.removeFromSuperview()
        let preview = cover.preview
        let view = FeedCoverView(image: preview.path, width: preview.width, height: preview.height, thumbhash: preview.thumbhash,
                                 frame: bounds, radius: 0, displayScale: traitCollection.displayScale, images: images())
        addSubview(view)
        drawn = view
        shown = (cover, bounds.size)
    }

    private func images() -> Images? {
        var responder: UIResponder? = self
        while let current = responder {
            if let provider = current as? ChatFaceProviding { return provider.faceImages }
            responder = current.next
        }
        return nil
    }
}
#endif
