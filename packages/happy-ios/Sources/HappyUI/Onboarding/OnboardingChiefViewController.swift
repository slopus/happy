#if canImport(UIKit)
import HappyCore
import HappyLayout
import UIKit

/// The walk's last page, for every person: who their Chief of Staff is.
/// Finishing onboarding no longer sends it its first prompt, which went
/// before a provider just set up counted; Start sends it
/// (`OnboardingDriver.startChiefOfStaff`), then its conversation opens.
/// It stays, its Start spinning, until that answers; a failure says so
/// here and Start can be pressed again. Shown again on a later launch
/// while the server says the prompt hasn't gone (`Onboarding.chiefIntroOwed`).
final class OnboardingChiefViewController: CloudStageViewController, OnboardingStepScreen {
    /// Start's work: nil once it has opened the conversation.
    var start: (() async -> Void)?

    init(context: AppContext, chief: Onboarding.ChiefOfStaff, owner: Bool?) {
        typealias Text = Strings.CloudOnboarding
        super.init(context: context, scene: .robot, title: Text.chiefTitle(chief.name), body: Text.chiefBody(owner: owner), primary: Text.chiefStart)
        raisesHeader = true
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.accessibilityIdentifier = "onboarding-chief"
        primary.accessibilityIdentifier = "onboarding-primary"
        primary.action = { [weak self] in
            self?.say(nil)
            await self?.start?()
        }
    }

    /// New words in place: its name, or the person's role, read since.
    func show(_ chief: Onboarding.ChiefOfStaff, owner: Bool?) {
        typealias Text = Strings.CloudOnboarding
        let title = Text.chiefTitle(chief.name), body = Text.chiefBody(owner: owner)
        guard titleLabel.string != title || bodyLabel.string != body else { return }
        titleLabel.string = title
        bodyLabel.string = body
        relayout()
    }

    func say(_ problem: String?) { warn(problem) }
}
#endif
