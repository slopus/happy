#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The context meter as a ring in the composer's action row, before the
/// model chip (`ContextRingLayout`): the spent share as an arc that eases
/// to each new measurement, in the meter's inks (quiet while ample, then
/// the compaction and critical colours). A tap shows the numbers as the
/// line meter's readout says them, in a menu; it never moves the card.
final class ContextRingView: UIButton {
    private let track = CAShapeLayer()
    private let arc = CAShapeLayer()
    private let tick = CAShapeLayer()
    private(set) var gauge: AgentContextGauge?

    override init(frame: CGRect) {
        super.init(frame: frame)
        for layer in [track, arc, tick] {
            layer.fillColor = nil
            layer.lineWidth = ContextRingLayout.Metrics.stroke
            self.layer.addSublayer(layer)
        }
        arc.lineCap = .round
        arc.strokeEnd = 0
        tick.lineWidth = 1
        showsMenuAsPrimaryAction = true
        accessibilityIdentifier = "context-ring"
        registerForTraitChanges([UITraitUserInterfaceStyle.self, ThemeTrait.self]) { (self: Self, _) in self.applyColors() }
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ gauge: AgentContextGauge) {
        guard gauge != self.gauge else { return }
        let previous = self.gauge
        self.gauge = gauge
        accessibilityLabel = Strings.ContextMeter.title(gauge)
        menu = UIMenu(title: Strings.ContextMeter.title(gauge), children: [
            UIAction(title: Strings.ContextMeter.percent(gauge), attributes: .disabled) { _ in },
            UIAction(title: Strings.ContextMeter.tokens(gauge), attributes: .disabled) { _ in },
        ])
        applyColors()
        let layout = layout
        let animates = previous != nil && window != nil && !UIAccessibility.isReduceMotionEnabled
        if animates {
            let ease = CABasicAnimation(keyPath: "strokeEnd")
            ease.fromValue = arc.presentation()?.strokeEnd ?? arc.strokeEnd
            ease.toValue = layout.end
            ease.duration = ContextMeterStyle.fillDuration
            ease.timingFunction = CAMediaTimingFunction(controlPoints: 0.22, 1, 0.36, 1)
            arc.add(ease, forKey: "fill")
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        arc.strokeEnd = layout.end
        CATransaction.commit()
        setNeedsLayout()
    }

    private var layout: ContextRingLayout {
        ContextRingLayout(slot: bounds.size, fraction: CGFloat(gauge?.fraction ?? 0), compactFraction: gauge.map { CGFloat($0.compactFraction) })
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let layout = layout
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        // From twelve o'clock, clockwise.
        let path = UIBezierPath(arcCenter: CGPoint(x: layout.circle.midX, y: layout.circle.midY), radius: layout.circle.width / 2,
                                startAngle: -.pi / 2, endAngle: 1.5 * .pi, clockwise: true).cgPath
        for shape in [track, arc] {
            shape.frame = bounds
            shape.path = path
        }
        tick.frame = bounds
        tick.path = layout.tick.map { line in
            let path = UIBezierPath()
            path.move(to: line.from)
            path.addLine(to: line.to)
            return path.cgPath
        }
        CATransaction.commit()
    }

    private func applyColors() {
        let tone = gauge?.tone ?? .ample
        let ink: ColorToken = switch tone {
        case .ample: Palette.contextMeterInk
        case .compact: Palette.contextMeterCompact
        case .critical: Palette.contextMeterCritical
        }
        let resolved = UIColor(ink).resolvedColor(with: traitCollection)
        arc.strokeColor = resolved.cgColor
        track.strokeColor = UIColor(Palette.contextMeterTrack).resolvedColor(with: traitCollection).cgColor
        tick.strokeColor = UIColor(Palette.surface).resolvedColor(with: traitCollection).withAlphaComponent(ContextMeterStyle.notchOpacity).cgColor
        alpha = tone == .ample ? ContextRingLayout.Metrics.quiet : ContextRingLayout.Metrics.warning
    }
}
#endif
