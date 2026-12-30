import Foundation

/// The styles a server has put before every widget's web page, by hash
/// (`WidgetTexts`). Each is asked for once however many pages wait, and
/// again after longer and longer while it can't be had.
public actor WidgetPageStyles {
    private let texts: WidgetTexts
    private let wait: @Sendable (Int) -> Duration
    private var held: [String: String] = [:]
    private var reading: [String: Task<WidgetTexts.Answer, Never>] = [:]
    private var failures: [String: (count: Int, next: ContinuousClock.Instant)] = [:]
    private var pursued: Set<String> = []

    public init(_ texts: WidgetTexts, wait: @escaping @Sendable (Int) -> Duration = WidgetTexts.wait) {
        self.texts = texts
        self.wait = wait
    }

    /// The styles `hash` names. After a failure the next try waits its time first.
    public func read(_ hash: String) async -> WidgetTexts.Answer {
        if let text = held[hash] { return .text(text) }
        if let task = reading[hash] { return await task.value }
        let next = failures[hash]?.next
        let task = Task { [texts] in
            if let next { try? await Task.sleep(until: next) }
            return await texts.read(hash)
        }
        reading[hash] = task
        let answer = await task.value
        reading[hash] = nil
        if case .text(let text) = answer {
            if held.count >= 4 { held = [:] }
            held[hash] = text
            failures[hash] = nil
        } else {
            let count = (failures[hash]?.count ?? 0) + 1
            failures[hash] = (count, .now + wait(count))
            // A deploy changed them: the widgets name the ones there are.
            if answer == .gone { await texts.reread() }
        }
        return answer
    }

    /// The newest this phone holds, to draw with while the ones asked for can't be had.
    public func newest() -> String? { texts.newest() }

    /// Goes on asking for `hash`, for the next page drawn.
    public func pursue(_ hash: String) {
        guard pursued.insert(hash).inserted else { return }
        Task {
            for _ in 0..<10 {
                guard await read(hash) == .failed else { break }
            }
            pursued.remove(hash)
        }
    }

    /// What is drawn for a page: the styles, then the file.
    public static func document(_ page: Data, styles: String) -> Data {
        Data("<!doctype html><style>\(styles)</style>".utf8) + page
    }
}
