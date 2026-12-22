#if canImport(UIKit)
import UIKit

/// Happy Desktop's rainbow pill (`.cloud-connect-mobile-onboarding` in
/// happy-desktop-ui's cloud-connect.css): a 100° gradient through seven
/// colours and back to the first, twice the pill's width, drifting along it
/// once every six seconds, under a soft white sheen from above. Still
/// under Reduce Motion. A `RoundButton` draws it with `rainbow`.
final class RainbowFill: UIView {
    /// theme.css's rainbow, back to its first colour so the drift loops.
    static let colors: [UIColor] = [0xE11D48, 0xEA580C, 0xB45309, 0x15803D, 0x0369A1, 0x6D28D9, 0xBE185D, 0xE11D48].map { (hex: Int) -> UIColor in
        let red = CGFloat((hex >> 16) & 0xFF), green = CGFloat((hex >> 8) & 0xFF), blue = CGFloat(hex & 0xFF)
        return UIColor(red: red / 255, green: green / 255, blue: blue / 255, alpha: 1)
    }
    /// CSS's `linear-gradient(100deg, …)`, clockwise from straight up.
    static let degrees: CGFloat = 100
    /// One loop of the drift.
    static let period: CFTimeInterval = 6
    private static let drift = "drift"

    /// Two tiles of the gradient side by side, each twice the pill's width,
    /// as CSS repeats it: sliding one tile's width left loops. Each tile
    /// clips a band turned to the angle: a gradient layer's stops run
    /// across its own unit square, so one drawn straight on a long, flat
    /// tile would lie almost level instead of at 100°.
    private let strip = CALayer()
    private let tiles = [CALayer(), CALayer()]
    private let bands = [CAGradientLayer(), CAGradientLayer()]
    /// `radial-gradient(120% 90% at 50% -20%, rgb(255 255 255 / 0.28), transparent 60%)`.
    private let sheen = CAGradientLayer()
    /// The size the layers were last laid out for.
    private var laidOut: CGSize = .zero

    override init(frame: CGRect) {
        super.init(frame: frame)
        isUserInteractionEnabled = false
        clipsToBounds = true
        layer.addSublayer(strip)
        for (tile, band) in zip(tiles, bands) {
            tile.masksToBounds = true
            band.colors = Self.colors.map(\.cgColor)
            band.startPoint = CGPoint(x: 0, y: 0.5)
            band.endPoint = CGPoint(x: 1, y: 0.5)
            tile.addSublayer(band)
            strip.addSublayer(tile)
        }
        sheen.type = .radial
        sheen.colors = [UIColor(white: 1, alpha: 0.28).cgColor, UIColor(white: 1, alpha: 0).cgColor]
        sheen.locations = [0, 0.6]
        sheen.startPoint = CGPoint(x: 0.5, y: -0.2)
        sheen.endPoint = CGPoint(x: 0.5 + 1.2, y: -0.2 + 0.9)
        layer.addSublayer(sheen)
        NotificationCenter.default.addObserver(self, selector: #selector(restart), name: UIAccessibility.reduceMotionStatusDidChangeNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(restart), name: UIApplication.willEnterForegroundNotification, object: nil)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        let size = bounds.size
        guard size != laidOut else { return }
        laidOut = size
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let tile = CGSize(width: size.width * 2, height: size.height)
        let band = Self.band(in: tile)
        strip.frame = CGRect(x: 0, y: 0, width: tile.width * 2, height: tile.height)
        for (index, (layer, gradient)) in zip(tiles, bands).enumerated() {
            layer.frame = CGRect(x: tile.width * CGFloat(index), y: 0, width: tile.width, height: tile.height)
            gradient.setAffineTransform(.identity)
            gradient.bounds = CGRect(origin: .zero, size: band.size)
            gradient.position = CGPoint(x: tile.width / 2, y: tile.height / 2)
            gradient.locations = band.locations.map { NSNumber(value: Double($0)) }
            gradient.setAffineTransform(CGAffineTransform(rotationAngle: (Self.degrees - 90) * .pi / 180))
        }
        sheen.frame = bounds
        CATransaction.commit()
        restart()
    }

    /// CSS's gradient for a box of `size` as a level band, turned about
    /// the box's centre by `degrees` − 90 to lie along the gradient line:
    /// as long as the line (the box's corners projected on it) and a
    /// little more each way, the stops kept at the line's ends; as tall
    /// as the box is across it, and as much more.
    static func band(in size: CGSize) -> (size: CGSize, locations: [CGFloat]) {
        let angle = degrees * .pi / 180
        let along = abs(size.width * sin(angle)) + abs(size.height * cos(angle))
        let across = abs(size.width * cos(angle)) + abs(size.height * sin(angle))
        let overhang: CGFloat = 2
        let length = along + overhang * 2
        let stops = (0..<colors.count).map { (overhang + along * CGFloat($0) / CGFloat(colors.count - 1)) / max(length, 1) }
        return (CGSize(width: length, height: across + overhang * 2), stops)
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        restart()
    }

    /// The drift, from the start, unless Reduce Motion is on or there is
    /// no pill to drift along.
    @objc private func restart() {
        strip.removeAnimation(forKey: Self.drift)
        guard window != nil, bounds.width > 0, !UIAccessibility.isReduceMotionEnabled else { return }
        let animation = CABasicAnimation(keyPath: "transform.translation.x")
        animation.fromValue = 0
        animation.toValue = -bounds.width * 2
        animation.duration = Self.period
        animation.repeatCount = .infinity
        animation.isRemovedOnCompletion = false
        animation.timingFunction = CAMediaTimingFunction(name: .linear)
        strip.add(animation, forKey: Self.drift)
    }

    /// Whether the drift is running, for a test.
    var drifting: Bool { strip.animation(forKey: Self.drift) != nil }
}
#endif
