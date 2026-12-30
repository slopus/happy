#if canImport(UIKit)
import HappyCore
import HappyIcons
import HappyLayout
import UIKit

/// The walk's last page, for every person: who their Chief of Staff is.
/// Its picture (`ChiefAvatarView`: the bot's photo where the app has it,
/// else Happy Cloud's default, played once), "Meet <its name>", one line, then three short
/// points, each an icon and a line (`OnboardingPointsLayout`), and Start.
///
/// Finishing onboarding no longer sends the Chief of Staff its first
/// prompt, which went before a provider just set up counted; Start sends
/// it (`OnboardingDriver.startChiefOfStaff`), then its conversation opens.
/// Start spins until that answers or gives up; a failure says so here and
/// Start can be pressed again. Shown again on a later launch while the
/// server says the prompt hasn't gone (`Onboarding.chiefIntroOwed`).
final class OnboardingChiefViewController: CloudStageViewController, OnboardingStepScreen {
    /// Start's work: nil once it has opened the conversation.
    var start: (() async -> Void)?

    /// The points' icons, in `Strings.CloudOnboarding.chiefPoints`' order.
    static let pointIcons = ["person-circle-outline", "construct-outline", "git-network-outline"]

    private let picture: ChiefAvatarView
    private let icons = OnboardingChiefViewController.pointIcons.map { UIImageView(image: .icon(.ionicons($0), size: OnboardingPointsLayout.Metrics.icon)) }
    private let points = Strings.CloudOnboarding.chiefPoints.map { OnboardingChiefViewController.pointLabel($0) }

    /// `mark`: the Chief of Staff's own, where its row is read and has a
    /// picture; else Happy's default. `chief`: the name it goes by
    /// (`Session.chiefName`).
    init(context: AppContext, mark: Row.Mark, images: Images?, chief: String) {
        typealias Text = Strings.CloudOnboarding
        picture = ChiefAvatarView(mark: mark, images: images)
        super.init(context: context, scene: nil, title: Text.chiefTitle(chief: chief), body: Text.chiefBody, primary: Text.chiefStart)
        raisesHeader = true
        // Start stays on the bottom line; with large text the rest scrolls
        // under the bar and over its foot fade, as Continue on your
        // computer's does.
        pinsActions = true
        scrollsHeader = true
        for icon in icons {
            icon.tintColor = UIColor(Palette.startText)
            icon.isAccessibilityElement = false
        }
    }

    /// Its picture stands on the line every Status step's art does.
    override var anchorsToStart: Bool { true }

    private static func pointLabel(_ string: String) -> StyledLabel {
        let label = StyledLabel(style: TextStyles.onboardingPoint, color: Palette.startText, alignment: .left)
        label.string = string
        return label
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-chief"
        for view in icons + points { content.addSubview(view) }
        primary.accessibilityIdentifier = "onboarding-primary"
        primary.titles = [Strings.CloudOnboarding.continueAction]
        primary.action = { [weak self] in
            self?.say(nil)
            await self?.start?()
        }
    }

    override var artSide: CGFloat { CloudProfileLayout.Metrics.avatar }
    override func layoutArt(_ art: CGRect, caption: CGRect, shown: Bool) {
        // Wherever the step keeps its title: the scroll, or the view.
        if let host = titleLabel.superview, picture.superview !== host { host.addSubview(picture) }
        picture.alpha = shown ? 1 : 0
        picture.setLayoutFrame(art)
    }

    private func pointsLayout(width: CGFloat) -> OnboardingPointsLayout {
        OnboardingPointsLayout(width: width, words: points.map(\.measurable), firstLine: points.first?.lineHeight ?? 0)
    }

    override func contentHeight(width: CGFloat) -> CGFloat { pointsLayout(width: width).size.height }

    override func layoutContent() {
        for ((icon, label), frame) in zip(zip(icons, points), pointsLayout(width: content.bounds.width).centred(in: content.bounds.width)) {
            icon.setLayoutFrame(frame.icon)
            label.setLayoutFrame(frame.text)
        }
    }

    /// Its picture, read since.
    func show(_ mark: Row.Mark) { picture.show(mark) }

    func say(_ problem: String?) { warn(problem) }
}
#endif
