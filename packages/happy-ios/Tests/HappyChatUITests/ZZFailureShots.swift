import XCTest
final class ZZFailureShots: NSObject, XCTestObservation {
    static let on: Void = { XCTestObservationCenter.shared.addTestObserver(ZZFailureShots()) }()
    func testCase(_ testCase: XCTestCase, didRecord issue: XCTIssue) {
        guard let dir = ProcessInfo.processInfo.environment["FAIL_SHOTS"] else { return }
        let name = testCase.name.replacingOccurrences(of: "-[", with: "").replacingOccurrences(of: "]", with: "").split(separator: " ").last.map(String.init) ?? "x"
        let line = issue.sourceCodeContext.location?.lineNumber ?? 0
        let said = issue.compactDescription
        MainActor.assumeIsolated {
            let at = URL(fileURLWithPath: dir).appendingPathComponent("\(name)-\(line)")
            for (i, screen) in XCUIScreen.screens.enumerated() { try? screen.screenshot().pngRepresentation.write(to: at.appendingPathExtension("\(i).png")) }
            try? (said + "\n" + XCUIApplication().debugDescription).write(to: at.appendingPathExtension("txt"), atomically: true, encoding: .utf8)
        }
    }
}


