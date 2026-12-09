import Foundation
import XCTest
@testable import HappyCore

/// Two `@` lookups at once: the second waits for the first's refresh and must not spin.
final class ComposerFileIndexSpinTests: XCTestCase {
    func testConcurrentLookupsDoNotSpin() async throws {
        let index = ComposerFileIndex()
        let fetch: ComposerFileIndex.Fetch = { _ in
            try? await Task.sleep(nanoseconds: 200_000_000)
            return SessionRipgrepResponse(success: true, exitCode: 0, stdout: "a.swift\nb.swift\n", stderr: nil, error: nil)
        }
        let done = expectation(description: "both lookups return")
        done.expectedFulfillmentCount = 2
        let cpu0 = clock()
        Task.detached { _ = await index.search("a", sessionId: "s", fetch: fetch); done.fulfill() }
        try await Task.sleep(nanoseconds: 50_000_000)
        Task.detached { _ = await index.search("b", sessionId: "s", fetch: fetch); done.fulfill() }
        await fulfillment(of: [done], timeout: 5)
        let cpu = Double(clock() - cpu0) / Double(CLOCKS_PER_SEC)
        XCTAssertLessThan(cpu, 0.15, "CPU burned while waiting on the refresh")
    }
}
