import Foundation

// A turn's own rows as desktop draws them: its tool calls
// (`agent-activity-row.css`), how it ended (`turn-summary.css`), its
// fold control (`agent-trace-row.css`) and its questions
// (`happy-agent-chat.css`, `checkbox.css`, `button.css`).

extension Palette {
    /// `--activity-failed-line`: 40% `--status-error` into `--text`.
    public static let activityFailedLine = ColorToken("#661812", "#FFB5B0")
    /// How a turn ended, lighter than the words it closes.
    public static let turnEndedInk = ColorToken(
        light: RGBA(red: 60 / 255, green: 60 / 255, blue: 67 / 255, alpha: 0.5),
        dark: RGBA(red: 235 / 255, green: 235 / 255, blue: 245 / 255, alpha: 0.45)
    )
    /// A ticked checkbox's check (`--button-primary-tint`).
    public static let questionCheck = ColorToken("#FFFFFF", role: .buttonPrimaryTint)
    /// `--input-background`, an empty checkbox's fill.
    public static let questionBox = ColorToken("#F5F5F5", "#303030", role: .inputBackground)
    /// The secondary button's fill (`--surface-high`) and border (`--divider`).
    public static let questionButton = ColorToken("#F8F8F8", "#171717", role: .surfaceHigh)
    public static let questionButtonBorder = ColorToken("#EAEAEA", "#292929", role: .divider)
    /// A disabled button, and the checkboxes once the answer is on its way.
    public static let questionDisabledAlpha: CGFloat = 0.48
    public static let questionPendingAlpha: CGFloat = 0.55
}

extension ChatTextStyles {
    /// A tool's subject: the UI face, or mono for a command or a file.
    public static let toolSubjectMono = ChatTextStyle(.plex(.mono), size: 13, lineHeight: 20)
    /// A file edit's counts.
    public static let toolCount = ChatTextStyle(.plex(.mono), size: 12, lineHeight: 20)
    /// "View traces · 3 tools".
    public static let traceMeta = ChatTextStyle(.plex(.mono), size: 11, lineHeight: 16)
    /// "Completed in 12s": italic, small and light, an aside to the answer.
    public static let turnEnded = ChatTextStyle(.figtreeOblique(.regular), size: 12, lineHeight: 16)
    /// A question's header, its selection rule and the question itself.
    public static let questionHeader = ChatTextStyle(.plex(.monoSemiBold), size: 11, lineHeight: 16, letterSpacing: 0.44, uppercase: true)
    public static let questionRule = ChatTextStyle(.figtree(.regular), size: 12, lineHeight: 16)
    public static let questionPrompt = ChatTextStyle(.figtree(.medium), size: 15, lineHeight: 22)
    public static let questionOption = ChatTextStyle(.figtree(.regular), size: 14, lineHeight: 19)
    public static let questionDescription = ChatTextStyle(.figtree(.regular), size: 12, lineHeight: 16)
    /// A small button's label (13 bold at the small size's 12).
    public static let questionButton = ChatTextStyle(.figtree(.bold), size: 12, lineHeight: 16, letterSpacing: 0.12)
}
