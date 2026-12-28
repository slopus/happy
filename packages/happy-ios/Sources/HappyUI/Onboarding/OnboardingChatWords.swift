#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The agent's Markdown (`OnboardingChatMarkdown`) wherever the onboarding
/// chat shows it: its bubbles, a step's card, the computer handoff's
/// screen. Its words can be selected and its web links tapped; nothing else
/// in it can be, whatever address the agent wrote.
final class OnboardingChatWords: UITextView, UITextViewDelegate {
    /// One of its links was opened.
    var onLink: (() -> Void)?

    init(link: ColorToken) {
        super.init(frame: .zero, textContainer: nil)
        isEditable = false
        isScrollEnabled = false
        backgroundColor = .clear
        textContainerInset = .zero
        textContainer.lineFragmentPadding = 0
        delegate = self
        linkTextAttributes = [.foregroundColor: UIColor(link), .underlineStyle: NSUnderlineStyle.single.rawValue]
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    /// The words' own size, no wider than `width`.
    func textSize(width: CGFloat) -> CGSize {
        let rect = (attributedText ?? NSAttributedString()).boundingRect(
            with: CGSize(width: width, height: .greatestFiniteMagnitude), options: [.usesLineFragmentOrigin, .usesFontLeading], context: nil)
        return CGSize(width: min(width, ceil(rect.width)), height: ceil(rect.height))
    }

    func textView(_ textView: UITextView, primaryActionFor textItem: UITextItem, defaultAction: UIAction) -> UIAction? {
        guard case .link(let url) = textItem.content, LegacyMarkdown.isHTTPLink(url.absoluteString) else { return nil }
        guard let onLink else { return defaultAction }
        // The default's own: the system opens it.
        return UIAction(title: defaultAction.title) { _ in
            onLink()
            UIApplication.shared.open(url)
        }
    }
}
#endif
