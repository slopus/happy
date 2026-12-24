import Foundation
@testable import HappyCore
import HappyWire
import XCTest

/// The Happy Cloud secret form as the person edits it, per type: a create
/// body of the action's type, or a change of the stored secret the action
/// names with its version, and what stops a save.
final class GenUIClusterSecretDraftTests: XCTestCase {
    private func prefill(_ json: String) throws -> GenUIClusterSecretPrefill {
        let action = try JSONDecoder().decode(JSONValue.self, from: Data(#"{"type":"cluster_secret","secret":\#(json)}"#.utf8))
        guard case .clusterSecret(let prefill)? = GenUIAction(action) else { throw XCTSkip("not a cluster secret") }
        return prefill
    }

    func testAnEndpointIsACreateBodyWithAValuePerHeader() throws {
        var draft = GenUIClusterSecretDraft(try prefill(#"""
        {"type":"endpoint","name":"Stripe API","owner":"team","uses":["egress"],
         "public":{"targets":[{"host":"api.stripe.com","pathPrefixes":["/v1"]}],"algorithm":{"kind":"headers","headers":[{"name":"Authorization","prefix":"Bearer "}]}}}
        """#))
        XCTAssertEqual(draft.targets.map(\.host), ["api.stripe.com"])
        XCTAssertEqual(draft.targets.first?.paths, "/v1")
        XCTAssertEqual(draft.headers.map(\.prefix), ["Bearer "])
        XCTAssertEqual(draft.problems, [.value])
        draft.headers[0].value = "sk_live_1"
        draft.targets[0].methods = "get, post"
        XCTAssertEqual(draft.problems, [])
        XCTAssertEqual(draft.body(), .object([
            "type": .string("endpoint"), "name": .string("Stripe API"), "description": .string(""), "owner": .string("team"), "uses": .array([.string("egress")]),
            "public": .object([
                "targets": .array([.object(["host": .string("api.stripe.com"), "pathPrefixes": .array([.string("/v1")]), "methods": .array([.string("GET"), .string("POST")])])]),
                "algorithm": .object(["kind": .string("headers"), "headers": .array([.object(["name": .string("Authorization"), "prefix": .string("Bearer ")])])]),
            ]),
            "material": .object(["Authorization": .string("sk_live_1")]),
        ]))
        draft.forget()
        XCTAssertEqual(draft.headers[0].value, "")
    }

    func testAnSSHKeyAndAGitCredentialAskTheirMaterial() throws {
        var key = GenUIClusterSecretDraft(try prefill(#"{"type":"ssh_key","name":"Deploy key","uses":["ssh"],"public":{"hosts":["deploy.example.com"],"ports":[2222]}}"#))
        XCTAssertEqual(key.hosts, "deploy.example.com")
        XCTAssertEqual(key.sshPorts, "2222")
        XCTAssertEqual(key.problems, [.value])
        // Pasted into a one-line field, its line breaks came as spaces.
        key.privateKey = "-----BEGIN OPENSSH PRIVATE KEY----- \(String(repeating: "a", count: 80)) bb -----END OPENSSH PRIVATE KEY-----"
        XCTAssertEqual(key.problems, [])
        XCTAssertEqual(key.body()["public"], .object(["hosts": .array([.string("deploy.example.com")]), "ports": .array([.number(2222)])]))
        let lines = "-----BEGIN OPENSSH PRIVATE KEY-----\n\(String(repeating: "a", count: 70))\n\(String(repeating: "a", count: 10))bb\n-----END OPENSSH PRIVATE KEY-----\n"
        XCTAssertEqual(key.body()["material"], .object(["privateKey": .string(lines), "passphrase": .null]))
        key.sshPorts = "99999"
        XCTAssertEqual(key.problems, [.port])

        var git = GenUIClusterSecretDraft(try prefill(#"{"type":"git_credential","name":"GitLab","public":{"server":"gitlab.com","method":{"kind":"token","username":"oauth2"},"repos":["acme/*"],"operations":["read","write"]}}"#))
        XCTAssertEqual(git.uses, ["git"])
        XCTAssertEqual(git.method, .token)
        git.token = "glpat-1234567890abcdef"
        XCTAssertEqual(git.problems, [])
        XCTAssertEqual(git.body()["public"], .object([
            "server": .string("gitlab.com"), "method": .object(["kind": .string("token"), "username": .string("oauth2")]),
            "repos": .array([.string("acme/*")]), "operations": .array([.string("read"), .string("write")]),
        ]))
        XCTAssertEqual(git.body()["material"], .object(["token": .string("glpat-1234567890abcdef")]))
        git.method = .password
        git.password = "app-password-123456"
        XCTAssertEqual(git.body()["material"], .object(["password": .string("app-password-123456")]))
    }

    func testAnEnvironmentSecretNamesItsVariablesInItsMaterial() throws {
        var draft = GenUIClusterSecretDraft(try prefill(#"{"type":"environment","name":"Billing","public":{"variables":["STRIPE_KEY"]}}"#))
        XCTAssertEqual(draft.variables.map(\.name), ["STRIPE_KEY"])
        draft.addVariable()
        draft.variables[1].name = "stripe_key"
        draft.variables[0].value = "a"
        draft.variables[1].value = "b"
        XCTAssertEqual(draft.problems, [.variables])
        draft.variables[1].name = "WEBHOOK"
        XCTAssertEqual(draft.problems, [])
        XCTAssertNil(draft.body()["public"], "the cluster names them from the material")
        XCTAssertEqual(draft.body()["material"], .object(["STRIPE_KEY": .string("a"), "WEBHOOK": .string("b")]))
    }

    func testChangingTheNamedSecretSendsItsVersionAndKeepsWhatIsLeftEmpty() throws {
        let suggested = try prefill(#"{"type":"endpoint","id":"abcdefghijklmnopqrstuvwx","name":"Stripe API"}"#)
        var draft = GenUIClusterSecretDraft(suggested)
        let stored = ClusterSecret(id: "abcdefghijklmnopqrstuvwx", type: "endpoint", name: "Stripe", description: "Old", public: try JSONDecoder().decode(JSONValue.self, from: Data(
            #"{"targets":[{"host":"api.stripe.com","ports":[],"pathPrefixes":[],"methods":[]}],"algorithm":{"kind":"headers","headers":[{"name":"Authorization","prefix":"Bearer "}]}}"#.utf8)),
            uses: ["egress"], owner: "team", version: "v3")
        draft.adopt(stored, suggested: suggested)
        XCTAssertTrue(draft.changing)
        XCTAssertEqual(draft.name, "Stripe API")
        XCTAssertEqual(draft.description, "Old")
        XCTAssertEqual(draft.problems, [], "an empty value keeps the stored one")
        let body = draft.body()
        XCTAssertEqual(body["version"], .string("v3"))
        XCTAssertNil(body["type"])
        XCTAssertNil(body["owner"])
        XCTAssertNil(body["public"], "where the value goes didn't change")
        XCTAssertEqual(body["material"], .object(["Authorization": .null]))

        // A new host moves the value: it is asked for again.
        draft.targets[0].host = "api.stripe.dev"
        XCTAssertTrue(draft.movesValues)
        XCTAssertEqual(draft.problems, [.value])
        draft.headers[0].value = "sk_2"
        XCTAssertNotNil(draft.body()["public"])
    }

    func testWhatStopsASave() throws {
        var draft = GenUIClusterSecretDraft(try prefill(#"{"type":"endpoint","name":"API"}"#))
        draft.headers[0].value = "v"
        XCTAssertEqual(draft.problems, [.targets, .headers])
        draft.targets[0].host = "api.example.com"
        draft.headers[0].name = "X-Key"
        draft.name = " API"
        XCTAssertEqual(draft.problems, [.name])
        draft.name = "API"
        draft.uses = []
        XCTAssertEqual(draft.problems, [.uses])
        draft.uses = ["ssh"]
        XCTAssertEqual(draft.problems, [.uses])
    }
    func testAnOwnerOnlyCardSendsTheOwnerAndVersionAlone() throws {
        let suggested = try prefill(#"{"type":"environment","id":"abcdefghijklmnopqrstuvwx","name":"Deploy","owner":"me"}"#)
        var draft = GenUIClusterSecretDraft(suggested)
        let stored = ClusterSecret(id: "abcdefghijklmnopqrstuvwx", type: "environment", name: "Deploy env", description: nil,
                                   public: .object(["variables": .array([.string("TOKEN")])]), uses: ["environment"], owner: "team", version: "v7")
        draft.move(stored)
        XCTAssertTrue(draft.ownerOnly)
        XCTAssertEqual(draft.name, "Deploy env")
        XCTAssertEqual(draft.problems, [], "no value is asked for: they stay")
        XCTAssertEqual(draft.body(), .object(["version": .string("v7"), "owner": .string("me")]))
        draft.owner = .team
        XCTAssertEqual(draft.problems, [.alreadyOwned])
    }

    func testTheOwnerSwitchStartsWhereTheRoleAllows() throws {
        var team = GenUIClusterSecretDraft(try prefill(#"{"type":"environment","name":"Env","owner":"team"}"#))
        team.variables[0].name = "TOKEN"
        team.variables[0].value = "v"
        team.allow([.me, .team])
        XCTAssertEqual(team.owner, .team, "the card asked for the server's and the role may")
        team.allow([.me])
        XCTAssertEqual(team.owner, .me, "otherwise the person's own")
        XCTAssertEqual(team.problems, [])
        team.owner = .team
        XCTAssertEqual(team.problems, [.owner])
        var none = GenUIClusterSecretDraft(try prefill(#"{"type":"environment","name":"Env"}"#))
        none.allow([])
        XCTAssertTrue(none.problems.contains(.owner))
    }

    func testASecretMovesOnlyWhereTheRoleLetsIt() {
        let both = Permissions(granted: ["secrets.manage", "secrets.own"])
        let manage = Permissions(granted: ["secrets.manage"])
        let mine = CloudSecretMetadata(id: "a", name: "A", owner: "me", version: "v1")
        let servers = CloudSecretMetadata(id: "b", name: "B", owner: "server", version: "v1")
        XCTAssertEqual(mine.move(manage), .team)
        XCTAssertNil(servers.move(manage), "making it personal takes secrets.own too")
        XCTAssertEqual(servers.move(both), .me)
        XCTAssertEqual(servers.group, "team")
        XCTAssertNil(CloudSecretMetadata(id: "c", name: "C", owner: "agent", version: "v1").move(both))
        XCTAssertNil(CloudSecretMetadata(id: "d", name: "D", owner: "me").move(both), "without a version there is no If-Match")
        XCTAssertNil(mine.move(nil))
        XCTAssertEqual(both.secretOwners, [.me, .team])
    }

    func testMovingPatchesTheOwnerUnderItsVersionAndReadsTheTerms() async throws {
        let transport = SecretRoutes()
        let client = AgentClient(transport: transport, token: "x")
        let moved = try await client.moveCloudSecret(CloudSecretMetadata(id: "s1", name: "A", owner: "me", version: "v1"), to: .team)
        XCTAssertEqual(moved.owner, "team")
        XCTAssertEqual(moved.version, "v2")
        let patch = try XCTUnwrap(transport.requests.first)
        XCTAssertEqual(patch.method, "PATCH")
        XCTAssertEqual(patch.path, "/v0/cluster/secrets/s1")
        XCTAssertEqual(patch.headers["If-Match"], "v1")
        XCTAssertEqual(patch.body?["owner"], .string("team"))
        XCTAssertEqual(patch.body?.objectValue?.keys.sorted(), ["mutationId", "owner"])

        do {
            _ = try await client.moveCloudSecret(CloudSecretMetadata(id: "refused", name: "B", owner: "team", version: "v1"), to: .me)
            XCTFail("refused")
        } catch AgentClientError.status(403, _, let message) {
            XCTAssertEqual(message, "This needs the secrets.own permission.")
        }

        let asks = try await client.clusterSecretOwnerOnly(artifactId: "a1", version: 3)
        XCTAssertTrue(asks)
        let ordinary = try await client.clusterSecretOwnerOnly(artifactId: "a2", version: 1)
        XCTAssertFalse(ordinary, "no terms file is the ordinary form")
    }
}

/// A cloud server's secret routes: a move, a refused one, and a card's terms.
private final class SecretRoutes: AgentTransport, @unchecked Sendable {
    struct Request { var method: String; var path: String; var headers: [String: String]; var body: JSONValue? }
    private let lock = NSLock()
    private var asked: [Request] = []
    var requests: [Request] { lock.withLock { asked } }

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        lock.withLock { asked.append(Request(method: method, path: path, headers: headers, body: body.flatMap { try? JSONValue.decode($0) })) }
        func json(_ status: Int, _ text: String) -> HTTP1Response { HTTP1Response(status: status, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        switch path {
        case "/v0/cluster/secrets/s1": return json(200, #"{"secret":{"id":"s1","name":"A","owner":"team","version":"v2","reach":{"agents":[],"hidden":0}}}"#)
        case "/v0/cluster/secrets/refused": return json(403, #"{"error":"This needs the secrets.own permission.","code":"forbidden"}"#)
        case "/v0/artifacts/a1/versions/3/files/secret-request.json": return json(200, #"{"ownersOnly":false,"grant":true,"change":"owner","owner":"team"}"#)
        default: return json(404, #"{"error":"Not found","code":"not_found"}"#)
        }
    }
    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw AgentClientError.invalidResponse }
    func reset() async {}
    func close() async {}
}
