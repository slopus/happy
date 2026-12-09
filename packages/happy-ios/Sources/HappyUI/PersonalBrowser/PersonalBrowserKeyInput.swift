#if canImport(UIKit)
import HappyCore
import UIKit

/// What raises the keyboard for a field on the computer's page. It holds no
/// text of its own: what is typed goes to the page as it is typed, as
/// committed text, and Return, Tab and Delete as keys. So the keyboard
/// never corrects, predicts or capitalizes from a context it can't see,
/// and for a password it is the secure keyboard, with no suggestions.
@MainActor
final class PersonalBrowserKeyInput: UIView, UIKeyInput {
    var typed: ((String) -> Void)?
    var pressed: ((PersonalBrowserKey) -> Void)?

    // UITextInputTraits.
    var autocapitalizationType: UITextAutocapitalizationType = .none
    var autocorrectionType: UITextAutocorrectionType = .no
    var spellCheckingType: UITextSpellCheckingType = .no
    var smartQuotesType: UITextSmartQuotesType = .no
    var smartDashesType: UITextSmartDashesType = .no
    var smartInsertDeleteType: UITextSmartInsertDeleteType = .no
    var inlinePredictionType: UITextInlinePredictionType = .no
    var keyboardType: UIKeyboardType = .default
    var returnKeyType: UIReturnKeyType = .default
    var isSecureTextEntry = false
    var textContentType: UITextContentType! = nil

    override init(frame: CGRect) {
        super.init(frame: frame)
        // VoiceOver hears that a field on the page takes typing.
        isAccessibilityElement = true
        accessibilityLabel = Strings.PersonalBrowser.pageField
        accessibilityIdentifier = "personal-browser-key-input"
    }

    @available(*, unavailable) required init?(coder: NSCoder) { fatalError() }

    override var canBecomeFirstResponder: Bool { true }

    /// Always: so Delete reaches the page even with nothing typed here.
    var hasText: Bool { true }

    /// Whether the last typing came from a hardware keyboard: its keys
    /// arrive as presses before their text, the on-screen keyboard's
    /// don't. Told to `hardwareChanged`.
    private(set) var hardware = false {
        didSet { if hardware != oldValue { hardwareChanged?() } }
    }
    var hardwareChanged: (() -> Void)?
    private var lastPress: TimeInterval = 0

    override func pressesBegan(_ presses: Set<UIPress>, with event: UIPressesEvent?) {
        if presses.contains(where: { $0.key != nil }) { lastPress = ProcessInfo.processInfo.systemUptime }
        super.pressesBegan(presses, with: event)
    }

    func insertText(_ text: String) {
        hardware = ProcessInfo.processInfo.systemUptime - lastPress < 0.5
        switch text {
        case "\n", "\r": pressed?(.enter)
        case "\t": pressed?(.tab)
        default: typed?(text)
        }
    }

    func deleteBackward() { pressed?(.backspace) }

    /// The keyboard the field asks for. Changed while the keyboard is up,
    /// it is drawn again.
    func configure(for focus: PersonalBrowserFocus) {
        let traits = Self.traits(focus)
        guard traits.keyboard != keyboardType || traits.returnKey != returnKeyType || traits.secure != isSecureTextEntry else { return }
        keyboardType = traits.keyboard
        returnKeyType = traits.returnKey
        isSecureTextEntry = traits.secure
        if isFirstResponder { reloadInputViews() }
    }

    struct Traits: Equatable {
        var keyboard: UIKeyboardType
        var returnKey: UIReturnKeyType
        var secure: Bool
    }

    /// `inputmode` first, as browsers read it, then the input's type.
    static func traits(_ focus: PersonalBrowserFocus) -> Traits {
        let secure = focus.secure
        let keyboard: UIKeyboardType
        switch (focus.inputMode?.lowercased(), focus.inputType?.lowercased()) {
        case ("numeric", _): keyboard = .numberPad
        case ("decimal", _): keyboard = .decimalPad
        case ("tel", _), (nil, "tel"): keyboard = .phonePad
        case ("email", _), (nil, "email"): keyboard = .emailAddress
        case ("url", _), (nil, "url"): keyboard = .URL
        case ("search", _), (nil, "search"): keyboard = .webSearch
        case (nil, "number"): keyboard = .decimalPad
        default: keyboard = secure ? .asciiCapable : .default
        }
        let multiline = focus.inputType == "textarea" || focus.inputType == "contenteditable"
        let returnKey: UIReturnKeyType = keyboard == .webSearch ? .search : multiline ? .default : .go
        return Traits(keyboard: keyboard, returnKey: returnKey, secure: secure)
    }
}
#endif
