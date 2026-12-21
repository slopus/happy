import HappyCore
@testable import HappyUI
import UIKit

/// The onboarding chat's setup-step cards (computer, AI, Add a card, Add
/// credit) played by `OnboardingChatFake`'s `steps` scene, done by the app's
/// own step host over ClusterHarness's stand-in server, its gates from
/// `-gates` (`-screen cluster -gates computer,inference,paymentMethod,payment -open chatSteps`).
enum OnboardingChatStepsHarness {
    @MainActor static func open(window: UIWindow, context: AppContext, session: Session, connection: String) {
        CloudScreens.makeStepHost = { _ in
            ClientStepHost(client: session.client, context: context, handle: "acme", connection: connection, engine: session.engine)
        }
        window.rootViewController = CloudScreensPreview.make(context: context, token: "", screen: "chatSteps", name: nil)
    }
}
