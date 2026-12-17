#if canImport(UIKit)
import HappyCore
@testable import HappyUI
import HappyWire
import UIKit
import XCTest

/// The relay can answer after a QR scan, a link or an interruption. Hold
/// the answer deliberately, ignoring cancellation, to check each race.
private actor HeldLookup {
    private var pending: CheckedContinuation<SignInRequestLink?, Never>?
    private(set) var calls = 0
    private(set) var cancelled = false

    func read() async -> SignInRequestLink? {
        calls += 1
        let link = await withCheckedContinuation { pending = $0 }
        cancelled = Task.isCancelled
        return link
    }

    func answer() {
        pending?.resume(returning: SignInRequestLink(encodedPublicKey: CanonicalBase64URL.encode(Data(0..<32))))
        pending = nil
    }
}

@MainActor
final class HostedPrismScannerTests: XCTestCase {
    private let prefix = PrismPrefix("kVg7gfuAWy")!
    private var window: UIWindow?
    private var reads: [QRScannerViewController.Reading?] = []

    override func tearDown() async throws {
        window?.isHidden = true
        window = nil
        try await super.tearDown()
    }

    private func show(_ camera: FixtureCamera) async throws -> QRScannerViewController {
        let presenter = UIViewController()
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: presenter)
        let scanner = QRScannerViewController(camera: camera)
        scanner.onFinish = { [weak self] in self?.reads.append($0) }
        presenter.present(scanner, animated: false)
        scanner.view.layoutIfNeeded()
        return scanner
    }

    private func until(_ done: () async -> Bool, file: StaticString = #filePath, line: UInt = #line) async throws {
        let deadline = ContinuousClock.now + .seconds(4)
        while ContinuousClock.now < deadline {
            if await done() { return }
            try await Task.sleep(for: .milliseconds(10))
        }
        XCTFail("Expected scanner state was not reached", file: file, line: line)
        throw CancellationError()
    }

    func testProgressNeedsAllFourPagesAndFailureKeepsQRLive() async throws {
        let camera = FixtureCamera()
        let scanner = try await show(camera)
        let bar = try XCTUnwrap(scanner.view.subviews.compactMap { $0 as? PrismProgressView }.first)
        XCTAssertTrue(bar.isHidden)
        XCTAssertTrue(Strings.Scanner.hint.contains("H"))
        scanner.resolve = { _ in XCTFail("No request for partial input"); return nil }
        for count in [1, 2, 3, 0] {
            camera.onPrism?(.progress(count))
            XCTAssertEqual(bar.pages, count)
            XCTAssertEqual(bar.isHidden, count == 0)
        }
        scanner.resolve = { _ in nil }
        camera.onPrism?(.complete(prefix))
        XCTAssertEqual(bar.pages, 4)
        try await until { bar.isHidden }
        XCTAssertTrue(scanner.view.subviews.contains { ($0 as? StyledLabel)?.string == Strings.Scanner.fallback && !$0.isHidden })
        scanner.resolve = { _ in XCTFail("Do not loop on an expired H"); return nil }
        camera.onPrism?(.complete(prefix))
        XCTAssertTrue(bar.isHidden)
        XCTAssertTrue(camera.state.running)
        camera.read(["ordinary QR"])
        try await until { !self.reads.isEmpty }
        XCTAssertEqual(reads, [.text("ordinary QR")])
    }

    func testReduceMotionShowsAllReceivedTilesWithoutAnimatingThem() throws {
        let view = PrismProgressView()
        let tiles = try XCTUnwrap(view.layer.sublayers).compactMap { $0 as? CAGradientLayer }
        XCTAssertEqual(tiles.count, 7)
        for count in 1...4 {
            view.show(count, reduceMotion: true)
            XCTAssertEqual(tiles.filter { $0.opacity == 1 }.count, min(7, count * 2))
            XCTAssertTrue(tiles.allSatisfy { $0.animationKeys()?.isEmpty ?? true })
        }
    }

    func testQRWinsDuringLookupAndCameraStopsOnce() async throws {
        let camera = FixtureCamera()
        let scanner = try await show(camera)
        let held = HeldLookup()
        scanner.resolve = { _ in await held.read() }
        camera.onPrism?(.complete(prefix))
        camera.onPrism?(.complete(prefix))
        try await until { await held.calls == 1 }
        camera.read(["ordinary QR"])
        await held.answer()
        try await until { await held.cancelled }
        try await until { !self.reads.isEmpty }
        XCTAssertEqual(reads, [.text("ordinary QR")])
        XCTAssertEqual(camera.calls.filter { $0 == .stop }.count, 1)
    }

    func testExternalLinkCancelsTheLookupAndFinishesOnce() async throws {
        let camera = FixtureCamera()
        let scanner = try await show(camera)
        let held = HeldLookup()
        scanner.resolve = { _ in await held.read() }
        camera.onPrism?(.complete(prefix))
        try await until { await held.calls == 1 }
        var links = 0
        scanner.closeForLink { links += 1 }
        scanner.closeForLink { links += 1 }
        await held.answer()
        try await until { await held.cancelled }
        try await until { links == 1 }
        XCTAssertEqual(reads, [nil])
        XCTAssertEqual(camera.calls.filter { $0 == .stop }.count, 1)
    }

    func testCancellingTheReaderClosesTheScannerAndIgnoresLateLookup() async throws {
        let presenter = UIViewController()
        window = hostedKeyWindow(in: try await hostedActiveScene(), root: presenter)
        let camera = FixtureCamera()
        let original = CameraEnvironment.engine
        defer { CameraEnvironment.engine = original }
        CameraEnvironment.engine = { camera }
        let reader = Task { await HappyScan.read(from: presenter) }
        try await until { camera.state.running && presenter.presentedViewController?.isBeingPresented == false }
        let scanner = try XCTUnwrap(presenter.presentedViewController as? QRScannerViewController)
        let held = HeldLookup()
        scanner.resolve = { _ in await held.read() }
        camera.onPrism?(.complete(prefix))
        try await until { await held.calls == 1 }
        reader.cancel()
        try await until { !camera.state.running }
        await held.answer()
        try await until { await held.cancelled }
        try await until { presenter.presentedViewController == nil }
        let result = await reader.value
        XCTAssertNil(result)
    }

    func testInterruptionInvalidatesAnInFlightLookupEvenAfterResuming() async throws {
        let camera = FixtureCamera()
        let scanner = try await show(camera)
        let held = HeldLookup()
        scanner.resolve = { _ in await held.read() }
        camera.onPrism?(.complete(prefix))
        try await until { await held.calls == 1 }
        camera.report { $0.interruption = .background }
        camera.report { $0.interruption = nil }
        await held.answer()
        try await until { await held.cancelled }
        camera.read(["resumed QR"])
        try await until { !self.reads.isEmpty }
        XCTAssertEqual(reads, [.text("resumed QR")])
    }
}
#endif
