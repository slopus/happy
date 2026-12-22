#if canImport(UIKit)
import HappyLayout
import UIKit

/// The app's primary action: a black capsule with white words, white with
/// black words in dark mode, 52 tall, as onboarding's provider sheet first
/// drew it. A running action spins on the button itself
/// (`configuration.showsActivityIndicator`).
@MainActor
enum PrimaryButton {
    static let height: CGFloat = 52

    static func make(_ title: String, id: String, action: @escaping () -> Void) -> UIButton {
        var look = UIButton.Configuration.filled()
        look.cornerStyle = .capsule
        look.baseBackgroundColor = UIColor { $0.userInterfaceStyle == .dark ? .white : .black }
        look.baseForegroundColor = UIColor { $0.userInterfaceStyle == .dark ? .black : .white }
        let font = UIFont(name: FontFace.semiBold.rawValue, size: 17) ?? .systemFont(ofSize: 17, weight: .semibold)
        look.attributedTitle = AttributedString(title, attributes: AttributeContainer([.font: font]))
        // Room between the spinner and the words while it is busy.
        look.imagePadding = 10
        let button = UIButton(configuration: look, primaryAction: UIAction { _ in action() })
        button.accessibilityIdentifier = id
        button.heightAnchor.constraint(equalToConstant: height).isActive = true
        return button
    }
}
#endif
