#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
import HappyLayout
@testable import HappyUI
import HappyWire
import UIKit

private struct MembersOffline: HTTPTransport {
    func send(_ request: HTTPRequest) async throws -> HTTPResponse { throw URLError(.notConnectedToInternet) }
}

private struct MembersNoSocket: WebSocketConnector {
    func connect(to url: URL) async throws -> WebSocketConnection { throw URLError(.notConnectedToInternet) }
}

/// A Happy Cloud server's people as happy-cluster answers them (API.md,
/// "Teams, members and permissions"): Steve, an owner, signed in; Ada, an
/// owner in Design; Grace in Research; Linus in Design through
/// Contractors; Bo invited and not here yet. Its teams, pending and past
/// invites, and every write the pages make, kept, so a change shows as
/// the server would answer it. `-member` reads as a member who may manage
/// nothing.
private actor MembersServer: AgentTransport {
    struct Person { var account: String; var user: String?; var name: String?; var teams: [String]; var owner: Bool; var joined: String? }
    struct Squad { var id: String; var name: String; var description: String; var color: String; var permissions: [String]; var people: [String]; var teams: [String]; var version: Int }
    struct Invite { var id: String; var email: String?; var status: String; var teams: [String]; var owner: Bool; var created: String; var expires: String; var accepted: String?; var delivery: String? }

    let manager: Bool
    var devicesScene: String?
    var people: [Person] = [
        Person(account: "acc-steve", user: "steve", name: "Steve Korshakov", teams: [], owner: true, joined: "2026-09-02T10:00:00.000Z"),
        Person(account: "acc-ada", user: "ada", name: "Ada Lovelace", teams: ["design"], owner: true, joined: "2026-09-14T10:00:00.000Z"),
        Person(account: "acc-grace", user: "grace", name: "Grace Hopper", teams: ["research"], owner: false, joined: "2026-10-01T10:00:00.000Z"),
        Person(account: "acc-linus", user: "linus", name: "Linus Pauling", teams: ["contractors"], owner: false, joined: "2026-10-21T10:00:00.000Z"),
        Person(account: "acc-mae", user: "mae", name: "Mae Jemison", teams: [], owner: false, joined: "2026-11-03T10:00:00.000Z"),
        Person(account: "acc-bo", user: nil, name: nil, teams: ["design"], owner: false, joined: nil),
    ]
    var squads: [Squad] = [
        Squad(id: "contractors", name: "Contractors", description: "", color: "amber", permissions: ["content.write"], people: ["acc-linus"], teams: [], version: 1),
        Squad(id: "design", name: "Design", description: "Brand, product and the design system.", color: "pink", permissions: ["content.write", "secrets.manage"], people: ["acc-ada", "acc-bo"], teams: ["contractors"], version: 1),
        Squad(id: "research", name: "Research", description: "", color: "indigo", permissions: ["content.write", "compute.use", "pools.manage"], people: ["acc-grace"], teams: [], version: 1),
    ]
    var invites: [Invite]

    func setDevicesScene(_ scene: String?) { devicesScene = scene }

    init(manager: Bool) {
        self.manager = manager
        func iso(_ days: Double) -> String {
            let format = ISO8601DateFormatter()
            format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            return format.string(from: Date().addingTimeInterval(days * 86_400))
        }
        invites = [
            Invite(id: "inv-ana", email: "ana@acme.com", status: "pending", teams: ["research"], owner: false, created: iso(-1), expires: iso(6), accepted: nil, delivery: "sent"),
            Invite(id: "inv-link", email: nil, status: "pending", teams: [], owner: false, created: iso(-3), expires: iso(4), accepted: nil, delivery: nil),
            Invite(id: "inv-mae", email: "mae@acme.com", status: "accepted", teams: [], owner: false, created: iso(-27), expires: iso(-20), accepted: iso(-26), delivery: "sent"),
            Invite(id: "inv-old", email: "sam@acme.com", status: "expired", teams: ["contractors"], owner: false, created: iso(-40), expires: iso(-33), accepted: nil, delivery: "sent"),
        ]
    }

    /// This phone, a MacBook used minutes ago, an iPad within the hour, the
    /// web yesterday, a Windows PC this week and an old Linux box.
    static func devices() -> [[String: Any]] {
        let format = ISO8601DateFormatter()
        format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        func at(_ minutes: Double) -> String { format.string(from: Date().addingTimeInterval(-minutes * 60)) }
        let acme: [String: Any] = ["id": "s-acme", "name": "acme"]
        func device(_ id: String, current: Bool = false, name: String?, kind: String?, platform: String?, model: String?, os: String?, app: String?,
                    servers: [[String: Any]], account: Bool, minutes: Double) -> [String: Any] {
            ["id": id, "current": current, "name": name as Any, "kind": kind as Any, "platform": platform as Any, "model": model as Any, "osVersion": os as Any,
             "appVersion": app as Any, "servers": servers, "account": account, "createdAt": at(minutes + 60_000), "lastUsedAt": at(minutes)]
        }
        return [
            device("i-iphone", current: true, name: "Steve’s iPhone", kind: "phone", platform: "ios", model: "iPhone 17 Pro", os: "26.1", app: "1.9.0", servers: [acme], account: true, minutes: 0),
            device("i-mac", name: "Steve’s MacBook Pro", kind: "desktop", platform: "macos", model: "MacBook Pro", os: "15.2", app: "1.9.0",
                   servers: [acme, ["id": "s-research", "name": "research"]], account: true, minutes: 5),
            device("i-ipad", name: nil, kind: "tablet", platform: "ios", model: "iPad Pro", os: "26.1", app: "1.8.4", servers: [acme], account: false, minutes: 42),
            device("f-web", name: nil, kind: "web", platform: nil, model: nil, os: nil, app: nil, servers: [], account: true, minutes: 26 * 60),
            device("i-pc", name: "Studio PC", kind: "desktop", platform: "windows", model: nil, os: "11", app: "1.7.2", servers: [acme], account: false, minutes: 4 * 24 * 60),
            device("f-old", name: nil, kind: nil, platform: "linux", model: nil, os: nil, app: "1.2.0", servers: [acme], account: false, minutes: 40 * 24 * 60),
        ]
    }

    static let bootstrap = #"""
    {"cursor":"cursor-1","health":{"ok":true,"capabilities":{"search":true,"accountDevices":true}},"profile":{"userId":"steve","name":"Steve Korshakov","photo":{"thumbhash":"1QcSHQRnh493V4dIh4eXh1h4kJUI"}},"userSettings":[],
     "projects":[],"workspaces":[],"bots":[],"tasks":[],"taskMemberships":[],"surfaces":[]}
    """#

    static let photos: [String: String] = ["steve": "1QcSHQRnh493V4dIh4eXh1h4kJUI", "ada": "HBkSHYSIeHiPiHh8eJd4eTN0EEQG", "grace": "3OcRJYB4d3h/iIN+eIh4eIiAdwg"]

    private func members(of squad: Squad, seen: Set<String> = []) -> [String: [String]] {
        var via: [String: [String]] = [:]
        for account in squad.people { via[account, default: []].append(squad.id) }
        for child in squad.teams where !seen.contains(child) {
            guard let inner = squads.first(where: { $0.id == child }) else { continue }
            for (account, _) in members(of: inner, seen: seen.union([squad.id])) { via[account, default: []].append(child) }
        }
        return via
    }

    private func json(_ squad: Squad) -> [String: Any] {
        ["id": squad.id, "kind": "custom", "name": squad.name, "description": squad.description, "color": squad.color, "image": NSNull(),
         "permissions": squad.permissions, "people": squad.people, "teams": squad.teams, "memberCount": members(of: squad).count, "version": "\(squad.version)"]
    }

    private var builtIn: [[String: Any]] {
        [["id": "owners", "kind": "owners", "name": "Owners", "description": "", "color": "gray", "permissions": [String](), "people": people.filter(\.owner).map(\.account),
          "teams": [String](), "memberCount": people.filter(\.owner).count, "version": "1"],
         ["id": "members", "kind": "members", "name": "Members", "description": "", "color": "gray", "permissions": ["content.write", "compute.use"], "people": NSNull(),
          "teams": [String](), "memberCount": people.count, "version": "1"]]
    }

    private func page(_ id: String) -> [String: Any]? {
        let team: [String: Any]
        let via: [String: [String]]
        switch id {
        case "owners": team = builtIn[0]; via = Dictionary(uniqueKeysWithValues: people.filter(\.owner).map { ($0.account, ["owners"]) })
        case "members": team = builtIn[1]; via = Dictionary(uniqueKeysWithValues: people.map { ($0.account, ["members"]) })
        default:
            guard let squad = squads.first(where: { $0.id == id }) else { return nil }
            team = json(squad); via = members(of: squad)
        }
        let rows: [[String: Any]] = people.filter { via[$0.account] != nil }.map {
            ["accountId": $0.account, "userId": $0.user as Any, "name": $0.name as Any, "via": via[$0.account] ?? []]
        }
        return ["team": team, "members": rows]
    }

    /// An older server by default. With `-subscriptions`, the contract
    /// examples on a server that doesn't accept payments through Stripe.
    private var subscriptions: [[String: Any]]? = {
        guard ProcessInfo.processInfo.arguments.contains("-subscriptions"),
              let url = Bundle.main.url(forResource: "subscriptions", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let example = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let get = example["get"] as? [String: Any] else { return nil }
        return get["subscriptions"] as? [[String: Any]]
    }()

    private var payments: String {
        let cap = #"{"limit":{"minor":20000,"currency":"usd"},"period":"month","remaining":{"minor":18450,"currency":"usd"},"resetsAt":1767225600000}"#
        return #"""
        {"enabled":\#(subscriptions == nil),"mode":"test","currency":"usd","paymentMethod":null,
         "balance":{"minor":4880,"currency":"usd"},"held":{"minor":350,"currency":"usd"},"available":{"minor":4530,"currency":"usd"},
         "spentThisPeriod":{"minor":1200,"currency":"usd"},"period":{"startsAt":1764547200000,"endsAt":1767225600000},"cap":\#(cap),
         "standing":{"hasPaymentMethod":false,"paidUp":true,"hasCredit":true},
         "pendingTopUps":[{"id":"p1","amount":{"minor":2500,"currency":"usd"},"createdAt":1765000000000}],"updatedAt":1765000000000}
        """#
    }
    static let ledger = #"""
    {"entries":[
      {"id":"e1","kind":"top_up","amount":{"minor":5000,"currency":"usd"},"balanceAfter":{"minor":6080,"currency":"usd"},"memo":"","actor":{"kind":"user","id":"ada"},"createdAt":1765000000000},
      {"id":"e2","kind":"charge","amount":{"minor":-120,"currency":"usd"},"balanceAfter":{"minor":1080,"currency":"usd"},"memo":"Claude Opus · Ship the iOS profile","actor":{"kind":"agent","id":"a1"},"createdAt":1764990000000},
      {"id":"e3","kind":"refund","amount":{"minor":200,"currency":"usd"},"balanceAfter":{"minor":1200,"currency":"usd"},"memo":"","actor":{"kind":"stripe","id":null},"createdAt":1764980000000}],
     "nextCursor":null}
    """#

    func request(method: String, path: String, credential: String, body: Data?, headers: [String: String]) async throws -> HTTP1Response {
        func ok(_ value: Any, status: Int = 200) -> HTTP1Response {
            // Happy's JSON, as the server sends it: a 403 without it reads as an edge's sign-in.
            HTTP1Response(status: status, headers: ["content-type": "application/json"], body: (try? JSONSerialization.data(withJSONObject: value)) ?? Data())
        }
        func text(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        func refuse(_ status: Int, _ code: String, _ message: String) -> HTTP1Response { ok(["error": message, "code": code], status: status) }
        let input = body.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
        let parts = path.split(separator: "?")[0].split(separator: "/").map(String.init)
        /// The `*` parts of `pattern` ("GET v0/teams/*") when the request is it.
        func route(_ pattern: String) -> [String]? {
            let words = pattern.split(separator: " ", maxSplits: 1)
            let want = words[1].split(separator: "/").map(String.init)
            guard String(words[0]) == method, want.count == parts.count else { return nil }
            var stars: [String] = []
            for (a, b) in zip(want, parts) {
                if a == "*" { stars.append(b) } else if a != b { return nil }
            }
            return stars
        }
        let any: [String] = []
        switch any {
        case _ where route("GET v0/bootstrap/desktop") != nil: return text(Self.bootstrap)
        case _ where route("GET v0/health") != nil: return text(#"{"ok":true,"capabilities":{"search":true,"accountDevices":true}}"#)
        // The account's devices: `-devices unavailable` is a server whose directory is kept elsewhere.
        case _ where route("GET v0/me/devices") != nil:
            if devicesScene == "unavailable" { return refuse(503, "unavailable", "Devices aren't listed here.") }
            return ok(["devices": Self.devices()])
        // Billing: an owner manages it; a member is refused, and sees no row.
        case _ where parts.first == "v0" && parts.dropFirst().first == "payments":
            guard manager else { return refuse(403, "forbidden", "This needs the payments.manage permission.") }
            if route("GET v0/payments/ledger") != nil { return text(Self.ledger) }
            if route("GET v0/payments/subscriptions") != nil {
                guard let subscriptions else { return refuse(404, "not_found", "Older server") }
                return ok(["subscriptions": subscriptions])
            }
            if let id = route("PUT v0/payments/subscriptions/*")?.first {
                // A single accepted cancellation. Only the exact current
                // version can change it, and the next GET reflects it.
                guard var items = subscriptions, let index = items.firstIndex(where: { $0["id"] as? String == id }),
                      items[index]["status"] as? String == "active", let version = items[index]["version"] as? Int,
                      input["version"] as? Int == version, input["autoRenew"] as? Bool == false else {
                    return refuse(409, "stale", "Refresh the subscription")
                }
                items[index]["version"] = version + 1
                items[index]["status"] = "non_renewing"
                items[index]["reason"] = "canceled"
                items[index]["autoRenew"] = false
                items[index]["canEnable"] = true
                items[index]["canCancel"] = false
                items[index]["nextAttemptAt"] = NSNull()
                subscriptions = items
                return ok(["subscription": items[index]])
            }
            return text(payments)
        case _ where route("GET v0/permissions") != nil:
            return manager
                ? text(#"{"owner":true,"teams":["owners","members"],"granted":["content.write","teams.manage","members.manage","config.manage","compute.use"],"role":"owner"}"#)
                : text(#"{"owner":false,"teams":["members"],"granted":["content.write","compute.use"],"role":"member"}"#)
        case _ where route("GET v0/users") != nil:
            let users: [[String: Any]] = people.compactMap { person in
                guard let user = person.user else { return nil }
                return ["id": user, "name": person.name ?? "", "photo": Self.photos[user].map { ["thumbhash": $0] } as Any]
            }
            return ok(["users": users])
        case _ where route("GET v0/users/*/photo") != nil:
            let stars = route("GET v0/users/*/photo")!; let user = stars[0]
            return Self.picture(user).map { HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: $0) } ?? refuse(404, "not_found", "No photo.")
        case _ where route("GET v0/members") != nil:
            return ok(["members": people.map { ["accountId": $0.account, "userId": $0.user as Any, "name": $0.name as Any, "teams": $0.teams, "owner": $0.owner,
                                                 "role": $0.owner ? "owner" : "member", "joinedAt": $0.joined as Any] }])
        case _ where route("PUT v0/members/*/teams") != nil:
            let stars = route("PUT v0/members/*/teams")!; let account = stars[0]
            guard manager else { return refuse(403, "forbidden", "You may not manage teams.") }
            guard let index = people.firstIndex(where: { $0.account == account }) else { return refuse(404, "not_found", "No such member.") }
            let teams = input["teams"] as? [String] ?? []
            people[index].teams = teams
            for i in squads.indices {
                squads[i].people.removeAll { $0 == account }
                if teams.contains(squads[i].id) { squads[i].people.append(account) }
            }
            return ok(["member": ["accountId": account, "teams": teams, "owner": people[index].owner]])
        case _ where route("PATCH v0/members/*") != nil:
            let stars = route("PATCH v0/members/*")!; let account = stars[0]
            guard manager else { return refuse(403, "not_owner", "Only an owner may give or take the owner flag.") }
            guard let index = people.firstIndex(where: { $0.account == account }) else { return refuse(404, "not_found", "No such member.") }
            let owner = input["owner"] as? Bool ?? false
            if !owner, people.filter(\.owner).count == 1, people[index].owner { return refuse(409, "last_owner", "The server needs another owner first.") }
            people[index].owner = owner
            return ok(["member": ["accountId": account, "teams": people[index].teams, "owner": owner]])
        case _ where route("DELETE v0/members/*") != nil:
            let stars = route("DELETE v0/members/*")!; let account = stars[0]
            guard manager else { return refuse(403, "forbidden", "You may not remove people.") }
            people.removeAll { $0.account == account }
            for i in squads.indices { squads[i].people.removeAll { $0 == account } }
            return HTTP1Response(status: 204, body: Data())
        case _ where route("GET v0/teams") != nil:
            return ok(["teams": builtIn + squads.sorted { $0.name < $1.name }.map(json)])
        case _ where route("POST v0/teams") != nil:
            guard manager else { return refuse(403, "forbidden", "You may not manage teams.") }
            let name = input["name"] as? String ?? ""
            let id = name.lowercased().replacingOccurrences(of: " ", with: "-")
            guard !squads.contains(where: { $0.id == id }) else { return refuse(409, "team_taken", "A team with this ID exists already, or the ID is reserved.") }
            let squad = Squad(id: id, name: name, description: "", color: "gray", permissions: [], people: [], teams: [], version: 1)
            squads.append(squad)
            return ok(["team": json(squad)], status: 201)
        case _ where route("GET v0/teams/*") != nil:
            let stars = route("GET v0/teams/*")!; let id = stars[0]
            return page(id).map { ok($0) } ?? refuse(404, "not_found", "No such team.")
        case _ where route("PATCH v0/teams/*") != nil:
            let stars = route("PATCH v0/teams/*")!; let id = stars[0]
            guard let index = squads.firstIndex(where: { $0.id == id }) else { return refuse(404, "not_found", "No such team.") }
            guard headers["If-Match"] == "\(squads[index].version)" else { return refuse(409, "conflict", "The team has changed.") }
            if let name = input["name"] as? String { squads[index].name = name }
            squads[index].version += 1
            return ok(["team": json(squads[index])])
        case _ where route("DELETE v0/teams/*") != nil:
            let stars = route("DELETE v0/teams/*")!; let id = stars[0]
            guard squads.contains(where: { $0.id == id }) else { return refuse(409, "derived_team", "`owners` and `members` are made from the server's people and are never deleted.") }
            squads.removeAll { $0.id == id }
            for i in squads.indices { squads[i].teams.removeAll { $0 == id } }
            for i in people.indices { people[i].teams.removeAll { $0 == id } }
            return HTTP1Response(status: 204, body: Data())
        case _ where route("PUT v0/teams/*/people/*") != nil || route("DELETE v0/teams/*/people/*") != nil:
            let stars = route("\(method) v0/teams/*/people/*")!; let id = stars[0]; let account = stars[1]; let verb = method
            guard let index = squads.firstIndex(where: { $0.id == id }) else { return refuse(400, "derived_team", "`owners` and `members` are made from the server's people.") }
            squads[index].people.removeAll { $0 == account }
            if verb == "PUT" { squads[index].people.append(account) }
            if let person = people.firstIndex(where: { $0.account == account }) {
                people[person].teams.removeAll { $0 == id }
                if verb == "PUT" { people[person].teams.append(id) }
            }
            squads[index].version += 1
            return ok(page(id) ?? [:])
        case _ where route("GET v0/invites") != nil:
            guard manager else { return refuse(403, "forbidden", "You may not see invites.") }
            return ok(["invites": invites.map { ["id": $0.id, "type": $0.email == nil ? "link" : "email", "email": $0.email as Any, "status": $0.status, "teams": $0.teams,
                                                 "owner": $0.owner, "createdAt": $0.created, "expiresAt": $0.expires, "acceptedAt": $0.accepted as Any,
                                                 "deliveryStatus": $0.delivery as Any, "uses": $0.status == "accepted" ? 1 : 0, "maxUses": $0.email == nil ? NSNull() : 1] }])
        case _ where route("POST v0/invites") != nil:
            let format = ISO8601DateFormatter()
            format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            let id = "inv-\(invites.count + 1)"
            let email = input["email"] as? String
            let invite = Invite(id: id, email: email, status: "pending", teams: input["teams"] as? [String] ?? [], owner: input["owner"] as? Bool ?? false,
                                created: format.string(from: Date()), expires: format.string(from: Date().addingTimeInterval(7 * 86_400)), accepted: nil, delivery: email == nil ? nil : "sent")
            invites.insert(invite, at: 0)
            return ok(["invite": ["id": id, "link": "https://acme.happybases.com/join#t-\(id)", "teams": invite.teams, "owner": invite.owner,
                                  "deliveryStatus": invite.delivery as Any]], status: 201)
        case _ where route("DELETE v0/invites/*") != nil:
            let stars = route("DELETE v0/invites/*")!; let id = stars[0]
            guard let index = invites.firstIndex(where: { $0.id == id }) else { return refuse(404, "not_found", "No such invite.") }
            invites[index].status = "revoked"
            return HTTP1Response(status: 204, body: Data())
        case _ where route("POST v0/invites/*/resend") != nil:
            let stars = route("POST v0/invites/*/resend")!; let id = stars[0]
            return ok(["invite": ["id": id, "link": "https://acme.happybases.com/join#r-\(id)", "deliveryStatus": "sent"]])
        default:
            return refuse(404, "not_found", "Not here.")
        }
    }

    func stream(path: String, credential: String, headers: [String: String]) async throws -> HTTP1Stream { throw URLError(.notConnectedToInternet) }
    func reset() async {}
    func close() async {}

    /// Faces served solid in their ThumbHash's colours.
    private static func picture(_ user: String) -> Data? {
        let colors: [UIColor]
        switch user {
        case "steve": colors = [.systemBlue, .systemTeal]
        case "ada": colors = [.systemRed, .systemOrange]
        case "grace": colors = [.systemPurple, .systemPink]
        default: return nil
        }
        return UIGraphicsImageRenderer(size: CGSize(width: 240, height: 240)).pngData { context in
            let gradient = CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: colors.map(\.cgColor) as CFArray, locations: [0, 1])!
            context.cgContext.drawLinearGradient(gradient, start: .zero, end: CGPoint(x: 240, y: 240), options: [])
        }
    }
}

/// Members, Teams and the invites sheet on a Happy Cloud server
/// (`-screen members`), for screenshots: `-open members` (the default),
/// `member` (Grace's page), `teams`, `team` (Design), `invites`, `grant`
/// (Joins As), `addPeople`, `settings`, `billing` or `settings-billing`, or
/// `genui`, a Gen UI card of `billing` actions (`genui-alone`: with no
/// navigation stack), `devices` (Settings › Devices; `-devices unavailable`
/// for a server that can't list them) or `settings-devices`; `-member` reads as someone who may manage nothing
/// (Billing is refused), `-dark` in dark mode; `-snapshot <name>` also draws
/// the window into the app's Documents/members/<name>.png, for a device.
@MainActor
final class MembersHarness {
    private var account: AccountController?
    /// Held here, as the app's coordinator holds it: sessions keep it weakly.
    private var context: AppContext?

    init(window: HarnessWindow, arguments: [String]) {
        Task { await open(window: window, arguments: arguments) }
    }

    private func open(window: HarnessWindow, arguments: [String]) async {
        let server = MembersServer(manager: !arguments.contains("-member"))
        await server.setDevicesScene(arguments.firstIndex(of: "-devices").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil })
        let account = AccountController(
            serverConfig: ServerConfig(storage: InMemoryKeyValueStore()), clientID: "ios/members",
            credentialStore: InMemoryCredentialStore(), storeDirectory: nil,
            agentConnectionCredentialStore: InMemoryAgentConnectionCredentialStore(), agentTransport: { _ in server },
            rnServerImport: { .confirmed(ServerConfig.defaultServerURL) }, transport: MembersOffline(), connector: MembersNoSocket()
        )
        self.account = account
        do {
            let origin = HappyCloud.server(named: "acme")
            let connection = try await account.agentConnections.addServer(AgentOrigin(origin),
                signIn: ServerSignInRecord(method: HappyCloud.method(server: origin), grant: OAuthGrant(clientId: "harness"), userId: "steve"),
                access: OAuthAccess(token: "harness", expiresAt: nil), name: "Acme")
            let context = AppContext(account: account, variant: .development, version: "members")
            self.context = context
            guard let session = Session.session(for: connection.id, context: context) else { return }
            if arguments.contains("-dark") { window.overrideUserInterfaceStyle = .dark }
            session.refreshPermissions()
            try? await Task.sleep(for: .seconds(1))
            let open = arguments.firstIndex(of: "-open").flatMap { arguments.indices.contains($0 + 1) ? arguments[$0 + 1] : nil } ?? "members"
            let navigation = UINavigationController(rootViewController: UIViewController())
            AppCoordinator.applyAppearance(to: navigation.navigationBar)
            navigation.navigationBar.prefersLargeTitles = false
            window.rootViewController = navigation
            window.layoutIfNeeded()
            let members = MembersViewController(session: session)
            let design = Team(id: "design", name: "Design", color: "pink", version: "1")
            switch open {
            case "settings":
                // Scrolled to the Server group, as home's search finds it.
                SettingsViewController.open(context: context, computer: connection.id, reveal: SettingsIndex.members.id, from: navigation.viewControllers[0])
            case "billing":
                let billing = BillingViewController(session: session)
                navigation.pushViewController(billing, animated: false)
                // `-bottom`: scrolled to its end, the ledger.
                if arguments.contains("-bottom") {
                    try? await Task.sleep(for: .seconds(2))
                    let scroll = billing.scroll
                    scroll.setContentOffset(CGPoint(x: 0, y: max(-scroll.adjustedContentInset.top, scroll.contentSize.height - scroll.bounds.height + scroll.adjustedContentInset.bottom)), animated: false)
                }
            case "devices": navigation.pushViewController(AccountDevicesViewController(session: session), animated: false)
            case "settings-devices":
                SettingsViewController.open(context: context, computer: connection.id, reveal: SettingsIndex.devices.id, from: navigation.viewControllers[0])
            case "settings-billing":
                SettingsViewController.open(context: context, computer: connection.id, reveal: SettingsIndex.billing.id, from: navigation.viewControllers[0])
            case "genui": navigation.pushViewController(Self.billingCard(session: session, window: window), animated: false)
            case "genui-alone":
                // No navigation stack: what it opens comes in a sheet.
                window.rootViewController = Self.billingCard(session: session, window: window)
            case "members": navigation.pushViewController(members, animated: false)
            case "member":
                navigation.pushViewController(members, animated: false)
                navigation.pushViewController(MemberViewController(session: session, accountId: "acc-grace", name: "Grace Hopper"), animated: false)
            case "teams": navigation.pushViewController(TeamsViewController(session: session), animated: false)
            case "team", "addPeople":
                navigation.pushViewController(TeamsViewController(session: session), animated: false)
                let team = TeamViewController(session: session, team: design)
                navigation.pushViewController(team, animated: false)
                if open == "addPeople" {
                    try? await Task.sleep(for: .seconds(1.5))
                    team.tapRow("team-add-people")
                }
            case "invites", "grant":
                navigation.pushViewController(members, animated: false)
                try? await Task.sleep(for: .seconds(1))
                members.openInvites()
                if open == "grant" {
                    try? await Task.sleep(for: .seconds(1.5))
                    ((members.presentedViewController as? UINavigationController)?.topViewController as? InvitesViewController)?.tapRow("invites-joins-as")
                }
            default: break
            }
            if let index = arguments.firstIndex(of: "-snapshot"), arguments.indices.contains(index + 1) {
                try? await Task.sleep(for: .seconds(3))
                snapshot(window, name: arguments[index + 1])
            }
        } catch {
            print("MEMBERS error: \(error)")
        }
    }

    /// A Gen UI card on a Happy Cloud server with a version that names no
    /// agent, whose taps run as a conversation's do: "Open billing" and a
    /// row run `billing`; "Open billing with a field" carries a field the
    /// action doesn't have, so it is drawn disabled.
    private static func billingCard(session: Session, window: UIWindow) -> UIViewController {
        let json = #"""
        {"genuiRender":1,"compiler":"harness","fallback":"Billing","root":"card","elements":{
         "card":{"type":"box","props":{"role":"plain","direction":"column","gap":"items"},"children":["billing","billing-with-field","press-billing"]},
         "billing":{"type":"button","props":{"label":"Open billing","action":{"type":"billing"},"variant":"primary"}},
         "billing-with-field":{"type":"button","props":{"label":"Open billing with a field","action":{"type":"billing","x":1},"variant":"secondary"}},
         "press-billing":{"type":"press","props":{"action":{"type":"billing"},"role":"item"},"children":["press-billing.text"]},
         "press-billing.text":{"type":"text","props":{"spans":[{"text":"A row that opens billing"}],"role":"item"}}}}
        """#
        let controller = UIViewController()
        controller.title = "Card"
        controller.view.backgroundColor = UIColor(Palette.surface)
        guard let document = GenUIRenderDocument.parse(Data(json.utf8)) else { return controller }
        let block = GenUIBlockView()
        block.interaction.onAction = { [weak controller] _, action in
            guard let controller else { return }
            GenUIActionRunner.run(action, session: session, from: controller)
        }
        controller.view.addSubview(block)
        let width = window.bounds.width - 2 * MessageLayout.Metrics.marginH
        // Below a navigation bar, where there is one.
        block.onHeight = { [weak block] height in
            block?.frame = CGRect(x: MessageLayout.Metrics.marginH, y: 140, width: width, height: height)
        }
        let host = GenUIHost(server: .cluster, origin: false, secretActions: false, plugins: false)
        block.load(document, width: width, traits: GenUITraits(text: nil, displayScale: window.traitCollection.displayScale), files: nil,
                   runs: GenUIRuns(host: host, sends: false))
        return controller
    }

    private func snapshot(_ window: UIWindow, name: String) {
        guard let scene = window.windowScene else { return }
        let format = UIGraphicsImageRendererFormat()
        format.scale = window.screen.scale
        let image = UIGraphicsImageRenderer(bounds: window.bounds, format: format).image { _ in
            for each in scene.windows where !each.isHidden {
                each.drawHierarchy(in: each.frame, afterScreenUpdates: true)
            }
        }
        let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0].appendingPathComponent("members")
        try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try? image.pngData()?.write(to: directory.appendingPathComponent(name + ".png"))
    }
}
#endif
