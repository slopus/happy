#if canImport(UIKit)
import HappyLayout
import UIKit

/// Lucide's line icons that happy-app's fonts don't have, drawn as strokes
/// on Lucide's 24 grid: `zap` (a direct connection), `monitor`, and
/// `expand`, two thin corner arrows (Lucide's `maximize-2`, slimmed).
enum LineIcon {
    case zap
    case monitor
    case expand
    /// Two rows of round keys and a space bar.
    case keyboard

    /// The outline on the 24 grid.
    var path: UIBezierPath {
        let path = UIBezierPath()
        func line(_ points: [(CGFloat, CGFloat)]) {
            path.move(to: CGPoint(x: points[0].0, y: points[0].1))
            for point in points.dropFirst() { path.addLine(to: CGPoint(x: point.0, y: point.1)) }
        }
        func rect(_ x: CGFloat, _ y: CGFloat, _ width: CGFloat, _ height: CGFloat, radius: CGFloat) {
            path.append(UIBezierPath(roundedRect: CGRect(x: x, y: y, width: width, height: height), cornerRadius: radius))
        }
        switch self {
        case .zap:
            line([(13, 2), (3, 14), (12, 14), (11, 22), (21, 10), (12, 10)])
            path.close()
        case .monitor:
            rect(2, 3, 20, 14, radius: 2)
            line([(8, 21), (16, 21)])
            line([(12, 17), (12, 21)])
        case .expand:
            line([(14.5, 5), (19, 5), (19, 9.5)])
            line([(19, 5), (13.75, 10.25)])
            line([(9.5, 19), (5, 19), (5, 14.5)])
            line([(5, 19), (10.25, 13.75)])
        case .keyboard:
            rect(2.25, 5, 19.5, 14, radius: 4)
            // Dots of the stroke itself, a little wider than it.
            for (y, keys) in [(9.1, [6.5, 10.17, 13.83, 17.5]), (12.1, [8.33, 12, 15.67])] as [(CGFloat, [CGFloat])] {
                for x in keys { path.append(UIBezierPath(ovalIn: CGRect(x: x - 0.2, y: y - 0.2, width: 0.4, height: 0.4))) }
            }
            line([(9, 15.1), (15, 15.1)])
        }
        return path
    }
}

/// A `LineIcon` stroked in `tint`, scaled from the 24 grid to fill the
/// view's square. `weight` is the stroke on the 24 grid: 1.5 at 28 points
/// matches the weight of happy-app's outline glyphs beside it.
final class LineIconView: UIView {
    var icon: LineIcon {
        didSet { setNeedsLayout() }
    }

    var tint: ColorToken {
        didSet { applyColor() }
    }

    var weight: CGFloat = 1.5 {
        didSet { setNeedsLayout() }
    }

    private let shape = CAShapeLayer()

    init(_ icon: LineIcon, tint: ColorToken) {
        self.icon = icon
        self.tint = tint
        super.init(frame: .zero)
        isUserInteractionEnabled = false
        shape.fillColor = nil
        shape.lineCap = .round
        shape.lineJoin = .round
        layer.addSublayer(shape)
        applyColor()
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.applyColor() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override func layoutSubviews() {
        super.layoutSubviews()
        let scale = min(bounds.width, bounds.height) / 24
        let path = icon.path
        path.apply(CGAffineTransform(scaleX: scale, y: scale))
        shape.frame = bounds
        shape.path = path.cgPath
        shape.lineWidth = weight * scale
    }

    private func applyColor() {
        shape.strokeColor = UIColor(tint).resolvedColor(with: traitCollection).cgColor
    }
}
#endif
