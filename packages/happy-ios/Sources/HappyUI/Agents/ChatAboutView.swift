#if canImport(UIKit)
import HappyLayout
import UIKit

/// A conversation opened beside something, about it: what it is called in
/// the conversation's title, and what an empty one says. The screen it was
/// opened from makes it; the conversation knows nothing of what it is.
struct ChatAbout: Equatable {
    var title: String
    /// One line on what the agent can do.
    var line: String
    /// What to ask first; a tap sends it.
    var suggestions: [String]
}

/// The empty conversation's line and suggestions (`ChatAboutLayout`).
final class ChatAboutView: UIScrollView {
    private let line = UILabel()
    private var pills: [UIButton] = []
    var onPick: ((String) -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        accessibilityIdentifier = "chat-about"
        contentInsetAdjustmentBehavior = .never
        alwaysBounceVertical = false
        line.font = Fonts.ui(.regular, size: 15)
        line.textColor = UIColor(Palette.textSecondary)
        line.textAlignment = .center
        line.numberOfLines = 0
        addSubview(line)
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    func show(_ about: ChatAbout, enabled: Bool) {
        line.text = about.line
        let words = enabled ? about.suggestions : []
        if pills.map({ $0.configuration?.title ?? "" }) != words {
            pills.forEach { $0.removeFromSuperview() }
            pills = words.enumerated().map { index, words in pill(words, index: index) }
            pills.forEach(addSubview)
        }
        setNeedsLayout()
    }

    private func pill(_ words: String, index: Int) -> UIButton {
        typealias M = ChatAboutLayout.Metrics
        var configuration = UIButton.Configuration.plain()
        configuration.title = words
        configuration.titleAlignment = .center
        configuration.titleLineBreakMode = .byWordWrapping
        configuration.titleTextAttributesTransformer = UIConfigurationTextAttributesTransformer { attributes in
            var attributes = attributes
            attributes.font = Self.pillFont
            return attributes
        }
        configuration.baseForegroundColor = UIColor(Palette.text)
        configuration.contentInsets = NSDirectionalEdgeInsets(top: M.pillVertical, leading: M.pillPadding, bottom: M.pillVertical, trailing: M.pillPadding)
        configuration.background.backgroundColor = UIColor(Palette.surfaceHigh)
        configuration.background.strokeColor = UIColor(Palette.itemDivider)
        configuration.background.strokeWidth = 1
        configuration.background.cornerRadius = M.pillHeight / 2
        configuration.cornerStyle = .fixed
        let button = UIButton(configuration: configuration, primaryAction: UIAction { [weak self] _ in self?.onPick?(words) })
        button.accessibilityIdentifier = "chat-about-\(index)"
        return button
    }

    private static let pillFont = Fonts.ui(.medium, size: 15)

    override func layoutSubviews() {
        super.layoutSubviews()
        let room = CGSize(width: ChatAboutLayout.wordsWidth(bounds.width), height: .greatestFiniteMagnitude)
        let words = pills.map { pill -> CGSize in
            let text = (pill.configuration?.title ?? "") as NSString
            let size = text.boundingRect(with: room, options: [.usesLineFragmentOrigin], attributes: [.font: Self.pillFont], context: nil).size
            return CGSize(width: ceil(size.width) + 1, height: ceil(size.height))
        }
        let layout = ChatAboutLayout(size: bounds.size, line: line.measurable, words: words)
        line.frame = layout.line
        for (pill, frame) in zip(pills, layout.pills) { pill.frame = frame }
        contentSize = CGSize(width: bounds.width, height: layout.contentHeight)
    }

    /// Only its pills, and itself where it scrolls: a tap beside them is the transcript's.
    override func point(inside point: CGPoint, with event: UIEvent?) -> Bool {
        contentSize.height > bounds.height ? super.point(inside: point, with: event) : pills.contains { $0.frame.contains(point) }
    }
}
#endif
