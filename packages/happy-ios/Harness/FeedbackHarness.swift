#if (DEBUG || HAPPY_FIXTURES) && canImport(UIKit)
import Foundation
import HappyCore
@testable import HappyUI
import UIKit

/// Feedback in the harness never reaches the Happy team. `-feedback
/// <answers>` answers each send in turn, `unreachable`, `busy`, `refused`,
/// `tooLong` or `sent`, and the last of them from then on; without it every
/// send is unreachable. With `-HappyCloudAPI <a stub's origin>` the app's
/// own sending runs, against that stub, with no draft of an earlier launch
/// unless `-feedbackDraftKept`.
@MainActor
enum FeedbackHarness {
    static func prepare(_ arguments: [String]) {
        func option(_ name: String) -> String? {
            arguments.firstIndex(of: name).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
        }
        if option("-HappyCloudAPI")?.hasPrefix("http://127.0.0.1:") == true {
            if !arguments.contains("-feedbackDraftKept") { FeedbackScreens.forget() }
            return
        }
        let answers = Answers((option("-feedback") ?? "unreachable").split(separator: ",").map(String.init))
        FeedbackScreens.stand = FeedbackStore(appVersion: "2027.1.1", os: UIDevice.current.systemName + " " + UIDevice.current.systemVersion) { _ in
            try? await Task.sleep(for: .milliseconds(600))
            return await answers.next()
        }
    }

    private actor Answers {
        private var left: [String]
        init(_ answers: [String]) { left = answers }

        func next() -> FeedbackFailure? {
            let answer = left.count > 1 ? left.removeFirst() : left.first
            return switch answer {
            case "busy": .busy(minutes: 5)
            case "refused": .refused
            case "tooLong": .tooLong
            case "sent": nil
            default: .unreachable
            }
        }
    }
}
#endif
