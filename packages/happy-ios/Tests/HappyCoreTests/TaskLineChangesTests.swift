import Foundation
import XCTest
@testable import HappyCore

/// A Happy Cloud server's line counts (`GET /v0/tasks/repositories`),
/// summed as desktop's taskRepositories.ts sums them.
final class TaskLineChangesTests: XCTestCase {
    private static let listing = #"""
    {"tasks":[
      {"taskId":"task-1","agentId":"agent-1","repositories":[
        {"repositoryId":"r1","name":"happy","path":"slopus/happy","host":"github.com","avatar":null,"avatarUrl":null,"checkouts":[
          {"checkoutId":"c1","agentId":"agent-1","folder":"happy","branch":"main","status":"ready","scoped":false,"computer":{"id":"n1","name":"mini"},"changes":{"changedFiles":3,"insertions":10,"deletions":2,"comparison":"ready"}},
          {"checkoutId":"c2","agentId":"sub-1","folder":"happy","branch":"happy/x","status":"ready","scoped":true,"computer":null,"changes":{"changedFiles":1,"insertions":5,"deletions":7,"comparison":"ready"}},
          {"checkoutId":"c3","agentId":"sub-1","folder":"happy","branch":"happy/y","status":"failed","scoped":true,"computer":null,"changes":{"changedFiles":1,"insertions":100,"deletions":100,"comparison":"ready"}},
          {"checkoutId":"c4","agentId":"sub-2","folder":"happy","branch":"happy/z","status":"pending","scoped":true,"computer":null,"changes":null}
        ]},
        {"repositoryId":"r2","name":"cluster","path":"slopus/cluster","host":"github.com","avatar":null,"avatarUrl":null,"checkouts":[
          {"checkoutId":"c5","agentId":"agent-1","folder":"cluster","branch":"main","status":"ready","scoped":false,"computer":null,"changes":{"changedFiles":1,"insertions":1,"deletions":0,"comparison":"ready"}}
        ]}
      ]},
      {"taskId":"task-2","agentId":"agent-2","repositories":[
        {"repositoryId":"r1","name":"happy","path":"slopus/happy","host":"github.com","avatar":null,"avatarUrl":null,"checkouts":[
          {"checkoutId":"c6","agentId":"agent-2","folder":"happy","branch":"main","status":"ready","scoped":false,"computer":null,"changes":{"changedFiles":0,"insertions":0,"deletions":0,"comparison":"ready"}}
        ]}
      ]},
      {"taskId":"task-3","repositories":"not a list"}
    ]}
    """#

    private func row(task: String? = nil, agent: String, subtask: Bool = false) -> Row {
        var row = Row(id: "r:\(agent)", nodeId: "r:\(agent)", kind: subtask ? .session : .space, label: "", agentId: agent, targetKind: task == nil ? nil : "task")
        row.targetId = task
        row.isSubtask = subtask
        return row
    }

    func testATaskCountsItsTreeAndASubtaskOnlyItsOwn() throws {
        let lines = try JSONDecoder().decode(TaskLineChanges.self, from: Data(Self.listing.utf8))
        XCTAssertEqual(lines.changes(for: row(task: "task-1", agent: "agent-1")), GitLineChanges(approximate: false, insertions: 16, deletions: 9),
                       "every repository and subtask, the failed checkout and the unscanned one left out")
        XCTAssertEqual(lines.changes(for: row(agent: "sub-1", subtask: true)), GitLineChanges(approximate: false, insertions: 5, deletions: 7))
        XCTAssertNil(lines.changes(for: row(agent: "sub-2", subtask: true)), "Git hasn't looked yet")
        XCTAssertNil(lines.changes(for: row(task: "task-2", agent: "agent-2")), "nothing changed shows nothing")
        XCTAssertNil(lines.changes(for: row(task: "task-3", agent: "agent-3")), "one task it can't read is skipped, never the list")
        XCTAssertNil(lines.changes(for: row(agent: "agent-1")), "only task and subtask rows")
    }

    func testTheEventsThatReadThemAgain() {
        XCTAssertEqual(TaskLineChanges.events, ["checkout.updated", "checkout.deleted", "repository.updated"])
    }
}
