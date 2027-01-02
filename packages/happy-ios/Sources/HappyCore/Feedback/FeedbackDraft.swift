import Foundation

/// The feedback being written as it is kept on the phone, out of backups,
/// with the report last tried: sent again after the app was quit, the same
/// words are still that report.
public struct FeedbackDraft: Equatable, Sendable, Codable {
    struct Attempt: Equatable, Sendable, Codable {
        let id: UUID
        let text: String
        let appVersion: String?
        let os: String?
        let context: FeedbackContext

        init?(_ report: FeedbackReport) {
            guard let id = UUID(uuidString: report.id) else { return nil }
            (self.id, text, appVersion, os, context) = (id, report.text, report.appVersion, report.os, report.context)
        }

        var report: FeedbackReport { FeedbackReport(id: id, text: text, appVersion: appVersion, os: os, context: context) }
    }

    let text: String
    let attempt: Attempt?

    public static func file(in directory: URL?) -> File? {
        directory.map { File(url: $0.appendingPathComponent("feedback-draft.json")) }
    }

    /// Where it is kept. A file that can't be read or written costs only the
    /// draft's outliving the app, never the sheet.
    public struct File: Sendable {
        let url: URL
        private let queue = DispatchQueue(label: "feedback-draft", qos: .utility)

        init(url: URL) { self.url = url }

        func read() -> FeedbackDraft? {
            queue.sync { (try? Data(contentsOf: url)).flatMap { try? JSONDecoder().decode(FeedbackDraft.self, from: $0) } }
        }

        /// In the order called, off the caller's thread; nil removes it.
        public func write(_ draft: FeedbackDraft?) {
            queue.async { [url] in
                guard let draft, let data = try? JSONEncoder().encode(draft) else {
                    try? FileManager.default.removeItem(at: url)
                    return
                }
                try? FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                // As a call's history is written: protected, and out of backups.
                try? FileCallHistoryStore.save(data, to: url)
            }
        }
    }
}
