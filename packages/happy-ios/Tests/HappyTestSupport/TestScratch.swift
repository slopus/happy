import Foundation

/// Foundation can ignore TMPDIR on Darwin. Keep fixture files in a directory
/// unique to this test process, even for concurrent runs of the same suite.
public enum TestScratch {
    /// The host driver and the UI test exchange files in the driver's run folder.
    public static var driver: URL { runRoot ?? directory }

    private static var runRoot: URL? {
        guard let path = ProcessInfo.processInfo.environment["HAPPY_TEST_SCRATCH"], !path.isEmpty else { return nil }
        return URL(fileURLWithPath: path, isDirectory: true)
    }

    public static let directory: URL = {
        #if os(iOS) && !targetEnvironment(simulator)
        let root = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        #else
        let root = runRoot ?? URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent(".context", isDirectory: true)
        #endif
        let folder = root.appendingPathComponent("tests-\(UUID())", isDirectory: true)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true,
                                                    attributes: [.posixPermissions: 0o700])
        } catch {
            fatalError("Could not create test scratch at \(folder.path): \(error)")
        }
        atexit { try? FileManager.default.removeItem(at: TestScratch.directory) }
        return folder
    }()
}
