import Foundation
import XCTest
@testable import HappyCore

/// Two `@` lookups at once: the second waits for the first's refresh, gets
/// its files, and doesn't spin on the actor while it waits.
final class ComposerFileIndexSpinTests: XCTestCase {
    /// Holds every fetch until released; reports when the first one arrives.
    private actor Gate {
        private var released = false
        private var held: [CheckedContinuation<Void, Never>] = []
        private var arrived = false
        private var arrival: CheckedContinuation<Void, Never>?

        func pass() async {
            arrived = true
            arrival?.resume()
            arrival = nil
            if released { return }
            await withCheckedContinuation { held.append($0) }
        }

        func waitForFetch() async {
            if arrived { return }
            await withCheckedContinuation { arrival = $0 }
        }

        func release() {
            released = true
            held.forEach { $0.resume() }
            held = []
        }
    }

    /// The index's clock: once armed, each reading is reported. The index
    /// reads it on entering a lookup and then reaches the in-flight check
    /// without suspending, so a reading means that lookup is on the actor,
    /// about to wait on the refresh.
    private final class Clock: @unchecked Sendable {
        private let lock = NSLock()
        private var armed = false
        let readings: AsyncStream<Void>
        private let continuation: AsyncStream<Void>.Continuation

        init() {
            (readings, continuation) = AsyncStream.makeStream(of: Void.self)
        }

        func arm() { lock.withLock { armed = true } }

        func now() -> Date {
            if lock.withLock({ armed }) { continuation.yield() }
            return Date()
        }
    }

    func testALookupWaitingOnARefreshGetsItsFilesWithoutSpinning() async throws {
        let gate = Gate()
        let clock = Clock()
        let index = ComposerFileIndex(now: { clock.now() })
        let fetch: ComposerFileIndex.Fetch = { _ in
            await gate.pass()
            return SessionRipgrepResponse(success: true, exitCode: 0, stdout: "a.swift\nb.swift\n", stderr: nil, error: nil)
        }
        let done = expectation(description: "both lookups return")
        done.expectedFulfillmentCount = 2

        let first = Task.detached {
            let items = await index.search("a", sessionId: "s", fetch: fetch)
            done.fulfill()
            return items
        }
        await gate.waitForFetch()
        clock.arm()
        let second = Task.detached {
            let items = await index.search("b", sessionId: "s", fetch: fetch)
            done.fulfill()
            return items
        }
        var readings = clock.readings.makeAsyncIterator()
        _ = await readings.next()
        await gate.release()

        // A spinning waiter never returns; don't await its value then.
        guard await XCTWaiter().fulfillment(of: [done], timeout: 5) == .completed else {
            return XCTFail("a lookup waiting on the refresh never returned")
        }
        let firstFiles = await first.value
        let secondFiles = await second.value
        XCTAssertEqual(firstFiles.first?.fileName, "a.swift")
        XCTAssertEqual(secondFiles.first?.fileName, "b.swift")
    }
}
