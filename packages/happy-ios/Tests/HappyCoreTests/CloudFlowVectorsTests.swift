import CoreFoundation
import Foundation
import XCTest
@testable import HappyCore

/// `CloudFlow.step` against the model's own traces
/// (`packages/happy-cloud-flow/vectors/cloud_flow.json`, written by the
/// Lean model): every named scenario and every random trace, each step's
/// effects and the whole flow after it, compared exactly. A client that
/// disagrees with the vectors is wrong; the file is read where it lives,
/// never copied.
final class CloudFlowVectorsTests: XCTestCase {
    /// The model's servers, names and passes are numbers; nothing is said
    /// of the account.
    private typealias Model = CloudFlow<Int, Int, Int, Never>

    /// JSON as it is written, a `true` never taken for a `1`.
    private indirect enum JSON: Equatable, CustomStringConvertible, ExpressibleByStringLiteral {
        case null
        case bool(Bool)
        case number(Int)
        case string(String)
        case array([JSON])
        case object([String: JSON])

        init(stringLiteral value: String) { self = .string(value) }

        // Dispatch on the parsed value once. Trying every Decodable type in
        // turn used to throw several errors per object in the 10,000+ steps.
        init(_ value: Any) throws {
            switch value {
            case let fields as [String: Any]: self = .object(try fields.mapValues(JSON.init))
            case let items as [Any]: self = .array(try items.map(JSON.init))
            case let text as String: self = .string(text)
            // Foundation bridges booleans and numbers to NSNumber.
            case let number as NSNumber where CFGetTypeID(number) == CFBooleanGetTypeID(): self = .bool(number.boolValue)
            case let number as NSNumber:
                guard let integer = Int(exactly: number) else { throw Unreadable("expected integer", .string(number.stringValue)) }
                self = .number(integer)
            case is NSNull: self = .null
            default: throw Unreadable("unsupported JSON value", nil)
            }
        }

        static func parse(_ data: Data) throws -> JSON {
            try JSON(JSONSerialization.jsonObject(with: data))
        }

        subscript(key: String) -> JSON? {
            guard case .object(let fields) = self else { return nil }
            return fields[key]
        }

        var int: Int? { if case .number(let value) = self { value } else { nil } }
        var string: String? { if case .string(let value) = self { value } else { nil } }
        var flag: Bool? { if case .bool(let value) = self { value } else { nil } }
        var items: [JSON]? { if case .array(let value) = self { value } else { nil } }

        var description: String {
            switch self {
            case .null: "null"
            case .bool(let value): "\(value)"
            case .number(let value): "\(value)"
            case .string(let value): "\"\(value)\""
            case .array(let value): "[" + value.map(\.description).joined(separator: ",") + "]"
            case .object(let value): "{" + value.keys.sorted().map { "\"\($0)\":\(value[$0]!)" }.joined(separator: ",") + "}"
            }
        }
    }

    private struct Unreadable: Error, CustomStringConvertible {
        let description: String
        init(_ what: String, _ json: JSON?) { description = "\(what): \(json?.description ?? "missing")" }
    }

    private static func vectors() throws -> JSON {
        // Tests/HappyCoreTests → packages/happy-ios → packages.
        let packages = URL(fileURLWithPath: #filePath).resolvingSymlinksInPath()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        let url = packages.appendingPathComponent("happy-cloud-flow/vectors/cloud_flow.json")
        return try JSON.parse(Data(contentsOf: url))
    }

    func testVectorsDistinguishFlagsFromTickets() throws {
        let values = try JSON.parse(Data(#"[true,1,false,0,"1",null]"#.utf8))
        XCTAssertEqual(values, .array([.bool(true), .number(1), .bool(false), .number(0), .string("1"), .null]))
        XCTAssertThrowsError(try JSON.parse(Data("[1.5]".utf8)))
    }

    // MARK: Reading the vectors' events (Vectors.lean's `eventJson`)

    private static func home(_ json: JSON?) throws -> Model.Home {
        guard let json, case .object(let fields) = json, Set(fields.keys) == ["waitlist", "servers", "chat", "chats"],
              let waitlist = json["waitlist"]?.flag, let servers = json["servers"]?.items,
              let chat = json["chat"]?.flag, let chats = json["chats"]?.items else { throw Unreadable("home", json) }
        return Model.Home(waitlist: waitlist, servers: try servers.map { try number($0) }, chat: chat, chats: try chats.map { try number($0) })
    }

    private static func number(_ json: JSON?) throws -> Int {
        guard let value = json?.int else { throw Unreadable("number", json) }
        return value
    }

    private static func problem(_ json: JSON?) throws -> CloudFlowProblem {
        switch json?.string {
        case "taken": return .taken
        case "refused": return .refused
        case "failed": return .failed
        default: throw Unreadable("problem", json)
        }
    }

    private static func access(_ json: JSON?) throws -> CloudServer.Access {
        switch json?.string {
        case "active": return .active
        case "waitlisted": return .waitlisted
        case "banned": return .banned
        default: throw Unreadable("access", json)
        }
    }

    /// Every field of `json` is one this reader takes: nothing in a vector
    /// is skipped.
    private static func fields(_ json: JSON, _ names: Set<String>) throws {
        guard case .object(let fields) = json, Set(fields.keys) == names else { throw Unreadable("fields \(names.sorted())", json) }
    }

    private static func result(_ json: JSON?) throws -> Model.Result {
        guard let json else { throw Unreadable("result", nil) }
        switch json["type"]?.string {
        case "home":
            try fields(json, ["type", "home"])
            return .home(try home(json["home"]))
        case "created":
            try fields(json, ["type", "server"])
            return .created(try number(json["server"]))
        case "rejected":
            try fields(json, ["type", "problem"])
            return .rejected(try problem(json["problem"]))
        case "admitted":
            try fields(json, ["type", "access", "pass"])
            return .admitted(try access(json["access"]), try number(json["pass"]))
        case "ready":
            try fields(json, ["type"])
            return .ready
        case "failed":
            try fields(json, ["type"])
            return .failed
        case "expired":
            try fields(json, ["type"])
            return .expired
        default: throw Unreadable("result", json)
        }
    }

    private static func event(_ json: JSON?) throws -> Model.Event {
        guard let json else { throw Unreadable("event", nil) }
        switch json["type"]?.string {
        case "opened":
            try fields(json, ["type", "account"])
            guard let account = json["account"]?.flag else { throw Unreadable("opened", json) }
            return .opened(account: account)
        case "openedKept":
            try fields(json, ["type", "server"])
            return .openedKept(try number(json["server"]))
        case "serverTapped":
            try fields(json, ["type", "server"])
            return .serverTapped(try number(json["server"]))
        case "submitted":
            try fields(json, ["type", "name"])
            return .submitted(try number(json["name"]))
        case "chatCompleted":
            try fields(json, ["type", "server"])
            return .chatCompleted(try number(json["server"]))
        case "answer":
            try fields(json, ["type", "ticket", "result"])
            return .answer(try number(json["ticket"]), try result(json["result"]))
        case let type?:
            try fields(json, ["type"])
            switch type {
            case "dismissed": return .dismissed
            case "signedIn": return .signedIn
            case "back": return .back
            case "retry": return .retry
            case "createTapped": return .createTapped
            case "anotherAccount": return .anotherAccount
            case "sessionEnded": return .sessionEnded
            case "tick": return .tick
            default: throw Unreadable("event", json)
            }
        default: throw Unreadable("event", json)
        }
    }

    // MARK: Writing this port's flow and effects as the vectors do (`flowJson`, `effectJson`)

    private static func json(_ home: Model.Home) -> JSON {
        // The vectors' homes say nothing of an account, and neither does a
        // flow replayed from them.
        precondition(home.account == nil)
        return .object(["waitlist": .bool(home.waitlist), "servers": .array(home.servers.map { .number($0) }),
                        "chat": .bool(home.chat), "chats": .array(home.chats.map { .number($0) })])
    }

    private static func json(_ home: Model.Home?) -> JSON { home.map { json($0) } ?? .null }
    private static func json(_ ticket: Int?) -> JSON { ticket.map { .number($0) } ?? .null }

    private static func json(_ problem: CloudFlowProblem?) -> JSON {
        switch problem {
        case .taken?: "taken"
        case .refused?: "refused"
        case .failed?: "failed"
        case nil: .null
        }
    }

    private static func json(_ form: CloudFlowForm?) -> JSON {
        switch form {
        case .reserve?: "reserve"
        case .create?: "create"
        case nil: .null
        }
    }

    private static func json(_ screen: Model.Screen) -> JSON {
        let form = json(screen.form)
        switch screen {
        case .closed: return .object(["screen": "closed"])
        case .signedOut: return .object(["screen": "signedOut"])
        case .loading(let t): return .object(["screen": "loading", "ticket": .number(t)])
        case .loadFailed: return .object(["screen": "loadFailed"])
        case .list(let h, let r): return .object(["screen": "list", "home": json(h), "reload": json(r)])
        case .naming(let h, let p): return .object(["screen": "naming", "home": json(h), "form": form, "problem": json(p)])
        case .creating(let h, let n, let t):
            return .object(["screen": "creating", "home": json(h), "form": form, "name": .number(n), "ticket": .number(t)])
        case .creatingChat(let h, let t): return .object(["screen": "creatingChat", "home": json(h), "ticket": .number(t)])
        case .chatting(let h, let s): return .object(["screen": "chatting", "home": json(h), "server": .number(s)])
        case .connecting(let h, let s, let t): return .object(["screen": "connecting", "home": json(h), "server": .number(s), "ticket": .number(t)])
        case .entering(let h, let s, let t): return .object(["screen": "entering", "home": json(h), "server": .number(s), "ticket": .number(t)])
        case .keeping(let h, let s, let t): return .object(["screen": "keeping", "home": json(h), "server": .number(s), "ticket": .number(t)])
        case .failed(let h, let s): return .object(["screen": "failed", "home": json(h), "server": .number(s)])
        case .reserved(let h, let s, let a): return .object(["screen": "reserved", "home": json(h), "server": .number(s), "asking": json(a)])
        case .banned(let h, let s): return .object(["screen": "banned", "home": json(h), "server": .number(s)])
        case .entered(let s): return .object(["screen": "entered", "server": .number(s)])
        }
    }

    private static func json(_ flow: Model.Flow) -> JSON {
        .object(["screen": json(flow.screen), "next": .number(flow.next)])
    }

    private static func json(_ effect: Model.Effect) -> JSON {
        switch effect {
        case .load(let t): .object(["type": "load", "ticket": .number(t)])
        case .create(let n, let t): .object(["type": "create", "name": .number(n), "ticket": .number(t)])
        case .createChat(let t): .object(["type": "createChat", "ticket": .number(t)])
        case .ask(let s, let t): .object(["type": "ask", "server": .number(s), "ticket": .number(t)])
        case .enter(let s, let p, let t): .object(["type": "enter", "server": .number(s), "pass": .number(p), "ticket": .number(t)])
        case .keep(let s, let p, let t): .object(["type": "keep", "server": .number(s), "pass": .number(p), "ticket": .number(t)])
        case .open(let s): .object(["type": "open", "server": .number(s)])
        case .signOut: .object(["type": "signOut"])
        case .close: .object(["type": "close"])
        }
    }

    /// What a replay met: every kind the model has must be among it.
    private struct Seen {
        var screens: Set<String> = []
        var events: Set<String> = []
        var results: Set<String> = []
        var effects: Set<String> = []
        var steps = 0
    }

    /// One trace from `Flow.start`: each event given to `step`, its
    /// effects and the flow after it compared with the vector's, whole.
    private func replay(_ steps: [JSON], _ name: String, seen: inout Seen) throws {
        var flow = Model.Flow.start
        for (index, step) in steps.enumerated() {
            try Self.fields(step, ["event", "effects", "flow"])
            let event = try Self.event(step["event"])
            let (next, effects) = Model.step(flow, event)
            func at() -> String { "\(name), step \(index): \(step["event"]!)" }
            guard JSON.array(effects.map { Self.json($0) }) == step["effects"] else {
                return XCTFail("\(at())\n  effects \(effects.map { Self.json($0) })\n  model   \(step["effects"]!)")
            }
            guard Self.json(next) == step["flow"] else {
                return XCTFail("\(at())\n  flow  \(Self.json(next))\n  model \(step["flow"]!)")
            }
            flow = next
            seen.steps += 1
            seen.screens.insert(step["flow"]?["screen"]?["screen"]?.string ?? "")
            seen.events.insert(step["event"]?["type"]?.string ?? "")
            if let result = step["event"]?["result"]?["type"]?.string { seen.results.insert(result) }
            for effect in step["effects"]?.items ?? [] { seen.effects.insert(effect["type"]?.string ?? "") }
        }
    }

    func testEveryTraceOfTheModelReplaysExactly() throws {
        let vectors = try Self.vectors()
        try Self.fields(vectors, ["scenarios", "random"])
        let scenarios = try XCTUnwrap(vectors["scenarios"]?.items)
        let random = try XCTUnwrap(vectors["random"]?.items)
        XCTAssertEqual(scenarios.count, 38)
        XCTAssertEqual(random.count, 200)
        var seen = Seen()
        var names: Set<String> = []
        for scenario in scenarios {
            let name = try XCTUnwrap(scenario["name"]?.string)
            names.insert(name)
            try replay(try XCTUnwrap(scenario["steps"]?.items, name), name, seen: &seen)
        }
        XCTAssertEqual(names.count, 38, "a scenario is named twice")
        for (index, trace) in random.enumerated() {
            let steps = try XCTUnwrap(trace.items, "random \(index)")
            XCTAssertEqual(steps.count, 50, "random \(index)")
            try replay(steps, "random \(index)", seen: &seen)
        }
        XCTAssertGreaterThan(seen.steps, 200 * 50)
        // The model's 16 screens, 14 events, 7 results and 9 effects, all met.
        XCTAssertEqual(seen.screens, ["closed", "signedOut", "loading", "loadFailed", "list", "naming", "creating", "creatingChat", "chatting",
                                      "connecting", "entering", "keeping", "failed", "reserved", "banned", "entered"])
        XCTAssertEqual(seen.events, ["opened", "openedKept", "dismissed", "signedIn", "back", "retry", "serverTapped", "createTapped", "submitted",
                                     "chatCompleted", "anotherAccount", "sessionEnded", "tick", "answer"])
        XCTAssertEqual(seen.results, ["home", "created", "rejected", "admitted", "ready", "failed", "expired"])
        XCTAssertEqual(seen.effects, ["load", "create", "createChat", "ask", "enter", "keep", "open", "signOut", "close"])
    }

    /// The replay can fail: a `step` that differs from the model in one
    /// branch is caught (here, a late answer taken as the awaited one).
    func testAStepThatDiffersIsCaught() throws {
        let stale = Model.Flow(screen: .loading(1), next: 2)
        let (after, effects) = Model.step(stale, .answer(0, .home(Model.Home(waitlist: true, servers: [1]))))
        XCTAssertEqual(after, stale, "a late answer moved the flow")
        XCTAssertEqual(effects, [])
        XCTAssertNotEqual(Self.json(Model.Flow(screen: .list(Model.Home(waitlist: true, servers: [1]), reload: nil), next: 2)), Self.json(stale))
    }
}
