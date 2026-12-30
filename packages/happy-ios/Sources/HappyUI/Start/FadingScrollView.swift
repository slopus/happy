#if canImport(UIKit)
import HappyLayout
import UIKit

/// A scroll whose content fades out at fixed places down its window
/// (`ScrollFade`), under a clear bar and over pinned buttons.
final class FadingScrollView: UIScrollView {
    private let gradient = CAGradientLayer()

    var fade: [HeaderScrim.Stop] = [] {
        didSet {
            guard fade != oldValue else { return }
            gradient.colors = fade.map { UIColor.black.withAlphaComponent($0.alpha).cgColor }
            gradient.locations = fade.map { NSNumber(value: $0.location) }
            layer.mask = fade.isEmpty ? nil : gradient
        }
    }

    init() {
        super.init(frame: .zero)
        contentInsetAdjustmentBehavior = .never
        alwaysBounceVertical = false
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// Called at every offset: the mask rides the bounds, so it stays put on screen.
    override func layoutSubviews() {
        super.layoutSubviews()
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        gradient.frame = bounds
        CATransaction.commit()
    }
}
#endif
