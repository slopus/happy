#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire
import UIKit

private struct GenUIChatHTTP: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct GenUIChatSockets: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// The secrets the harness's computer keeps: names and versions, never
/// values, which it drops as it reads them.
private final class GenUIChatSecrets: @unchecked Sendable {
    private let lock = NSLock()
    private var secrets: [String: JSONValue] = [:]

    func secret(_ id: String) -> JSONValue? { lock.withLock { secrets[id] } }

    /// The actions route: a whole bundle makes the secret, a patch with the
    /// stored version changes it.
    func save(_ body: JSONValue) -> (status: Int, answer: JSONValue) {
        lock.withLock {
            guard let form = body["secret"], let id = form["id"]?.stringValue, let environment = form["environment"]?.objectValue else {
                return (400, .object(["error": .string("Bad form"), "code": .string("invalid_request")]))
            }
            let stored = secrets[id]
            if let stored, stored["version"] != body["ifMatch"] { return (409, .object(["error": .string("Changed"), "code": .string("conflict")])) }
            var names = Set(stored?["environmentVariables"]?.arrayValue?.compactMap(\.stringValue) ?? [])
            for (name, value) in environment { if value == .null { names.remove(name) } else { names.insert(name) } }
            let number = Int(stored?["version"]?.stringValue?.dropFirst() ?? "0") ?? 0
            let secret: JSONValue = .object([
                "id": .string(id), "description": form["description"] ?? .string(""), "environmentVariables": .array(names.sorted().map(JSONValue.string)),
                "managed": .bool(false), "availableToAgents": .bool(true), "version": .string("v\(number + 1)"),
            ])
            secrets[id] = secret
            return (200, .object(["secret": secret, "outcome": .string(stored == nil ? "created" : "updated")]))
        }
    }
}

/// The secrets the harness's Happy Cloud keeps (API.md, "Gen UI actions"):
/// their public metadata, never values, which it drops as it reads them.
/// `stripesecret000000000001` is stored from the start, for an action that changes it.
private final class GenUIChatClusterSecrets: @unchecked Sendable {
    private let lock = NSLock()
    private var secrets: [String: JSONValue] = ["stripesecret000000000001": .object([
        "id": .string("stripesecret000000000001"), "type": .string("endpoint"), "name": .string("Stripe API"), "description": .string("Stripe live key"),
        "owner": .string("team"), "uses": .array([.string("egress")]), "version": .string("1"),
        "public": .object([
            "targets": .array([.object(["host": .string("api.stripe.com"), "pathPrefixes": .array([.string("/v1/")])])]),
            "algorithm": .object(["kind": .string("headers"), "headers": .array([.object(["name": .string("Authorization"), "prefix": .string("Bearer ")])])]),
        ]),
    ])]
    /// The secret each element's form made, and the answer to each submission.
    private var made: [String: String] = [:]
    private var answers: [String: JSONValue] = [:]
    /// The stored secret an element's action names (`secret.id`).
    static let names = ["cluster-change": "stripesecret000000000001"]

    func secret(_ id: String) -> JSONValue? { lock.withLock { secrets[id] } }

    func save(_ body: JSONValue) -> (status: Int, answer: JSONValue) {
        lock.withLock {
            guard let submission = body["id"]?.stringValue, let element = body["element"]?.stringValue, let form = body["secret"]?.objectValue,
                  form["material"]?.objectValue != nil, let name = form["name"]?.stringValue else {
                return (400, .object(["error": .string("secret: a form needs a name and material."), "code": .string("invalid_request")]))
            }
            if let answer = answers[submission] { return (200, answer) }
            let id: String
            if let named = Self.names[element] {
                guard let stored = secrets[named], form["version"] == stored["version"] else {
                    return (409, .object(["error": .string("The secret changed since it was read."), "code": .string("stale")]))
                }
                id = named
            } else {
                id = made[element] ?? "csec_\(secrets.count + 1)"
            }
            let stored = secrets[id]
            var secret = stored?.objectValue ?? ["id": .string(id), "type": form["type"] ?? .null, "owner": form["owner"] ?? .string("me")]
            secret["name"] = .string(name)
            secret["description"] = form["description"] ?? .string("")
            secret["uses"] = form["uses"] ?? .array([])
            if let metadata = form["public"] { secret["public"] = metadata }
            secret["version"] = .string(String((Int(stored?["version"]?.stringValue ?? "0") ?? 0) + 1))
            secrets[id] = .object(secret)
            if Self.names[element] == nil { made[element] = id }
            let answer: JSONValue = .object(["secret": .object(secret), "secretId": .string(id), "granted": .bool(true), "messageId": .string("m-\(submission)")])
            answers[submission] = answer
            return (stored == nil ? 201 : 200, answer)
        }
    }
}

/// The forms the harness's computer keeps with their calls (FORMS.md): each
/// call's state, and the first answer to each.
private final class GenUIChatForms: @unchecked Sendable {
    private let lock = NSLock()
    private var states: [String: JSONValue] = [:]
    private var answered: [String: JSONValue] = [:]

    func state(_ callId: String) -> JSONValue? { lock.withLock { states[callId] } }

    func start(_ callId: String, _ state: JSONValue) {
        lock.withLock { if states[callId] == nil { states[callId] = state } }
    }

    /// `POST .../tool-calls/:call/form`: a `422` when the notes say "422"
    /// (to see the server's words under a field), the call's state when it
    /// isn't open (`409`), else the first answer, fixed values merged in.
    func submit(_ callId: String, _ body: JSONValue, document: JSONValue?) -> (Int, JSONValue) {
        lock.withLock {
            guard let id = body["id"]?.stringValue, let element = body["element"]?.stringValue, var values = body["values"]?.objectValue,
                  let state = states[callId] else { return (404, .object(["error": .string("No form"), "code": .string("not_found")])) }
            if let earlier = answered[id] { return (200, earlier) }
            guard state["state"]?.stringValue == "open" else { return (409, .object(["form": state])) }
            if values["notes"]?.stringValue == "422" {
                return (422, .object(["error": .string("Invalid"), "fields": .array([.object(["name": .string("notes"), "message": .string("The organisers can’t read “422”.")])])]))
            }
            for (name, value) in document?["elements"]?[element]?["props"]?["action"]?["values"]?.objectValue ?? [:] { values[name] = value }
            var next = state.objectValue ?? [:]
            next["state"] = .string("submitted")
            next["submission"] = .object(["element": .string(element), "values": .object(values), "userId": .string("steve"),
                                          "at": .number(Date().timeIntervalSince1970 * 1000)])
            states[callId] = .object(next)
            let answer: JSONValue = .object(["form": .object(next)])
            answered[id] = answer
            return (200, answer)
        }
    }
}

/// One agent, `harness`, whose every turn shows a `gen_ui` artifact: the
/// compiled examples in turn, each its own artifact, served with their
/// pictures as a daemon serves a version's files.
private struct GenUIChatComputer: AgentTransport {
    let count: Int
    let folder: URL
    let examples: [String]
    /// Happy Cloud's manifest: each artifact at its second version, whose
    /// files leave out the render document it serves all the same.
    let unlisted: Bool
    /// Each turn's call shows its document directly (`gen_ui`), not an artifact.
    var direct = false
    /// Each is a finished activity's card: a `python` call's, shown directly.
    var activity = false
    let secrets = GenUIChatSecrets()
    let clusterSecrets = GenUIChatClusterSecrets()
    let forms = GenUIChatForms()
    /// Health says `forms`; `-genuiNoForms` is a server from before them.
    var servesForms = true

    static let examples = [
        "01-stats", "02-chart-line", "03-chart-bar", "04-chart-donut", "05-gallery-grid", "06-gallery-carousel",
        "07-list", "08-table", "09-steps", "10-choices", "11-release", "12-labels", "gen-7-02", "gen-7-05", "icons-and-colours",
    ]

    private static func message(_ id: String, role: String, _ content: [JSONValue]) -> JSONValue {
        MessageSchema.withUserFields(.object(["id": .string(id), "role": .string(role), "createdAt": .number(1), "metadata": .object([:]), "content": .array(content)]))
    }

    /// An artifact the harness serves: `genui-<n>`, the `n`th example, or
    /// `genui-<fixture>`, that compiled example by name (what a Happy link opens).
    private func example(_ id: String) -> String? {
        guard id.hasPrefix("genui-") else { return nil }
        guard let index = Int(id.dropFirst(6)) else {
            let name = String(id.dropFirst(6))
            return FileManager.default.fileExists(atPath: folder.appendingPathComponent("\(name).render.json").path) ? name : nil
        }
        return examples[index % examples.count]
    }

    /// The inline cards (`inline-secret`, `inline-picture`, `inline-gallery`, `inline-links`)
    /// are always a call's own `gen_ui`; `inline-secret` is `request_secret`'s,
    /// which the server records, and `inline-picture` shows its call's media 0.
    private static func tool(_ name: String, direct: Bool) -> String {
        if name == "inline-secret" { return GenUIMessage.requestSecret }
        return direct || name.hasPrefix("inline-") || name.hasPrefix("form-") ? "gen_ui" : "create_artifact"
    }

    /// The forms (`form-*`), each a call's own card, and the state its call
    /// starts in: `form-mixed` (18-form, waiting, closing in an hour),
    /// `form-pick` (19-form-pick, its pictures the call's media, not
    /// waiting), `form-approve` (20-form-approve, waiting), `form-sent`
    /// (18-form answered), `form-expired`, `form-cancelled` (20-form-approve),
    /// `form-answered` (18-form answered in the background, with the answer's message).
    static func form(_ name: String) -> (file: String, state: JSONValue)? {
        let soon = JSONValue.number((Date().timeIntervalSince1970 + 3600).rounded() * 1000)
        func state(_ mode: String, _ state: String, expires: JSONValue = .null, submission: JSONValue = .null) -> JSONValue {
            .object(["mode": .string(mode), "state": .string(state), "expiresAt": expires, "submission": submission])
        }
        let sent: JSONValue = .object(["element": .string("button"), "userId": .string("steve"), "at": .number(1_797_000_000_000), "values": .object([
            "city": .object(["selected": .array([]), "other": .string("Porto")]), "start": .string("2027-03-02"), "people": .string("14"),
            "food": .object(["selected": .array([.string("veg"), .string("gf")]), "other": .null]),
            "notes": .string("One of us uses a wheelchair; step-free rooms, please."), "plus_one": .bool(true),
        ])])
        switch name {
        case "form-mixed": return ("18-form", state("wait", "open", expires: soon))
        case "form-pick": return ("19-form-pick", state("background", "open"))
        case "form-approve": return ("20-form-approve", state("wait", "open"))
        case "form-sent": return ("18-form", state("wait", "submitted", submission: sent))
        case "form-answered": return ("18-form", state("background", "submitted", submission: sent))
        case "form-expired": return ("20-form-approve", state("wait", "expired"))
        case "form-cancelled": return ("20-form-approve", state("wait", "cancelled"))
        default: return nil
        }
    }

    /// The inline gallery and 19-form-pick use the same pair of pictures.
    private static let pickAssets = ["coast.jpg", "forest.jpg"]

    private static let pickPictures: JSONValue = .array(pickAssets.enumerated().map { index, file in .object([
        "file": .string("media/\(index)"), "digest": .string("d\(index)"), "mimeType": .string("image/jpeg"),
        "width": .number(1600), "height": .number(1067), "thumbhash": .string("1QcSHQRnh493V4dIh4eXh1h4kJUI"),
    ]) })

    private static let picture: JSONValue = .array([.object([
        "file": .string("media/0"), "digest": .string("d"), "mimeType": .string("image/jpeg"), "size": .number(17_925),
        "width": .number(1200), "height": .number(900), "thumbhash": .string("1QcSHQRnh493V4dIh4eXh1h4kJUI"),
    ])])

    private var runs: [JSONValue] {
        (0..<count).map { index in
            let name = examples[index % examples.count]
            let shown = direct || name.hasPrefix("inline-") || name.hasPrefix("form-") ? document(name).flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) } : nil
            var presentation: [String: JSONValue] = ["type": .string("gen_ui")]
            presentation["document"] = shown
            if name == "inline-picture" { presentation["images"] = Self.picture }
            if name == "form-pick" || name == "inline-gallery" { presentation["images"] = Self.pickPictures }
            if let form = Self.form(name) { forms.start("t\(index)", form.state) }
            var call: JSONValue = .object([
                "type": .string("tool_call"), "id": .string("t\(index)"), "name": .string(activity ? "python" : Self.tool(name, direct: direct)), "status": .string("completed"),
                "presentation": shown.map { _ in .object(presentation) } ?? .object([
                    "type": .string("artifact"), "artifactId": .string("genui-\(index)"), "artifactType": .string("gen_ui"),
                    "title": .string(name), "version": .number(1), "shows": .string("latest"),
                ]),
            ])
            if case .object(var fields) = call, let form = forms.state("t\(index)") {
                fields["form"] = form
                call = .object(fields)
            }
            var messages = [
                Self.message("u\(index)", role: "user", [.object(["type": .string("text"), "text": .string("Show me \(name).")])]),
                Self.message("m\(index)", role: "agent", [.object(["type": .string("text"), "text": .string("Here it is.")]), call]),
            ]
            if name == "form-answered", case .object(var answer) = Self.message("a\(index)", role: "user", [.object(["type": .string("text"), "text": .string(
                "Where?: Other: Porto\nStart date: 2027-03-02\nHow many people: 14\nDietary needs: Vegetarian (veg), Gluten-free (gf)\nBringing a guest: yes"
            )])]) {
                answer["metadata"] = .object(["userId": .string("steve"), "genUiForm": .object([
                    "toolCall": .object(["agentId": .string("harness"), "callId": .string("t\(index)")]), "status": .string("submitted"),
                    "element": .string("button"), "values": .object([:]), "submittedBy": .string("steve"), "at": .number(1_797_000_000_000),
                ])])
                messages.append(.object(answer))
            }
            return .object([
                "id": .string("r\(index)"), "status": .string("completed"), "startedAt": .number(1_000), "endedAt": .number(2_000), "reason": .string("completed"),
                "messages": .array(messages),
            ])
        }
    }

    private func file(_ path: String, _ mimeType: String, size known: Int? = nil) -> JSONValue {
        let size = known ?? (try? FileManager.default.attributesOfItem(atPath: folder.appendingPathComponent(path).path)[.size] as? Int) ?? 0
        return .object(["path": .string(path), "mimeType": .string(mimeType), "size": .number(Double(size)), "sha256": .string("0")])
    }

    /// A compiled example, `actions`, the action conformance document, or
    /// `cluster-secrets`, a Happy Cloud form of every type and one changing
    /// a stored secret.
    private func document(_ name: String) -> Data? {
        if name == "cluster-secrets" { return Data(Self.clusterSecrets.utf8) }
        if name == "inline-secret" { return try? Data(contentsOf: folder.appendingPathComponent("14-cluster-secret.render.json")) }
        if name == "inline-picture" { return Data(Self.inlinePicture.utf8) }
        if name == "inline-gallery" { return Data(Self.inlineGallery.utf8) }
        if name == "inline-links" { return Data(Self.inlineLinks.utf8) }
        if let form = Self.form(name) {
            guard var text = (try? Data(contentsOf: folder.appendingPathComponent("\(form.file).render.json"))).flatMap({ String(data: $0, encoding: .utf8) }) else { return nil }
            for (index, file) in Self.pickAssets.enumerated() { text = text.replacingOccurrences(of: "assets/\(file)", with: "media/\(index)") }
            return Data(text.utf8)
        }
        guard name == "actions" else { return try? Data(contentsOf: folder.appendingPathComponent("\(name).render.json")) }
        let file = (try? Data(contentsOf: folder.appendingPathComponent("conformance/actions.json"))).flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) }
        return file?["document"].flatMap { try? JSONEncoder().encode($0) }
    }

    private static let clusterSecrets = #"""
    {"genuiRender":1,"compiler":"harness","fallback":"Secrets to add.","root":"secrets","elements":{
     "secrets":{"type":"box","props":{"role":"plain","direction":"column","gap":"items"},
      "children":["cluster-endpoint","cluster-ssh","cluster-git","cluster-environment","cluster-change"]},
     "cluster-endpoint":{"type":"button","props":{"label":"Add Stripe key","variant":"secondary","action":{"type":"cluster_secret","secret":{
      "type":"endpoint","name":"Stripe API","description":"Stripe test-mode key","uses":["egress"],"owner":"team",
      "public":{"targets":[{"host":"api.stripe.com","pathPrefixes":["/v1/"]}],"algorithm":{"kind":"headers","headers":[{"name":"Authorization","prefix":"Bearer "}]}}}}}},
     "cluster-ssh":{"type":"button","props":{"label":"Add deploy key","variant":"secondary","action":{"type":"cluster_secret","secret":{
      "type":"ssh_key","name":"Deploy key","uses":["ssh"],"public":{"hosts":["deploy.example.com"],"ports":[22]}}}}},
     "cluster-git":{"type":"button","props":{"label":"Add GitHub token","variant":"secondary","action":{"type":"cluster_secret","secret":{
      "type":"git_credential","name":"GitHub","description":"Pushes to slopus/happy","uses":["git"],
      "public":{"server":"github.com","method":{"kind":"token"},"repos":["slopus/happy"],"operations":["read","write"]}}}}},
     "cluster-environment":{"type":"button","props":{"label":"Add OpenAI keys","variant":"secondary","action":{"type":"cluster_secret","secret":{
      "type":"environment","name":"OpenAI","uses":["environment"],"public":{"variables":["OPENAI_API_KEY","OPENAI_ORG"]}}}}},
     "cluster-change":{"type":"button","props":{"label":"Rotate Stripe key","variant":"secondary","action":{"type":"cluster_secret","secret":{
      "type":"endpoint","id":"stripesecret000000000001","name":"Stripe API"}}}}
    }}
    """#

    private static let inlinePicture = #"""
    {"genuiRender":1,"compiler":"harness","fallback":"Site mock-up.","root":"card","elements":{
     "card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["title","pic","note"]},
     "title":{"type":"text","props":{"role":"title","spans":[{"text":"Site mock-up"}]}},
     "pic":{"type":"image","props":{"file":"media/0","width":1200,"height":900,"thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI","alt":"A meadow under a morning sky"}},
     "note":{"type":"text","props":{"spans":[{"text":"The hero picture the agent made, served from the tool call."}]}}
    }}
    """#

    private static let inlineGallery = #"""
    {"genuiRender":1,"compiler":"harness","fallback":"Trip photos","root":"card",
     "viewers":{"trip":[{"file":"media/0","alt":"Rocky coast"},{"file":"media/1","alt":"Pine forest"}]},
     "elements":{
      "card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["title","gallery"]},
      "title":{"type":"text","props":{"role":"title","spans":[{"text":"Trip photos"}]}},
      "gallery":{"type":"box","props":{"role":"mosaic"},"children":["coast","forest"]},
      "coast":{"type":"image","props":{"file":"media/0","width":1600,"height":1067,"thumbhash":"","alt":"Rocky coast","role":"tile","viewer":{"group":"trip","index":0}}},
      "forest":{"type":"image","props":{"file":"media/1","width":1600,"height":1067,"thumbhash":"","alt":"Pine forest","role":"tile","viewer":{"group":"trip","index":1}}}
    }}
    """#

    private static let inlineLinks = #"""
    {"genuiRender":1,"compiler":"harness","fallback":"Release notes are ready.","root":"card","elements":{
     "card":{"type":"box","props":{"role":"card","gap":"blocks"},"children":["title","words","open","file"]},
     "title":{"type":"text","props":{"role":"title","spans":[{"text":"Release notes are ready"}]}},
     "words":{"type":"text","props":{"spans":[{"text":"See "},{"text":"the report","link":"happy://artifacts/genui-01-stats?version=1"},{"text":" or the change in main.rs."}]}},
     "open":{"type":"button","props":{"label":"Open report","variant":"primary","action":{"type":"open","url":"happy://artifacts/genui-01-stats?version=1"}}},
     "file":{"type":"button","props":{"label":"Open main.rs, lines 4–9","action":{"type":"open","url":"happy://agents/harness/files/src/main.rs#L4-L9"}}}
    }}
    """#

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        if method == "POST", path.hasPrefix("/v0/agents/harness/tool-calls/"), path.hasSuffix("/form"), let body {
            let callId = String(path.dropFirst("/v0/agents/harness/tool-calls/".count).dropLast("/form".count))
            let index = Int(callId.dropFirst()) ?? 0
            let shown = document(examples[index % examples.count]).flatMap { try? JSONDecoder().decode(JSONValue.self, from: $0) }
            let (status, answer) = forms.submit(callId, try JSONDecoder().decode(JSONValue.self, from: body), document: shown)
            return HTTP1Response(status: status, body: try JSONEncoder().encode(answer))
        }
        if path.hasPrefix("/v0/cluster/secrets/") {
            let id = String(path.dropFirst("/v0/cluster/secrets/".count))
            guard let secret = clusterSecrets.secret(id) else { return HTTP1Response(status: 404, body: Data(#"{"error":"Not found","code":"not_found"}"#.utf8)) }
            return try Self.json(.object(["secret": secret]))
        }
        if method == "POST", path.hasSuffix("/actions"), let body, let form = try? JSONDecoder().decode(JSONValue.self, from: body), form["grant"] != nil {
            let (status, answer) = clusterSecrets.save(form)
            return HTTP1Response(status: status, body: try JSONEncoder().encode(answer))
        }
        if path.hasPrefix("/v0/secrets/") {
            let id = String(path.dropFirst("/v0/secrets/".count))
            guard let secret = secrets.secret(id) else { return HTTP1Response(status: 404, body: Data(#"{"error":"Not found","code":"not_found"}"#.utf8)) }
            return try Self.json(.object(["secret": secret]))
        }
        if method == "POST", path.hasSuffix("/actions"), let body {
            let (status, answer) = secrets.save(try JSONDecoder().decode(JSONValue.self, from: body))
            return HTTP1Response(status: status, body: try JSONEncoder().encode(answer))
        }
        if path == "/v0/health" {
            return try Self.json(.object(["ready": .bool(true), "capabilities": .object([
                "plugins": .bool(true), "artifactSecretActions": .bool(true), "inlineSecretActions": .bool(true), "forms": .bool(servesForms),
            ])]))
        }
        // The gallery and form's pictures, by their media index.
        if path.hasPrefix("/v0/agents/harness/tool-calls/"), let index = path.split(separator: "/").last.flatMap({ Int($0) }),
           path.contains("/media/"), examples.contains("form-pick") || examples.contains("inline-gallery"), Self.pickAssets.indices.contains(index) {
            guard let data = try? Data(contentsOf: folder.appendingPathComponent("assets/\(Self.pickAssets[index])")) else { return HTTP1Response(status: 404, body: Data()) }
            return Self.serve(data, range: headers["Range"])
        }
        // A call's media: every inline picture is the meadow.
        if path.hasPrefix("/v0/agents/harness/tool-calls/"), path.hasSuffix("/media/0") {
            guard let data = try? Data(contentsOf: folder.appendingPathComponent("assets/meadow.jpg")) else { return HTTP1Response(status: 404, body: Data()) }
            return Self.serve(data, range: headers["Range"])
        }
        if path.contains("/agents/harness/messages?") {
            return try Self.json(.object(["hasMore": .bool(false), "runs": .array(runs)]))
        }
        if path.prefix(while: { $0 != "?" }).hasSuffix("/agents/harness/bootstrap") {
            return try Self.json(.object(["agent": .object(["id": .string("harness"), "workspaceId": .string("w"), "status": .string("idle")]), "pending": .array([]), "slashCommands": .array([])]))
        }
        let parts = path.split(separator: "/").map(String.init)
        guard parts.count >= 3, parts[0] == "v0", parts[1] == "artifacts", let name = example(parts[2]) else { throw URLError(.cannotConnectToHost) }
        let id = parts[2]
        if parts.count == 3 {
            return try Self.json(.object(["artifact": .object([
                "id": .string(id), "type": .string("gen_ui"), "title": .string(name), "latestVersion": .number(unlisted ? 2 : 1), "status": .string("active"),
                "entry": file(GenUIRenderDocument.path, "application/json"),
            ])]))
        }
        if parts.count == 5, parts[3] == "versions" {
            let assets = ((try? FileManager.default.contentsOfDirectory(atPath: folder.appendingPathComponent("assets").path)) ?? []).sorted()
            let render = unlisted ? [] : [file(GenUIRenderDocument.path, "application/json", size: document(name)?.count)]
            return try Self.json(.object(["version": .object([
                "artifactId": .string(id), "number": .number(Double(Int(parts[4]) ?? (unlisted ? 2 : 1))), "title": .string(name), "entry": file("index.genui.json", "application/json"),
                "createdBy": .object(["kind": .string("agent"), "agentId": .string("harness"), "botId": .null]),
                "files": .array(render + assets.map { file("assets/\($0)", "image/jpeg") }),
            ])]))
        }
        if parts.count > 6, parts[3] == "versions", parts[5] == "files" {
            let wanted = parts[6...].joined(separator: "/").removingPercentEncoding ?? ""
            // Unlisted, only the second version's document is there to read.
            let data = wanted == GenUIRenderDocument.path ? (unlisted && parts[4] != "2" ? nil : document(name)) : try? Data(contentsOf: folder.appendingPathComponent(wanted))
            guard let data else { return HTTP1Response(status: 404, body: Data(#"{"error":"not found"}"#.utf8)) }
            return Self.serve(data, range: headers["Range"])
        }
        throw URLError(.cannotConnectToHost)
    }

    private static func json(_ value: JSONValue) throws -> HTTP1Response {
        HTTP1Response(status: 200, body: try JSONEncoder().encode(value))
    }

    /// The file route: the range asked for, or the whole file.
    private static func serve(_ data: Data, range: String?) -> HTTP1Response {
        let total = data.count
        guard let range, range.hasPrefix("bytes=") else { return HTTP1Response(status: 200, headers: ["content-length": "\(total)"], body: data) }
        let bounds = range.dropFirst(6).split(separator: "-", omittingEmptySubsequences: false)
        guard bounds.count == 2, let start = Int(bounds[0]), start < total else {
            return HTTP1Response(status: 416, headers: ["content-range": "bytes */\(total)"], body: Data())
        }
        let end = min(total - 1, Int(bounds[1]) ?? total - 1)
        return HTTP1Response(status: 206, headers: ["content-range": "bytes \(start)-\(end)/\(total)", "content-length": "\(end - start + 1)"], body: data.subdata(in: start..<(end + 1)))
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream {
        throw URLError(.cannotConnectToHost)
    }

    func reset() async {}
    func close() async {}
}

/// A conversation of Gen UI (`-screen genuiChat`, `-genuiCount N`, 50 by
/// default, `-genuiExamples a,b` to show only those, `actions` among them
/// the action conformance document; `-genuiCloud` on a Happy Cloud server,
/// whose `cluster_secret` forms it serves; `-genuiUnlisted` each artifact at a
/// second version whose files don't list its render document; `inline-secret`, `inline-picture`
/// and `inline-links` among the examples, a call's own card: `request_secret`'s recorded
/// one, one showing its call's picture, one of Happy links; `form-*` a call's form
/// (`GenUIChatComputer.form`), answered through `POST .../form`, `-genuiNoForms` on a server
/// whose health doesn't say `forms`; `-genuiDirect` each call's
/// document shown directly, a `gen_ui` presentation and no artifact; `-genuiActivity` the same as finished activities' cards; `-genuiLanguage` its screens' language): every turn a call that shows a `gen_ui` artifact, drawn under
/// its card. With `HAPPY_GYM_METER=1` it runs the gym's scroll script
/// (`HAPPY_GYM_SCRIPT`) once the rows are in and prints the meter's reading
/// as `GENUI_GYM key=value…`, also written to `Documents/genui-gym.txt`.
/// `-genuiShot name` (`-genuiTap label` first) keeps the window as
/// `Documents/name.png`, for a device the UI tests can't drive.
@MainActor
final class GenUIChatHarness {
    private var account: AccountController?

    init(window: HarnessWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private func open(window: HarnessWindow, arguments: [String]) async {
        let count = arguments.firstIndex(of: "-genuiCount").flatMap { arguments.indices.contains($0 + 1) ? Int(arguments[$0 + 1]) : nil } ?? 50
        let folder = Bundle.main.resourceURL!.appendingPathComponent("GenUI")
        let examples = arguments.firstIndex(of: "-genuiExamples").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1].split(separator: ",").map(String.init) : nil }
            ?? GenUIChatComputer.examples
        let unlisted = arguments.contains("-genuiUnlisted")
        var computer = GenUIChatComputer(count: count, folder: folder, examples: examples, unlisted: unlisted)
        computer.activity = arguments.contains("-genuiActivity")
        computer.direct = computer.activity || arguments.contains("-genuiDirect")
        computer.servesForms = !arguments.contains("-genuiNoForms")
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/genui-chat",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { [computer] _ in computer },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: GenUIChatHTTP(), connector: GenUIChatSockets()
        )
        self.account = account
        // `-genuiLanguage ru`: the screens speak that language.
        if let language = arguments.firstIndex(of: "-genuiLanguage").flatMap({ arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }) {
            AppLocalization.use(await TranslationCatalog.load(language))
        }
        do {
            await account.agentConnections.setForeground(false)
            let connection: AgentConnection
            if arguments.contains("-genuiCloud") {
                let origin = HappyCloud.server(named: "acme")
                connection = try await account.agentConnections.addServer(AgentOrigin(origin),
                    signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "harness"), userId: "steve"),
                    access: OAuthAccess(token: "harness", expiresAt: nil), name: "Acme")
            } else {
                connection = try await account.agentConnections.add(.init(address: "genui-chat", port: 1, deviceID: UUID().uuidString, deviceToken: "fixture"), name: "Studio Mac")
            }
            let context = AppContext(account: account, variant: .development, version: "genui-chat")
            guard let session = Session.session(for: connection.id, context: context) else { return }
            // Its stream never opens, so no read of home tells the store what
            // health says (`SyncEngine.reconcile`): told here, the same way.
            // `-genuiUntold` leaves it untold, as a store that read health
            // before the server served what it does now.
            if !arguments.contains("-genuiUntold"), let health = try? await session.client.health() { await session.store.externalCapabilities(health.capabilities) }
            let home = AgentHomeViewController(context: context, id: connection.id)
            let navigation = UINavigationController(rootViewController: home)
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            window.rootViewController = navigation
            window.layoutIfNeeded()
            let chat = ChatViewController(session: session, agentId: "harness", title: "Gen UI", spaceId: nil, intro: nil)
            navigation.pushViewController(chat, animated: false)
            GymFrameMeter.installIfAsked(in: window)
            if let shot = value("-genuiShot", in: arguments) {
                try await Task.sleep(for: .seconds(6))
                if let label = value("-genuiTap", in: arguments) {
                    _ = Self.element(label, in: window)?.accessibilityActivate()
                    try await Task.sleep(for: .seconds(3))
                }
                Self.keep(window, as: shot)
                return
            }
            guard GymFrameMeter.shared != nil else { return }
            // The rows and their documents in, then the script, then its reading.
            try await Task.sleep(for: .seconds(6))
            let center = CFNotificationCenterGetDarwinNotifyCenter()
            CFNotificationCenterPostNotification(center, CFNotificationName(GymFrameMeter.runNotification as CFString), nil, nil, true)
            try await Task.sleep(for: .seconds(1))
            while let reading = Self.reading(in: window), reading.contains("scripting=1") {
                try await Task.sleep(for: .milliseconds(500))
            }
            let reading = Self.reading(in: window) ?? "no meter"
            print("GENUI_GYM \(reading)")
            let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
            try? reading.write(to: documents.appendingPathComponent("genui-gym.txt"), atomically: true, encoding: .utf8)
        } catch {
            print("GENUI_CHAT error: \(error)")
        }
    }

    private func value(_ name: String, in arguments: [String]) -> String? {
        arguments.firstIndex(of: name).flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil }
    }

    /// The accessibility element labelled `label`, as VoiceOver finds it.
    private static func element(_ label: String, in view: UIView) -> NSObject? {
        func search(_ object: NSObject) -> NSObject? {
            if object.isAccessibilityElement, object.accessibilityLabel == label { return object }
            if let view = object as? UIView {
                for sub in view.subviews { if let found = search(sub) { return found } }
            }
            for element in (object.accessibilityElements ?? []).compactMap({ $0 as? NSObject }) where element !== object {
                if let found = search(element) { return found }
            }
            return nil
        }
        return search(view)
    }

    /// The window as drawn, in Documents/`name`.png: a device run's
    /// screenshot (`-genuiShot name`), copied off with devicectl.
    private static func keep(_ window: UIWindow, as name: String) {
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in window.drawHierarchy(in: window.bounds, afterScreenUpdates: true) }
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        try? image.pngData()?.write(to: documents.appendingPathComponent("\(name).png"))
        print("GENUI_SHOT \(name)")
    }

    private static func reading(in window: UIWindow) -> String? {
        func find(_ view: UIView) -> UIView? {
            if view.accessibilityIdentifier == "gym-meter" { return view }
            for sub in view.subviews { if let found = find(sub) { return found } }
            return nil
        }
        return find(window)?.accessibilityValue
    }
}
#endif
