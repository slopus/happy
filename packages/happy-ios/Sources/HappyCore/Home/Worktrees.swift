import Foundation

/// Git worktrees on a computer, through its `bash` RPC (utils/worktree.ts).
/// Happy puts them under `.dev/worktree/` in the repository.
public enum Worktrees {
    /// utils/worktreePaths.ts `WORKTREE_DIR`.
    public static let directory = ".dev/worktree"

    public struct Created: Equatable, Sendable {
        public var path: String
        public var branch: String
    }

    public enum Failure: Error, Equatable, LocalizedError {
        case notAGitRepository
        case unreachable(String)
        case failed(String)

        public var errorDescription: String? {
            switch self {
            case .notAGitRepository: L.native_worktrees_notAGitRepository
            case .unreachable(let message), .failed(let message): message
            }
        }
    }

    /// One existing worktree: its path and branch.
    public struct Entry: Equatable, Sendable {
        public var path: String
        public var branch: String
    }

    static let adjectives = [
        "clever", "happy", "swift", "bright", "calm",
        "bold", "quiet", "brave", "wise", "eager",
        "gentle", "quick", "sharp", "smooth", "fresh",
    ]
    static let nouns = [
        "ocean", "forest", "cloud", "star", "river",
        "mountain", "valley", "bridge", "beacon", "harbor",
        "garden", "meadow", "canyon", "island", "desert",
    ]

    public static func randomName() -> String {
        "\(adjectives.randomElement()!)-\(nouns.randomElement()!)"
    }

    /// `createWorktree`: a new branch in a new worktree, named like
    /// `swift-river`, with `-2` to `-4` tried when the name is taken.
    public static func create(
        ops: any HomeOps,
        machineId: String,
        basePath: String,
        name: String = randomName()
    ) async -> Result<Created, Failure> {
        let check = await bash(ops, machineId, "git worktree list --porcelain -z", basePath)
        guard check.success else {
            // -1 is the call itself failing, not git saying no.
            return .failure(check.exitCode == -1
                ? .unreachable(check.stderr.isEmpty ? L.native_worktrees_failedToConnectTo : check.stderr)
                : .notAGitRepository)
        }
        let fields = check.stdout.split(separator: "\0", maxSplits: 2)
        guard fields.count >= 2, fields[0].hasPrefix("worktree "), fields[1].hasPrefix("HEAD ") else {
            return .failure(.notAGitRepository)
        }
        let root = String(fields[0].dropFirst("worktree ".count))
        guard !root.isEmpty else { return .failure(.notAGitRepository) }

        // With --separate-git-dir the first entry can be the Git metadata directory.
        let top = await bash(ops, machineId, "git rev-parse --show-toplevel", root)
        guard top.success, top.stdout == root + "\n" || top.stdout == root + "\r\n" else {
            return .failure(.notAGitRepository)
        }

        // Place siblings in the main checkout but branch from the selected session's HEAD.
        var startPoint = ""
        if root != basePath {
            let head = await bash(ops, machineId, "git rev-parse --verify HEAD", basePath)
            if head.success {
                let revision = head.stdout.trimmingCharacters(in: .whitespacesAndNewlines)
                guard [40, 64].contains(revision.count), revision.allSatisfy(\.isHexDigit) else {
                    return .failure(.failed("Failed to create worktree"))
                }
                startPoint = " \(revision)"
            } else {
                // An unborn main checkout can still create an orphan worktree.
                let selected = await bash(ops, machineId, "git rev-parse --show-toplevel", basePath)
                guard head.exitCode == 128, selected.success, selected.stdout == top.stdout else {
                    return .failure(.failed(head.stderr.isEmpty ? "Failed to create worktree" : head.stderr))
                }
            }
        }

        func add(_ branch: String) async -> SessionBashResponse {
            await bash(ops, machineId, "git worktree add -b \(branch) \(directory)/\(branch)\(startPoint)", root)
        }
        var result = await add(name)
        if result.success {
            return .success(Created(path: "\(root)/\(directory)/\(name)", branch: name))
        }
        if result.stderr.contains("already exists") {
            for suffix in 2...4 {
                let numbered = "\(name)-\(suffix)"
                result = await add(numbered)
                if result.success {
                    return .success(Created(path: "\(root)/\(directory)/\(numbered)", branch: numbered))
                }
            }
        }
        return .failure(.failed(result.stderr.isEmpty ? L.native_worktrees_failedToCreateWorktree : result.stderr))
    }

    /// `listWorktrees`: every worktree but the main checkout, or none when
    /// the call fails.
    public static func list(ops: any HomeOps, machineId: String, basePath: String) async -> [Entry] {
        let result = await bash(ops, machineId, "git worktree list --porcelain", basePath)
        guard result.success else { return [] }
        return parse(result.stdout)
    }

    /// Porcelain blocks are separated by blank lines; the first is the main
    /// worktree.
    static func parse(_ porcelain: String) -> [Entry] {
        porcelain.components(separatedBy: "\n\n").dropFirst().compactMap { block in
            var path = ""
            var branch = ""
            for line in block.components(separatedBy: "\n") {
                if line.hasPrefix("worktree ") {
                    path = String(line.dropFirst("worktree ".count))
                } else if line.hasPrefix("branch refs/heads/") {
                    branch = String(line.dropFirst("branch refs/heads/".count))
                }
            }
            return path.isEmpty ? nil : Entry(path: path, branch: branch.isEmpty ? path : branch)
        }
    }

    /// ops.ts `machineBash`, which reports a failed call as exit code -1.
    private static func bash(_ ops: any HomeOps, _ machineId: String, _ command: String, _ cwd: String) async -> SessionBashResponse {
        do {
            return try await ops.machineBash(machineId: machineId, command: command, cwd: cwd)
        } catch {
            return SessionBashResponse(success: false, stdout: "", stderr: error.localizedDescription, exitCode: -1, error: nil)
        }
    }
}
