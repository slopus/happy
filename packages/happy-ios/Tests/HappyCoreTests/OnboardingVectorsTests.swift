import HappyCore
import XCTest

final class OnboardingVectorsTests: XCTestCase {
    struct Trace: Decodable {
        let start: Frame
        let scenarios: [String: [Frame]]
    }
    struct Frame: Decodable {
        let event, gate: String?
        let screen: String
        let covered: Bool
        let complete: Int?
    }

    func testSharedTraces() throws {
        let root = (0..<5).reduce(URL(fileURLWithPath: #filePath)) { url, _ in url.deletingLastPathComponent() }
        let data = try Data(contentsOf: root.appendingPathComponent("docs/onboarding-flow/vectors.json"))
        let trace = try JSONDecoder().decode(Trace.self, from: data)
        for (name, frames) in trace.scenarios {
            var flow = OnboardingFlow()
            for frame in [trace.start] + frames {
                let effect = try frame.event.flatMap { flow.step(try event($0)) }
                let label = "\(name) \(frame.event ?? "start")"
                let screen: String = switch flow.screen {
                case .away: "away"
                case .walking: "walking"
                case .finishing(let ticket): "finishing:\(ticket)"
                case .landing(let agent): "landing:\(agent)"
                }
                XCTAssertEqual(screen, frame.screen, label)
                XCTAssertEqual(flow.covered, frame.covered, label)
                XCTAssertEqual(flow.pinned, frame.gate, label)
                XCTAssertEqual(effect?.ticket, frame.complete, label)
            }
        }
    }

    private func event(_ raw: String) throws -> OnboardingFlow.Event {
        let parts = raw.components(separatedBy: ":")
        switch parts[0] {
        case "opened": return .opened(joined: parts.count > 1, profiled: parts.last == "profiled")
        case "shown": return .shown(try XCTUnwrap(.init(rawValue: parts[1])))
        case "leave": return .leave(parts[1])
        case "exit": return .exit
        case "completed": return .completed(try XCTUnwrap(Int(parts[1])), parts.count == 3 ? parts[2] : nil)
        case "landed": return .landed
        case "settled": return .settled
        default: break
        }
        switch raw {
        case "read:chat", "read:started":
            let started = raw == "read:started"
            let json = #"""
            {"gates":[],"finished":true,"person":{"finished":\#(started)},
             "chatFirst":{"version":1,"model":"fable","prompt":"ask"},
             "desktopHandoff":{"state":"\#(started ? "complete" : "none")","required":false}}
            """#
            return .read(try JSONDecoder().decode(Onboarding.self, from: Data(json.utf8)).computerStep())
        case "read:legacy": return .read(try JSONDecoder().decode(Onboarding.self, from: Data("{}".utf8)))
        case "read:empty", "read:finished": return .read(.init(finished: raw == "read:finished"))
        case "read:steps": return .read(.init(finished: false, gates: [.init(id: "profile", kind: .profile), .init(id: "inference", kind: .inference(.init()))]))
        case "read:block": return .read(.init(finished: false, gates: [.init(id: "profile", requirement: .required, kind: .profile)]))
        default: throw NSError(domain: raw, code: 1)
        }
    }
}
