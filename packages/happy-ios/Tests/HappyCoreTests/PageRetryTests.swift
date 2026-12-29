import Foundation
@testable import HappyCore
import HappyWire
import XCTest

final class PageRetryTests: XCTestCase {
    private func shown() -> PageRetry {
        var retry = PageRetry()
        XCTAssertNil(retry.setVisible(true, now: 0))
        retry.start(now: 0)
        return retry
    }

    func testItBacksOffToItsCapAndNeverGivesUp() {
        var retry = shown()
        var waits: [TimeInterval] = []
        for n in 0..<500 {
            guard case .wait(let delay)? = retry.failed(now: Double(n)) else { return XCTFail("gave up after \(n)") }
            waits.append(delay)
            XCTAssertEqual(retry.due(), .retry)
            retry.start(now: Double(n))
        }
        XCTAssertEqual(waits.prefix(7), [1, 2, 4, 8, 12, 12, 12])
        XCTAssertEqual(waits.last, 12)
    }

    func testOneTryAtATime() {
        var retry = shown()
        XCTAssertNil(retry.due(), "One is on its way")
        XCTAssertEqual(retry.failed(now: 1), .wait(1))
        XCTAssertNil(retry.failed(now: 1), "The next is to come already")
        XCTAssertEqual(retry.failures, 1)
        retry.start(now: 2)
        XCTAssertNil(retry.due())
        XCTAssertNil(retry.linked(reached: true, now: 3), "A fresh try isn't started over")
        XCTAssertEqual(retry.linked(reached: true, now: 6), .retry, "One from before the link was back may hang there")
        XCTAssertNil(retry.linked(reached: false, now: 60), "One on a link that was there all along is left alone")
    }

    func testAHungTryIsStartedOverEachTimeLater() {
        var retry = shown()
        XCTAssertNil(retry.overdue(now: 29), "Not yet")
        var now: TimeInterval = 0
        for limit in [30.0, 60, 120, 120] {
            XCTAssertEqual(retry.left(now: now), limit)
            now += limit
            XCTAssertEqual(retry.overdue(now: now), .retry)
            retry.start(now: now)
        }
        XCTAssertEqual(retry.failures, 4)
        XCTAssertTrue(retry.says(now: now))
        retry.arrived()
        XCTAssertNil(retry.left(now: now), "What arrives is never started over")
        XCTAssertNil(retry.overdue(now: now + 900))

        var covered = shown()
        XCTAssertNil(covered.setVisible(false, now: 1))
        XCTAssertNil(covered.overdue(now: 40), "Off screen nothing is tried")
        XCTAssertEqual(covered.setVisible(true, now: 50), .retry)
    }

    func testEveryThirdFailureInARowMakesThePageAnew() {
        var retry = shown()
        var anew: [Int] = []
        for n in 1...7 { _ = retry.failed(now: Double(n)); if retry.rebuilds { anew.append(n) }; retry.start(now: Double(n)) }
        XCTAssertEqual(anew, [3, 6])
    }

    func testNothingIsTriedOffScreenOrInTheBackground() {
        var retry = PageRetry()
        retry.start(now: 0)
        XCTAssertEqual(retry.failed(now: 1), .hold, "Not on screen yet")
        XCTAssertNil(retry.due())
        XCTAssertNil(retry.linked(reached: true, now: 2))
        XCTAssertEqual(retry.setVisible(true, now: 3), .retry)

        retry.start(now: 3)
        XCTAssertEqual(retry.failed(now: 4), .wait(1))
        XCTAssertEqual(retry.setForeground(false, now: 5), .hold)
        XCTAssertNil(retry.due())
        XCTAssertNil(retry.setVisible(false, now: 6))
        XCTAssertNil(retry.setForeground(true, now: 7), "In front, with the page still covered")
        XCTAssertEqual(retry.setVisible(true, now: 8), .retry)
    }

    func testBackInFrontOrOnlineItTriesAtOnceAndStartsTheWaitsOver() {
        var retry = shown()
        for n in 0..<6 { _ = retry.failed(now: Double(n)); retry.start(now: Double(n)) }
        XCTAssertEqual(retry.failed(now: 10), .wait(12))
        XCTAssertEqual(retry.linked(reached: true, now: 11), .retry)
        retry.start(now: 11)
        XCTAssertEqual(retry.failed(now: 12), .wait(1))
        retry.start(now: 13)
        XCTAssertEqual(retry.failed(now: 14), .wait(2))
        XCTAssertEqual(retry.setForeground(false, now: 15), .hold)
        XCTAssertEqual(retry.setForeground(true, now: 100), .retry)
        retry.start(now: 100)
        XCTAssertEqual(retry.failed(now: 101), .wait(1))
    }

    func testATrySuspendedWithTheAppIsStartedOver() {
        var retry = shown()
        XCTAssertNil(retry.setForeground(false, now: 1))
        XCTAssertEqual(retry.setForeground(true, now: 500), .retry)
    }

    func testAPageThatShowsIsLeftAlone() {
        var retry = shown()
        retry.arrived()
        XCTAssertNil(retry.setForeground(false, now: 1))
        XCTAssertNil(retry.setForeground(true, now: 2))
        XCTAssertNil(retry.linked(reached: true, now: 90))
        XCTAssertNil(retry.due())
        XCTAssertFalse(retry.says(now: 1000))
    }

    func testAPageThatKeepsBreakingOffBacksOffToo() {
        var retry = shown()
        retry.arrived()
        XCTAssertEqual(retry.failed(now: 1), .wait(1))
        retry.start(now: 2)
        retry.arrived()
        XCTAssertEqual(retry.failed(now: 3), .wait(2))
        retry.start(now: 5)
        retry.end()
        XCTAssertEqual(retry.failed(now: 6), .wait(1), "Whole once, it starts over")
    }

    func testItSaysNothingUntilTheTroubleLasts() {
        var retry = shown()
        XCTAssertFalse(retry.says(now: 60), "A slow load is only slow")
        _ = retry.failed(now: 0.5)
        XCTAssertFalse(retry.says(now: 2.9))
        XCTAssertTrue(retry.says(now: 3))
        retry.start(now: 3.1)
        XCTAssertTrue(retry.says(now: 3.1), "The words stay through the tries")
        _ = retry.setForeground(false, now: 4)
        _ = retry.setForeground(true, now: 100)
        XCTAssertFalse(retry.says(now: 101), "Back, it looks like a load again first")
        XCTAssertTrue(retry.says(now: 103))
        retry.end()
        XCTAssertFalse(retry.says(now: 200))
    }
}

final class PageAnswerTests: XCTestCase {
    func testWhatMayPassIsTriedAgain() {
        let passing: [any Error] = [
            URLError(.notConnectedToInternet), URLError(.timedOut), URLError(.networkConnectionLost), PairingError.unavailable, PairingError.invalidResponse,
            BrowserError.timeout, BrowserError.unavailable, BrowserError.computeGone, BrowserError.upstream(503),
            AgentClientError.status(502, code: nil, message: nil), AgentClientError.status(503, code: nil, message: nil),
            AgentClientError.status(504, code: nil, message: nil), AgentClientError.status(429, code: nil, message: nil),
            AgentClientError.status(500, code: nil, message: nil), AgentClientError.retryAfter(429, until: Date()),
        ]
        for error in passing { XCTAssertTrue(PageAnswer.passes(error), "\(error)") }
    }

    func testDefiniteAnswersAreNot() {
        let definite: [any Error] = [
            AgentClientError.status(404, code: nil, message: nil), AgentClientError.status(403, code: nil, message: nil), AgentClientError.status(410, code: nil, message: nil),
            AgentClientError.status(501, code: nil, message: nil), AgentClientError.revoked, AgentClientError.invalidResponse,
            TunnelRefusal(status: 401, contentType: nil, body: Data()), BrowserError.liveUnavailable, BrowserError.forbidden, BrowserError.tunnelsBlocked,
            BrowserError.upstream(404), MediaError.status(404), CancellationError(),
        ]
        for error in definite { XCTAssertFalse(PageAnswer.passes(error), "\(error)") }
    }

    func testAPagesProblems() {
        for problem in [BrowserProblem.noNetwork, .computerUnreachable, .hostNotFound, .serverNotResponding, .timedOut, .computeDisconnected, .unavailable, .other("odd"),
                        .http(status: 502), .http(status: 429)] {
            XCTAssertTrue(PageAnswer.passes(problem), "\(problem)")
        }
        for problem in [BrowserProblem.liveUnavailable, .tunnelsBlocked, .signInRequired, .insecure, .crashed, .unsupported(scheme: "x"), .http(status: 404), .http(status: 403)] {
            XCTAssertFalse(PageAnswer.passes(problem), "\(problem)")
        }
        XCTAssertFalse(PageAnswer.passes(.other("type"), error: NSError(domain: BrowserProblem.webKitErrorDomain, code: 100)))
        func refused(_ status: Int, _ code: String) -> Bool {
            PageAnswer.passes(.unavailable, refusal: BrowserProxyRefusal(status: status, code: "browser_proxy_" + code))
        }
        XCTAssertTrue(refused(429, "upstream_refused"))
        XCTAssertTrue(refused(503, "route_unavailable"))
        XCTAssertTrue(refused(500, "internal"))
        XCTAssertFalse(refused(403, "upstream_refused"))
        XCTAssertFalse(refused(404, "upstream_refused"))
        XCTAssertFalse(refused(403, "forbidden"))
    }

    func testOnlyNoAnswerAtAllIsTheConnection() {
        XCTAssertTrue(PageAnswer.isConnection(URLError(.timedOut)))
        XCTAssertTrue(PageAnswer.isConnection(PairingError.unavailable))
        XCTAssertFalse(PageAnswer.isConnection(AgentClientError.status(503, code: nil, message: nil)))
        XCTAssertFalse(PageAnswer.isConnection(BrowserError.unavailable))
        XCTAssertFalse(PageAnswer.isConnection(CancellationError()))
    }
}
