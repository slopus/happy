import Foundation
import XCTest
@testable import HappyCore

/// What is on screen is read first, a few at a time, and what nobody waits
/// for gives up its place.
@MainActor
final class PictureQueueTests: XCTestCase {
    /// A server that answers when told to.
    private actor Server {
        private(set) var started: [String] = []
        private(set) var cancelled: [String] = []
        private var held: [String: CheckedContinuation<Void, Never>] = [:]

        func read(_ key: String) async -> Data? {
            started.append(key)
            await withTaskCancellationHandler {
                await withCheckedContinuation { held[key] = $0 }
            } onCancel: {
                Task { await self.cancel(key) }
            }
            return Task.isCancelled ? nil : Data(key.utf8)
        }

        func answer(_ key: String) { held.removeValue(forKey: key)?.resume() }
        private func cancel(_ key: String) { cancelled.append(key); answer(key) }
    }

    @MainActor private final class Row {
        var rank: PictureQueue.Rank
        init(_ rank: PictureQueue.Rank) { self.rank = rank }
    }

    private let server = Server()

    private func ask(_ queue: PictureQueue, _ key: String, _ row: Row) -> Task<Data?, Never> {
        let server = server
        return Task { await queue.data(key, place: { row.rank }) { await server.read(key) } }
    }

    private func started(_ expected: [String], file: StaticString = #filePath, line: UInt = #line) async {
        for _ in 0..<400 {
            if await server.started.count >= expected.count { break }
            try? await Task.sleep(for: .milliseconds(5))
        }
        // Long enough for one too many to show.
        try? await Task.sleep(for: .milliseconds(30))
        let started = await server.started
        // Those started together arrive in any order.
        XCTAssertEqual(started.sorted(), expected.sorted(), file: file, line: line)
    }

    func testHappyCloudReadsMoreAtOnce() async {
        for (cloud, limit, offscreen) in [(true, 16, 6), (false, 6, 2)] {
            let before = await server.started.count
            let queue = PictureQueue.reading(cloud: cloud)
            let away = Row(.nearby), here = Row(.visible)
            var tasks = (0..<20).map { ask(queue, "away\(cloud)\($0)", away) }
            try? await Task.sleep(for: .milliseconds(100))
            let first = await server.started.count
            XCTAssertEqual(first - before, offscreen)
            tasks += (0..<20).map { ask(queue, "here\(cloud)\($0)", here) }
            try? await Task.sleep(for: .milliseconds(100))
            let all = await server.started.count
            XCTAssertEqual(all - before, limit)
            tasks.forEach { $0.cancel() }
        }
    }

    func testReadsAtOnceUpToTheLimitAndTheVisibleFirst() async {
        let queue = PictureQueue(limit: 2, offscreenLimit: 1)
        let away = Row(.nearby), here = Row(.visible)
        let tasks = [ask(queue, "away1", away), ask(queue, "away2", away), ask(queue, "here1", here), ask(queue, "here2", here), ask(queue, "here3", here)]
        await started(["here1", "here2"])
        await server.answer("here1")
        await started(["here1", "here2", "here3"])
        await server.answer("here2")
        // One place off screen, however many are free.
        await started(["here1", "here2", "here3", "away1"])
        await server.answer("here3")
        await started(["here1", "here2", "here3", "away1"])
        await server.answer("away1")
        await started(["here1", "here2", "here3", "away1", "away2"])
        await server.answer("away2")
        for (task, key) in zip(tasks, ["away1", "away2", "here1", "here2", "here3"]) {
            let data = await task.value
            XCTAssertEqual(data, Data(key.utf8))
        }
    }

    func testScrollingWhileWaitingChangesWhoIsNext() async {
        let queue = PictureQueue(limit: 1, offscreenLimit: 1)
        let first = Row(.visible), second = Row(.visible), third = Row(.nearby)
        let tasks = [ask(queue, "first", first)]
        await started(["first"])
        let more = [ask(queue, "second", second), ask(queue, "third", third)]
        await started(["first"])
        second.rank = .nearby
        third.rank = .visible
        await server.answer("first")
        await started(["first", "third"])
        await server.answer("third")
        await started(["first", "third", "second"])
        await server.answer("second")
        for task in tasks + more { let data = await task.value; XCTAssertNotNil(data) }
    }

    func testOneReadIsSharedAndOutlivesOneOfItsWaiters() async {
        let queue = PictureQueue(limit: 2)
        let row = Row(.visible)
        let gone = ask(queue, "face", row), stays = ask(queue, "face", row)
        await started(["face"])
        gone.cancel()
        let nothing = await gone.value
        XCTAssertNil(nothing)
        await server.answer("face")
        let data = await stays.value
        XCTAssertEqual(data, Data("face".utf8))
        await started(["face"])
    }

    func testAWaitingReadNobodyWantsIsNeverStarted() async {
        let queue = PictureQueue(limit: 1)
        let row = Row(.visible)
        let first = ask(queue, "first", row)
        await started(["first"])
        let gone = ask(queue, "gone", row)
        try? await Task.sleep(for: .milliseconds(20))
        gone.cancel()
        let nothing = await gone.value
        XCTAssertNil(nothing)
        let last = ask(queue, "last", row)
        await server.answer("first")
        await started(["first", "last"])
        await server.answer("last")
        _ = await (first.value, last.value)
    }

    func testAReadUnderWayGivesWayOnlyToAVisibleOne() async {
        let queue = PictureQueue(limit: 1)
        let away = Row(.nearby), here = Row(.visible)
        let gone = ask(queue, "gone", here)
        await started(["gone"])
        gone.cancel()
        _ = await gone.value
        let nearby = ask(queue, "nearby", away)
        await started(["gone"])
        var cancelled = await server.cancelled
        XCTAssertEqual(cancelled, [])
        let visible = ask(queue, "visible", here)
        await started(["gone", "visible"])
        cancelled = await server.cancelled
        XCTAssertEqual(cancelled, ["gone"])
        await server.answer("visible")
        await started(["gone", "visible", "nearby"])
        await server.answer("nearby")
        _ = await (nearby.value, visible.value)
    }

    func testAFailedReadFreesItsPlaceAndCanBeAskedForAgain() async {
        let queue = PictureQueue(limit: 1)
        let failed = await queue.data("face") { nil }
        XCTAssertNil(failed)
        let data = await queue.data("face") { Data([1]) }
        XCTAssertEqual(data, Data([1]))
    }
}
