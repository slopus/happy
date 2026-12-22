import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import XCTest
@testable import HappyCore

final class ConnectivityTests: XCTestCase {
    /// No path, or an error that says there is none, is offline before any probe.
    func testOfflineWithoutProbing() {
        XCTAssertEqual(ConnectivityDiagnosis.classify(pathSatisfied: false, error: URLError(.timedOut), probe: .success), .offline)
        XCTAssertEqual(ConnectivityDiagnosis.classify(pathSatisfied: true, error: URLError(.notConnectedToInternet), probe: .success), .offline)
        XCTAssertEqual(ConnectivityDiagnosis.classify(pathSatisfied: true, error: URLError(.dataNotAllowed), probe: .success), .offline)
    }

    /// Apple's page answered and Happy didn't: blocked, or a portal when a
    /// certificate was swapped on the way. Apple's page replaced: a portal.
    /// No answer from Apple either: offline, or unknown.
    func testProbeDecides() {
        XCTAssertEqual(ConnectivityDiagnosis.classify(pathSatisfied: true, error: URLError(.timedOut), probe: .success), .blocked)
        XCTAssertEqual(ConnectivityDiagnosis.classify(pathSatisfied: true, error: URLError(.cannotFindHost), probe: .success), .blocked)
        XCTAssertEqual(ConnectivityDiagnosis.classify(pathSatisfied: true, error: URLError(.serverCertificateUntrusted), probe: .success), .captivePortal)
        XCTAssertEqual(ConnectivityDiagnosis.classify(pathSatisfied: true, error: URLError(.timedOut), probe: .intercepted), .captivePortal)
        XCTAssertEqual(ConnectivityDiagnosis.classify(pathSatisfied: true, error: nil, probe: .failed(.timedOut)), .offline)
        XCTAssertEqual(ConnectivityDiagnosis.classify(pathSatisfied: true, error: URLError(.secureConnectionFailed), probe: .failed(nil)), .captivePortal)
        XCTAssertEqual(ConnectivityDiagnosis.classify(pathSatisfied: true, error: nil, probe: .failed(nil)), .unknown)
    }

    /// An ordinary reconnect is never checked: only a link still away after
    /// `checkAfter` is, and one away that long already is checked at once.
    func testCheckWaitsOutAnOrdinaryReconnect() {
        let away = Date(timeIntervalSince1970: 1_000)
        XCTAssertEqual(Connectivity.checkDelay(awaySince: away, now: away), Connectivity.checkAfter)
        XCTAssertEqual(Connectivity.checkDelay(awaySince: away, now: away.addingTimeInterval(4)), Connectivity.checkAfter - 4)
        XCTAssertEqual(Connectivity.checkDelay(awaySince: away, now: away.addingTimeInterval(Connectivity.checkAfter)), 0)
        XCTAssertEqual(Connectivity.checkDelay(awaySince: away, now: away.addingTimeInterval(60)), 0)
    }

    func testProbeAnswer() {
        let apple = Data("<HTML><HEAD><TITLE>Success</TITLE></HEAD><BODY>Success</BODY></HTML>".utf8)
        XCTAssertEqual(ConnectivityDiagnosis.probe(status: 200, redirected: false, body: apple), .success)
        XCTAssertEqual(ConnectivityDiagnosis.probe(status: 302, redirected: false, body: Data()), .intercepted)
        XCTAssertEqual(ConnectivityDiagnosis.probe(status: 200, redirected: true, body: apple), .intercepted)
        XCTAssertEqual(ConnectivityDiagnosis.probe(status: 200, redirected: false, body: Data("<html>Log in to Hotel Wi-Fi</html>".utf8)), .intercepted)
    }

    /// Only a failure to reach the other end is the network's; an answer is not.
    func testTransportErrors() {
        XCTAssertTrue(ConnectivityDiagnosis.isTransport(URLError(.timedOut)))
        XCTAssertFalse(ConnectivityDiagnosis.isTransport(URLError(.cancelled)))
        XCTAssertFalse(ConnectivityDiagnosis.isTransport(APIError.http(status: 503, body: "")))
    }

    func testLinkAway() {
        XCTAssertEqual(LinkState.away(nil), .connecting)
        XCTAssertEqual(LinkState.away(.unknown), .connecting)
        XCTAssertEqual(LinkState.away(.offline), .waitingForNetwork)
        XCTAssertEqual(LinkState.away(.captivePortal), .captivePortal)
        XCTAssertEqual(LinkState.away(.blocked), .networkBlocked)
        var down = HomeSnapshot()
        down.live = false
        XCTAssertEqual(LinkState.home(down, problem: .blocked), .networkBlocked)
        down.live = true
        XCTAssertEqual(LinkState.home(down, problem: .blocked), .syncing, "a live link ignores an old check")
    }

    /// A check stands for `freshFor` on the same path, and is dropped once
    /// a connection works.
    func testChecksOncePerPath() async {
        let probes = Counter()
        let now = Clock()
        let connectivity = Connectivity(path: { (true, 0) }, probe: { await probes.add(); return .success }, clock: { now.date })
        #if DEBUG
        connectivity.stub(nil)
        #endif
        let first = await connectivity.diagnose(after: URLError(.timedOut))
        let second = await connectivity.diagnose(after: URLError(.timedOut))
        XCTAssertEqual(first, .blocked)
        XCTAssertEqual(second, .blocked)
        let heard = await probes.count
        XCTAssertEqual(heard, 1)
        XCTAssertEqual(connectivity.latest, .blocked)
        now.date += Connectivity.freshFor + 1
        _ = await connectivity.diagnose()
        let again = await probes.count
        XCTAssertEqual(again, 2)
        connectivity.connected()
        XCTAssertNil(connectivity.latest)
        XCTAssertEqual(connectivity.current(URLError(.notConnectedToInternet)), .offline)
        XCTAssertEqual(connectivity.current(URLError(.timedOut)), .unknown)
    }

    private actor Counter {
        var count = 0
        func add() { count += 1 }
    }

    private final class Clock: @unchecked Sendable {
        var date = Date(timeIntervalSince1970: 1_000)
    }
}
