import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// Gen UI forms (the cluster's FORMS.md): the compiled goldens' fields
/// read as the compiler resolved them, the client's checks, the answer as
/// the server takes it, the call's form state, and the one submission.
final class GenUIFormTests: XCTestCase {
    private func example(_ name: String) throws -> GenUIRenderDocument {
        let url = try XCTUnwrap(Bundle.module.url(forResource: "\(name).render", withExtension: "json", subdirectory: "Fixtures/GenUI"), name)
        return try XCTUnwrap(GenUIRenderDocument.parse(Data(contentsOf: url)), name)
    }

    private func input(_ json: String) throws -> GenUIInput {
        try XCTUnwrap(GenUIInput(JSONValue.decode(Data(json.utf8))))
    }

    func testTheMixedFormsFieldsReadAsCompiled() throws {
        let document = try example("18-form")
        XCTAssertTrue(document.isForm)
        let inputs = document.inputs
        XCTAssertEqual(inputs.map(\.key), ["select", "textfield", "textfield-2", "select-2", "textfield-3", "toggle"])
        XCTAssertEqual(inputs.map(\.input.name), ["city", "start", "people", "food", "notes", "plus_one"])
        let city = inputs[0].input
        XCTAssertEqual(city.kind, .select)
        XCTAssertEqual(city.layout, .list)
        XCTAssertEqual(city.other, GenUIInput.Other(label: "Other", placeholder: "Somewhere else"))
        XCTAssertEqual(city.options.map(\.icon), ["map-pin", "map-pin"])
        XCTAssertEqual(city.initial, .select(selected: ["lisbon"], other: nil))
        XCTAssertEqual(inputs[1].input.kind, .date)
        XCTAssertTrue(inputs[1].input.required)
        let people = inputs[2].input
        XCTAssertEqual(people.initial, .text("12"))
        XCTAssertEqual(people.min, 2)
        XCTAssertEqual(people.max, 40)
        let food = inputs[3].input
        XCTAssertEqual(food.layout, .chips)
        XCTAssertTrue(food.multiple)
        XCTAssertEqual(food.max, 2)
        XCTAssertEqual(inputs[4].input.maxLength, 2000)
        XCTAssertEqual(inputs[4].input.help, "Only the organisers see this.")
        XCTAssertEqual(inputs[5].input.initial, .toggle(false))
        XCTAssertEqual(inputs[5].input.description, "We book a double room.")
        guard case .button(let decline)? = node("button-2", in: document)?.kind else { return XCTFail("no decline") }
        XCTAssertEqual(decline.action, .submit(values: ["declined": .bool(true)]))
    }

    func testAPickSubmitsOnlyASingleChoiceWithNothingToType() throws {
        let pick = try XCTUnwrap(example("19-form-pick").inputs.first?.input)
        XCTAssertEqual(pick.layout, .cards)
        XCTAssertTrue(pick.submitOnPick)
        XCTAssertTrue(pick.options.allSatisfy { $0.image != nil })
        XCTAssertFalse(try input(#"{"name":"a","kind":"select","label":"A","multiple":true,"submitOnPick":true,"options":[{"value":"x","label":"X"}]}"#).submitOnPick)
        XCTAssertFalse(try input(#"{"name":"a","kind":"select","label":"A","other":{"label":"Other"},"submitOnPick":true,"options":[{"value":"x","label":"X"}]}"#).submitOnPick)
    }

    func testTheApprovalsChipSubmitsInItsGroup() throws {
        let document = try example("20-form-approve")
        XCTAssertEqual(document.inputs.map(\.input.name), ["note"])
        guard case .button(let credit)? = node("choices.0", in: document)?.kind else { return XCTFail("no chip") }
        XCTAssertEqual(credit.action, .submit(values: ["decision": .string("credit")]))
        XCTAssertEqual(credit.group, "choices")
        // Nowhere but a tool call's form does a submit run.
        let host = GenUIHost(server: .cluster, origin: true, secretActions: true, plugins: true)
        XCTAssertFalse(host.enables(credit.action))
        XCTAssertFalse(GenUIMessage.enables(credit.action))
    }

    func testAFieldThisClientCantAnswerIsDropped() throws {
        XCTAssertNil(GenUIInput(try JSONValue.decode(Data(#"{"name":"a","kind":"slider","label":"A"}"#.utf8))))
        XCTAssertNil(GenUIInput(try JSONValue.decode(Data(#"{"name":"A b","kind":"text","label":"A"}"#.utf8))))
        XCTAssertNil(GenUIInput(try JSONValue.decode(Data(#"{"name":"a","kind":"select","label":"A","options":[]}"#.utf8))))
        // A dropdown picks one.
        XCTAssertEqual(try input(#"{"name":"a","kind":"select","label":"A","multiple":true,"layout":"dropdown","options":[{"value":"x","label":"X"}]}"#).layout, .list)
    }

    func testAnOptionsPictureMustBeTheCallsOwn() throws {
        let json = try JSONValue.decode(Data(contentsOf: try XCTUnwrap(Bundle.module.url(forResource: "19-form-pick.render", withExtension: "json", subdirectory: "Fixtures/GenUI"))))
        XCTAssertNil(GenUIMessage.document(json).root, "assets/ pictures aren't a call's media")
        var moved = json
        if case .object(var root) = moved, case .object(var elements)? = root["elements"], case .object(var select)? = elements["select"],
           case .object(var props)? = select["props"], case .array(let options)? = props["options"] {
            props["options"] = .array(options.enumerated().map { index, option in
                guard case .object(var object) = option, case .object(var image)? = object["image"] else { return option }
                image["file"] = .string("media/\(index)")
                object["image"] = .object(image)
                return .object(object)
            })
            select["props"] = .object(props)
            elements["select"] = .object(select)
            root["elements"] = .object(elements)
            moved = .object(root)
        }
        let pictures = Set((0..<4).map { "media/\($0)" })
        XCTAssertNotNil(GenUIMessage.document(moved, pictures: pictures).root)
    }

    func testTheClientChecksEveryField() throws {
        let date = try input(#"{"name":"d","kind":"date","label":"D","required":true}"#)
        XCTAssertEqual(GenUIFormCheck.issue(date, .text("")), .required)
        XCTAssertEqual(GenUIFormCheck.issue(date, .text("2027-02-30")), .date)
        XCTAssertNil(GenUIFormCheck.issue(date, .text("2027-03-02")))
        let number = try input(#"{"name":"n","kind":"number","label":"N","required":false,"min":2,"max":40}"#)
        XCTAssertNil(GenUIFormCheck.issue(number, .text("")))
        XCTAssertEqual(GenUIFormCheck.issue(number, .text("1e3")), .number)
        XCTAssertEqual(GenUIFormCheck.issue(number, .text("1")), .tooSmall(2))
        XCTAssertEqual(GenUIFormCheck.issue(number, .text("41")), .tooLarge(40))
        XCTAssertNil(GenUIFormCheck.issue(number, .text("12.5")))
        XCTAssertEqual(GenUIFormCheck.issue(number, .text("-0.5")), .tooSmall(2))
        let email = try input(#"{"name":"e","kind":"email","label":"E","required":false,"maxLength":20000}"#)
        XCTAssertEqual(GenUIFormCheck.issue(email, .text("ada")), .email)
        XCTAssertNil(GenUIFormCheck.issue(email, .text("ada@example.com")))
        let url = try input(#"{"name":"u","kind":"url","label":"U","required":false,"maxLength":20000}"#)
        XCTAssertEqual(GenUIFormCheck.issue(url, .text("example.com")), .url)
        XCTAssertNil(GenUIFormCheck.issue(url, .text("https://example.com/a")))
        let text = try input(#"{"name":"t","kind":"text","label":"T","required":false,"minLength":3,"maxLength":5}"#)
        XCTAssertEqual(GenUIFormCheck.issue(text, .text("ab")), .tooShort(3))
        XCTAssertEqual(GenUIFormCheck.issue(text, .text("abcdef")), .tooLong(5))
        let agree = try input(#"{"name":"agree","kind":"toggle","label":"I agree","required":true,"default":false}"#)
        XCTAssertEqual(GenUIFormCheck.issue(agree, .toggle(false)), .mustAccept)
        XCTAssertNil(GenUIFormCheck.issue(agree, .toggle(true)))
        let food = try input(#"{"name":"f","kind":"select","label":"F","required":false,"multiple":true,"layout":"chips","min":1,"max":2,"other":{"label":"Other"},"options":[{"value":"a","label":"A"},{"value":"b","label":"B"},{"value":"c","label":"C"}]}"#)
        XCTAssertEqual(GenUIFormCheck.issue(food, .select(selected: [], other: nil)), .required)
        XCTAssertEqual(GenUIFormCheck.issue(food, .select(selected: ["a", "b"], other: "x")), .tooMany(2))
        XCTAssertEqual(GenUIFormCheck.issue(food, .select(selected: ["a"], other: " ")), .otherEmpty)
        XCTAssertNil(GenUIFormCheck.issue(food, .select(selected: ["a"], other: "x")))
    }

    func testEveryInputIsSentAsTheServerTakesIt() throws {
        let document = try example("18-form")
        let values = Dictionary(uniqueKeysWithValues: document.inputs.map { ($0.input.name, $0.input.initial.json(for: $0.input)) })
        XCTAssertEqual(values, [
            "city": .object(["selected": .array([.string("lisbon")]), "other": .null]),
            "start": .null,
            "people": .string("12"),
            "food": .object(["selected": .array([]), "other": .null]),
            "notes": .null,
            "plus_one": .bool(false),
        ])
        let city = document.inputs[0].input
        XCTAssertEqual(GenUIFormValue.select(selected: [], other: "Porto").json(for: city), .object(["selected": .array([]), "other": .string("Porto")]))
        // A submitted answer reads back as it was sent.
        XCTAssertEqual(GenUIFormValue(.object(["selected": .array([]), "other": .string("Porto")]), for: city), .select(selected: [], other: "Porto"))
        XCTAssertEqual(GenUIFormValue(.null, for: document.inputs[1].input), .text(""))
        XCTAssertNil(GenUIFormValue(.string("yes"), for: document.inputs[5].input))
    }

    func testTheCallCarriesItsFormBesideItsCard() throws {
        let json = #"""
        {"type":"tool_call","id":"t1","name":"gen_ui","status":"completed",
         "presentation":{"type":"gen_ui","document":{"genuiRender":1,"fallback":"x","root":"r","elements":{}}},
         "form":{"mode":"wait","state":"submitted","expiresAt":null,
                 "submission":{"element":"button","values":{"city":{"selected":["kyoto"],"other":null}},"userId":"u1","at":1797000000000}}}
        """#
        let block = try JSONDecoder().decode(AgentWire.Block.self, from: Data(json.utf8))
        guard case .toolCall(_, _, _, let presentation?, _, _, _, _) = block else { return XCTFail("no call") }
        let form = try XCTUnwrap(presentation.form)
        XCTAssertEqual(form.mode, .wait)
        XCTAssertEqual(form.state, .submitted)
        XCTAssertEqual(form.submission?.element, "button")
        XCTAssertEqual(form.submission?.userId, "u1")
        // A stored copy keeps it.
        let again = try JSONDecoder().decode(AgentWire.Block.self, from: JSONEncoder().encode(block))
        XCTAssertEqual(again, block)
        // A state this client doesn't know is never open.
        let unknown = try JSONDecoder().decode(GenUIFormState.self, from: Data(#"{"mode":"later","state":"paused"}"#.utf8))
        XCTAssertEqual(unknown, GenUIFormState(mode: .background, state: .cancelled))
    }

    func testAnOpenFormReadLateNeverUndoesAnAnswer() {
        let open = GenUIFormState(mode: .wait, state: .open)
        let sent = GenUIFormState(mode: .wait, state: .submitted, submission: .init(element: "button", values: [:], at: 2))
        XCTAssertEqual(GenUIFormState.latest(sent, open), sent)
        XCTAssertEqual(GenUIFormState.latest(open, sent), sent)
        XCTAssertEqual(GenUIFormState.latest(nil, open), open)
    }

    func testTheAnswerMessageNamesItsCall() throws {
        let json = #"""
        {"senderAgentId":null,"userId":"u1","genUiForm":{"toolCall":{"agentId":"a1","callId":"t1"},"status":"submitted","element":"button",
         "values":{"plus_one":true},"submittedBy":"u1","at":1797000000000}}
        """#
        let metadata = try JSONDecoder().decode(AgentWire.MessageMetadata.self, from: Data(json.utf8))
        let answer = try XCTUnwrap(metadata.genUiForm)
        XCTAssertEqual(answer.agentId, "a1")
        XCTAssertEqual(answer.callId, "t1")
        XCTAssertEqual(answer.element, "button")
        XCTAssertEqual(answer.values, ["plus_one": .bool(true)])
    }

    func testTheServersAnswersAreRead() {
        let form = #"{"form":{"mode":"background","state":"submitted","expiresAt":null,"submission":{"element":"b","values":{},"userId":"u","at":5}}}"#
        guard case .taken(let taken) = GenUIFormReply.of(status: 200, body: Data(form.utf8)) else { return XCTFail("taken") }
        XCTAssertEqual(taken.state, .submitted)
        guard case .closed(let closed) = GenUIFormReply.of(status: 409, body: Data(form.utf8)) else { return XCTFail("closed") }
        XCTAssertEqual(closed.submission?.element, "b")
        let invalid = #"{"error":"Check the fields","fields":[{"name":"start","message":"Pick a date in 2027"}]}"#
        XCTAssertEqual(GenUIFormReply.of(status: 422, body: Data(invalid.utf8)), .invalid(["start": "Pick a date in 2027"]))
        XCTAssertEqual(GenUIFormReply.of(status: 404, body: Data(#"{"error":"No form","code":"not_found"}"#.utf8)), .refused(code: "not_found", message: "No form"))
        XCTAssertEqual(GenUIFormReply.of(status: 503, body: Data()), .failed)
    }

    func testOneAnswerGoesUnderOneIDAcrossRetries() async throws {
        let server = FormServer(failures: 2)
        let client = AgentClient(transport: server, token: "t")
        let submissions = GenUIFormSubmissions(delays: [.zero, .zero, .zero])
        let reply = await submissions.submit(agentId: "a1", callId: "t1", element: "button", values: ["plus_one": .bool(true)], via: client)
        guard case .taken(let form) = reply else { return XCTFail("\(reply)") }
        XCTAssertEqual(form.state, .submitted)
        let bodies = await server.bodies
        XCTAssertEqual(bodies.count, 3)
        XCTAssertEqual(Set(bodies.compactMap { $0["id"]?.stringValue }).count, 1, "the same ID on every try")
        XCTAssertEqual(bodies.first?["element"], .string("button"))
        XCTAssertEqual(bodies.first?["values"], .object(["plus_one": .bool(true)]))
        let path = await server.paths.first
        XCTAssertEqual(path, "/v0/agents/a1/tool-calls/t1/form")
        // Asked again, the same ID: a retry of the same answer.
        _ = await submissions.submit(agentId: "a1", callId: "t1", element: "button", values: ["plus_one": .bool(true)], via: client)
        let ids = await server.bodies.compactMap { $0["id"]?.stringValue }
        XCTAssertEqual(Set(ids).count, 1)
    }

    func testARefusedAnswerLetsTheNextTakeANewID() async throws {
        let server = FormServer(failures: 0, invalid: true)
        let client = AgentClient(transport: server, token: "t")
        let submissions = GenUIFormSubmissions(delays: [])
        let first = await submissions.submit(agentId: "a1", callId: "t1", element: "button", values: [:], via: client)
        XCTAssertEqual(first, .invalid(["start": "Required"]))
        _ = await submissions.submit(agentId: "a1", callId: "t1", element: "button", values: [:], via: client)
        let ids = await server.bodies.compactMap { $0["id"]?.stringValue }
        XCTAssertEqual(Set(ids).count, 2)
    }

    private func node(_ key: String, in document: GenUIRenderDocument) -> GenUINode? {
        func find(_ node: GenUINode) -> GenUINode? {
            if node.key == key { return node }
            switch node.kind {
            case .box(_, let children), .grid(_, let children), .scroll(_, _, let children), .press(_, let children): return children.lazy.compactMap(find).first
            case .switcher(let compact, let regular): return (compact.flatMap(find)) ?? (regular.flatMap(find))
            default: return nil
            }
        }
        return document.tree().flatMap(find)
    }
}

/// The form route: fails `failures` times (5xx), then takes the answer,
/// or refuses it (`422`).
private actor FormServer: AgentTransport {
    var failures: Int
    let invalid: Bool
    var bodies: [JSONValue] = []
    var paths: [String] = []

    init(failures: Int, invalid: Bool = false) {
        self.failures = failures
        self.invalid = invalid
    }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        paths.append(path)
        if let body { bodies.append(try JSONValue.decode(body)) }
        if failures > 0 {
            failures -= 1
            return HTTP1Response(status: 503, body: Data())
        }
        if invalid { return HTTP1Response(status: 422, body: Data(#"{"error":"Invalid","fields":[{"name":"start","message":"Required"}]}"#.utf8)) }
        return HTTP1Response(status: 200, body: Data(#"{"form":{"mode":"wait","state":"submitted","expiresAt":null,"submission":{"element":"button","values":{"plus_one":true},"userId":"u","at":1}}}"#.utf8))
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        throw URLError(.cannotConnectToHost)
    }

    func reset() async {}
    func close() async {}
}
