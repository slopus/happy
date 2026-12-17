#if canImport(UIKit)
import HappyLayout
import UIKit

/// As the four views lock, pairs drop into the H and the last tile joins
/// its halves. Only a new page moves or taps. Nothing loops while waiting.
final class PrismProgressView: UIView {
    private let tiles = Palette.scannerTiles.map { token in
        let tile = CAGradientLayer()
        let color = UIColor(token)
        tile.backgroundColor = color.cgColor
        tile.colors = [UIColor.white.withAlphaComponent(0.32).cgColor, UIColor.clear.cgColor, UIColor.black.withAlphaComponent(0.08).cgColor]
        tile.cornerRadius = 4
        tile.cornerCurve = .continuous
        tile.shadowColor = color.cgColor
        tile.shadowOffset = .zero
        tile.shadowRadius = 5
        tile.shadowOpacity = 0.45
        tile.opacity = 0
        return tile
    }
    private(set) var pages = 0

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        isHidden = true
        for (tile, frame) in zip(tiles, PrismProgressLayout.cells) {
            let slot = CALayer()
            slot.frame = frame
            slot.backgroundColor = UIColor(white: 1, alpha: 0.2).cgColor
            slot.borderColor = UIColor(white: 1, alpha: 0.4).cgColor
            slot.borderWidth = 0.5
            slot.cornerRadius = tile.cornerRadius
            slot.cornerCurve = tile.cornerCurve
            layer.addSublayer(slot)
            tile.frame = frame
        }
        for tile in tiles { layer.addSublayer(tile) }
        NotificationCenter.default.addObserver(self, selector: #selector(settle), name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    @objc private func settle() { tiles.forEach { $0.removeAllAnimations() } }

    func show(_ count: Int, reduceMotion: Bool = UIAccessibility.isReduceMotionEnabled) {
        guard pages != count else { return }
        if count > pages { Haptics.play(.slot) }
        isHidden = count == 0
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        for (index, tile) in tiles.enumerated() {
            let page = index / 2 + 1
            tile.opacity = page <= count ? 1 : 0
            if page > count { tile.removeAllAnimations() }
            if pages < page, page <= count, !reduceMotion { receive(tile) }
        }
        CATransaction.commit()
        pages = count
    }

    private func receive(_ tile: CALayer) {
        let flight = CABasicAnimation(keyPath: "position")
        flight.isAdditive = true
        flight.fromValue = PrismProgressLayout.flight(to: tile.frame)
        flight.toValue = CGPoint.zero
        flight.timingFunction = CAMediaTimingFunction(name: .easeOut)
        flight.duration = 0.21
        tile.add(flight, forKey: "flight")

        let spring = CASpringAnimation(keyPath: "transform.scale")
        spring.fromValue = 0.28
        spring.toValue = 1
        spring.stiffness = 340
        spring.damping = 17
        spring.duration = spring.settlingDuration
        tile.add(spring, forKey: "landing")
    }
}
#endif
