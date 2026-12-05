#if canImport(UIKit)
import HappyCore
import UIKit

/// The screen a transcript of people is on: where their faces' pictures
/// are read from.
@MainActor
protocol ChatFaceProviding: AnyObject {
    var faceImages: Images? { get }
}

/// Another person's face beside their message in a channel (`ChatPersonFace`):
/// a person's face as home and the feed draw it (`FeedFaceView`), round.
/// Its pictures come from the screen it is on, found once it is in a window.
final class ChatFaceView: UIView {
    private var face: ChatPersonFace?
    private var shown: (face: ChatPersonFace, side: CGFloat)?
    private var drawn: FeedFaceView?

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    func apply(_ face: ChatPersonFace?) {
        self.face = face
        isHidden = face == nil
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

    /// The face at its size, made again only when it or the size changed.
    private func show() {
        guard let face, window != nil, bounds.width > 0 else {
            if face == nil { drawn?.removeFromSuperview(); drawn = nil; shown = nil }
            return
        }
        if let shown, shown.face == face, shown.side == bounds.width { return }
        drawn?.removeFromSuperview()
        let view = FeedFaceView(face: .mark(face.mark, round: true), radius: bounds.width / 2, ringed: false, side: bounds.width, images: images())
        view.frame = bounds
        addSubview(view)
        drawn = view
        shown = (face, bounds.width)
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
