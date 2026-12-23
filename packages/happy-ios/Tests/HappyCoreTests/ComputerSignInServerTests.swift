import Foundation
import HappyCore
import XCTest

/// Whose a computer's code is when it is scanned outside setup.
final class ComputerSignInServerTests: XCTestCase {
    private func kept(_ name: String) -> AgentConnection {
        var connection = AgentConnection(id: name, name: name)
        connection.server = "https://\(name).test"
        return connection
    }

    func testTheServerBeingSetUpAndNeverAGuess() {
        let core = kept("core"), new = kept("new"), other = kept("other")
        func server(_ kept: [AgentConnection], _ chats: [String]?, open: String? = "core") -> String? {
            ComputerSignIn.server(among: kept, open: open, chats: chats)
        }
        XCTAssertEqual(server([core, new], ["https://new.test"]), "new", "the one being set up, not the open one")
        XCTAssertEqual(server([core, new], []), "core", "nothing being set up: the open one, as ever")
        XCTAssertNil(server([core, new, other], ["https://new.test", "https://other.test"]), "two being set up")
        XCTAssertNil(server([core], ["https://new.test"]), "being set up, but not signed in to here")
        XCTAssertEqual(server([core, new], nil), "core", "the list not read: the open one, named, with the others a tap away")
        XCTAssertEqual(server([core], nil), "core", "nothing else it could be")
        XCTAssertNil(server([core], nil, open: nil), "none open")
        XCTAssertNil(server([core], [], open: nil), "none open")
    }

    func testOnlyTheOpenOfSignInsThatStillReadTheSameIsOffered() {
        func check(_ named: [(id: String, name: String)], open: String?, _ offered: Set<String>, _ openOne: String?, line: UInt = #line) {
            let offers = ComputerSignIn.offers(named, open: open)
            XCTAssertEqual(offers.offered, offered, line: line)
            XCTAssertEqual(offers.openOne, openOne, line: line)
        }
        check([("a", "@x"), ("b", "@y")], open: "a", ["a", "b"], nil)
        check([("a", "@x"), ("b", "@x"), ("c", "@y")], open: "a", ["a", "c"], "a")
        check([("a", "@x"), ("b", "@x"), ("c", "@y")], open: "c", ["c"], nil)
        check([("a", "@x"), ("b", "@x")], open: nil, [], nil)
        check([("a", "@x"), ("b", "@x"), ("c", "@y"), ("d", "@y")], open: "a", ["a"], "a")
    }

    func testOnlySignInsThatReadTheSameSayMore() {
        let x = HappyCloud.server(named: "acme"), y = HappyCloud.server(named: "globex")
        XCTAssertEqual(ComputerSignIn.names([("Acme", x, "Sam"), ("Globex", y, "Kim")]), ["Acme", "Globex"])
        XCTAssertEqual(ComputerSignIn.names([("Acme", x, "Sam"), ("Acme", y, "Sam")]), ["Acme · @acme", "Acme · @globex"])
        XCTAssertEqual(ComputerSignIn.names([("@acme", x, "Sam"), ("@acme", x, "Kim")]), ["@acme · Sam", "@acme · Kim"])
        XCTAssertEqual(ComputerSignIn.names([("Acme", x, "Sam"), ("Acme", x, "Kim"), ("Acme", y, "Sam")]), ["Acme · @acme · Sam", "Acme · @acme · Kim", "Acme · @globex"])
        XCTAssertEqual(ComputerSignIn.names([("@acme", x, "Sam"), ("@acme", x, nil)]), ["@acme · Sam", "@acme"], "no name kept: nothing to say")
    }
}
