#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation

/// `-places`: a server with a handbook, memory and a few vaults, as
/// happy-cluster answers `/v0/handbook`, `/v0/memory` and a vault's items,
/// for the Handbook, Memory and Files pages' screenshots.
enum ClusterTeamPlaces {
    static let served = ProcessInfo.processInfo.arguments.contains("-places")

    /// The answer to a GET of `path`, or nil for one this doesn't serve.
    static func answer(_ path: String) -> String? {
        let route = path.split(separator: "?").first.map(String.init) ?? path
        switch route {
        case "/v0/handbook": return text(handbook)
        case let route where route.hasPrefix("/v0/handbook/"):
            let id = String(route.dropFirst("/v0/handbook/".count))
            guard let item = items.first(where: { $0["id"] as? String == id }) else { return nil }
            return text(["item": item, "markdown": pages[id] ?? "# \(item["title"] ?? "")\n", "revision": item["applied"] is NSNull ? NSNull() : 3, "seq": 4])
        case "/v0/memory/graph": return text(graph)
        case let route where route.hasPrefix("/v0/memory/entities/"):
            return entity(String(route.dropFirst("/v0/memory/entities/".count))).map(text)
        case let route where route.hasPrefix("/v0/vaults/") && route.hasSuffix("/items"):
            let vault = route.dropFirst("/v0/vaults/".count).split(separator: "/").first.map(String.init) ?? ""
            let parent = path.components(separatedBy: "parentId=").dropFirst().first?.components(separatedBy: "&").first
            return text(["items": vaultItems(vault, parent: parent), "nextPageCursor": NSNull()])
        default: return nil
        }
    }

    /// The Files page's vaults beside the harness's own.
    static let vaults = #",{"id":"design","name":"Design","access":"read"},{"id":"policy","name":"Policy","access":"read","policyVault":true}"#

    private static func text(_ value: Any) -> String {
        String(decoding: (try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])) ?? Data("{}".utf8), as: UTF8.self)
    }

    // MARK: Handbook

    private static var folders: [[String: Any]] {
        [
            ["id": "rel", "parentId": NSNull(), "name": "Releasing", "icon": NSNull(), "order": "b", "private": false],
            ["id": "rel-ios", "parentId": "rel", "name": "iOS", "icon": NSNull(), "order": "c", "private": false],
            ["id": "eng", "parentId": NSNull(), "name": "Engineering", "icon": NSNull(), "order": "a", "private": false],
            ["id": "mine", "parentId": NSNull(), "name": "Private", "icon": "lock", "order": "0", "private": true],
        ]
    }

    private static func item(_ id: String, _ folder: String?, _ title: String, _ description: String, order: String, always: Bool = false,
                             security: Bool = false, pending: Bool = false, error: [String: Any]? = nil, applied: Bool = true, isPrivate: Bool = false) -> [String: Any] {
        ["id": id, "folderId": folder ?? NSNull(), "title": title, "description": description, "alwaysInContext": always, "security": security,
         "order": order, "private": isPrivate, "draftSeq": 4, "pending": pending, "pendingUserIds": [], "pendingAgentIds": [], "publishError": error ?? NSNull(),
         "applied": applied ? ["revision": 3, "appliedAt": 1_766_000_000_000] as [String: Any] : NSNull(), "removedAt": NSNull(),
         "updatedAt": 1_766_000_000_000]
    }

    private static var items: [[String: Any]] {
        [
            item("core", nil, "Core rules", "Don’t open pull requests or issues unless someone asks.", order: "a", always: true),
            item("talk", nil, "Talking to users", "Where users reach us, and how agents read those conversations through official APIs.", order: "b", always: true, pending: true,
                 error: ["code": "handbook_budget", "bytes": 70_120, "limit": 65_536]),
            item("macs", "eng", "Computers", "Macs only for iOS, core for Rust. Clean up and detach when you are done.", order: "a", always: true),
            item("policies", "eng", "Policies", "The engine denies by default; every server gets default allow policies.", order: "b", security: true),
            item("prompt", "eng", "The prompt map", "How Happy Cluster assembles an agent’s context.", order: "c"),
            item("ship", "rel", "Releasing & deploying", "What we ship, in priority order, and how each product is released.", order: "a"),
            item("mobile", "rel-ios", "Releasing Happy iOS & Android", "Secrets, Macs, version numbers, signed exports and store uploads.", order: "a"),
            item("gke", "rel", "Deploying to GKE", "Build approval, set-image.sh and verification.", order: "b", security: true, pending: true),
            item("draft", "mine", "Interview questions", "Questions I ask every candidate.", order: "a", isPrivate: true),
        ]
    }

    private static var handbook: [String: Any] {
        [
            "folders": folders, "items": items, "access": ["edit": true, "organize": false, "apply": true, "security": false],
        ]
    }

    private static let pages: [String: String] = [
        "macs": """
        # Computers: Macs only for mobile, core for Rust

        Use the Mac minis **only** for mobile work: iOS and Android builds, iOS simulators and Android emulators. Do everything else on Linux.

        ## When you are done on a Mac

        1. **Stop** every process you started there.
        2. **Delete every simulator and emulator you created.**
        3. **Delete every build nobody will reuse.**
        4. **Detach.**

        | Computer | For |
        | --- | --- |
        | core | Rust work |
        | joy | everything else |
        """,
        "talk": """
        # Talking to users

        Users reach us on **Discord**, and more places are coming. Agents read those conversations through official APIs only.

        - Answer within a day.
        - Never share another user’s message.
        """,
    ]

    // MARK: Memory

    private static func entity(_ id: String, _ name: String, _ classId: String?, _ type: String?, base: String? = nil) -> [String: Any] {
        ["id": id, "baseType": base ?? NSNull(), "baseId": NSNull(), "classes": classId.map { [$0] } ?? [], "types": type.map { [$0] } ?? [],
         "name": name, "createdAt": 1_765_000_000_000, "updatedAt": 1_766_000_000_000, "disabled": false]
    }

    private static let people = ["Ada Lovelace", "Grace Hopper", "Alan Turing", "Margaret Hamilton", "Linus Torvalds", "Barbara Liskov",
                                 "Ken Thompson", "Radia Perlman", "Dennis Ritchie", "Frances Allen", "John Backus", "Katherine Johnson"]
    private static let companies = ["Acme Robotics", "Globex", "Initech", "Umbrella Labs", "Stark Industries"]
    private static let decisions = ["Ship native iOS", "Macs only for mobile", "Default-deny policies", "Release from main"]
    private static let projects = ["Happy Cloud", "Desktop app", "Mobile apps"]

    private static func slug(_ name: String) -> String { name.lowercased().replacingOccurrences(of: " ", with: "-") }

    private static var entities: [[String: Any]] {
        var out: [[String: Any]] = [
            entity("c-person", "Person", nil, nil, base: "class"), entity("c-company", "Company", nil, nil, base: "class"),
            entity("c-decision", "Decision", nil, nil, base: "class"), entity("c-project", "Project", nil, nil, base: "class"),
            entity("c-user", "User", nil, nil, base: "class"), entity("c-session", "Session", nil, nil, base: "class"),
        ]
        out += people.map { entity(slug($0), $0, "c-person", "Person") }
        out += companies.map { entity(slug($0), $0, "c-company", "Company") }
        out += decisions.map { entity(slug($0), $0, "c-decision", "Decision") }
        out += projects.map { entity(slug($0), $0, "c-project", "Project") }
        out += ["Steve", "Olga"].map { entity("u-\(slug($0))", $0, "c-user", "User", base: "user") }
        out += ["Release planning", "Memory page", "iOS tabs"].map { entity("s-\(slug($0))", $0, "c-session", "Session", base: "session") }
        return out
    }

    private static func field(_ id: String, _ name: String, _ type: String = "text", many: Bool = false) -> [String: Any] {
        ["predicateId": id, "name": name, "valueType": type, "cardinality": many ? "many" : "one", "required": false, "description": ""]
    }

    private static var classes: [[String: Any]] {
        [
            ["id": "c-person", "name": "Person", "description": "Someone we know.", "builtIn": false, "disabled": false,
             "fields": [field("core:name", "core/name"), field("p-email", "crm/email"), field("p-role", "org/role"), field("p-works", "org/works_at", "entity"),
                        field("p-since", "crm/since", "timestamp")]],
            ["id": "c-company", "name": "Company", "description": "", "builtIn": false, "disabled": false,
             "fields": [field("p-domain", "crm/domain"), field("p-size", "crm/team_size_estimate", "number"), field("p-industry", "crm/industry")]],
            ["id": "c-decision", "name": "Decision", "description": "", "builtIn": false, "disabled": false,
             "fields": [field("p-reason", "core/reason"), field("p-about", "core/about", "entity", many: true)]],
            ["id": "c-project", "name": "Project", "description": "", "builtIn": false, "disabled": false,
             "fields": [field("p-owner", "org/owner", "entity"), field("p-status", "org/status")]],
            ["id": "c-user", "name": "User", "description": "", "builtIn": true, "disabled": false, "fields": []],
            ["id": "c-session", "name": "Session", "description": "", "builtIn": true, "disabled": false, "fields": []],
        ]
    }

    private static func predicate(_ id: String, _ name: String, _ type: String = "text", label: String? = nil) -> [String: Any] {
        ["id": id, "name": name, "valueType": type, "cardinality": "one", "description": "", "builtIn": false,
         "ui": label.map { ["label": $0] } ?? NSNull(), "fields": []]
    }

    private static var predicates: [[String: Any]] {
        [
            predicate("p-email", "crm/email", label: "Email"), predicate("p-role", "org/role"), predicate("p-works", "org/works_at", "entity"),
            predicate("p-since", "crm/since", "timestamp", label: "Known since"), predicate("p-domain", "crm/domain"),
            predicate("p-size", "crm/team_size_estimate", "number", label: "Team size"), predicate("p-industry", "crm/industry"),
            predicate("p-reason", "core/reason"), predicate("p-about", "core/about", "entity"), predicate("p-owner", "org/owner", "entity"),
            predicate("p-status", "org/status"),
        ]
    }

    private static let roles = ["CTO", "Engineer", "Researcher", "Founder", "Designer", "Advisor"]
    private static let industries = ["Robotics", "Software", "Consulting", "Biotech", "Manufacturing"]

    private static var assertions: [[String: Any]] {
        var out: [[String: Any]] = []
        var next = 0
        func say(_ subject: String, _ predicate: String, value: Any? = nil, object: String? = nil, kind: String = "agent") {
            next += 1
            out.append(["id": "a\(next)", "subjectId": subject, "predicateId": predicate, "value": value ?? NSNull(), "objectId": object ?? NSNull(),
                        "source": ["kind": kind, "id": kind == "agent" ? "agent-1" : "steve"], "evidence": "From the onboarding call.",
                        "assertedAt": 1_766_000_000_000 - Double(next) * 3_600_000, "retractedAt": NSNull()])
        }
        for (index, person) in people.enumerated() {
            let id = slug(person)
            if index % 3 != 2 { say(id, "p-email", value: "\(id.split(separator: "-").first ?? "")@\(slug(companies[index % companies.count])).test") }
            say(id, "p-role", value: roles[index % roles.count])
            say(id, "p-works", object: slug(companies[index % companies.count]))
            if index % 2 == 0 { say(id, "p-since", value: 1_760_000_000_000 + Double(index) * 86_400_000) }
        }
        for (index, company) in companies.enumerated() {
            say(slug(company), "p-domain", value: "\(slug(company)).test")
            say(slug(company), "p-size", value: [12, 240, 48, 1800, 6][index])
            say(slug(company), "p-industry", value: industries[index])
        }
        for (index, decision) in decisions.enumerated() {
            say(slug(decision), "p-reason", value: "Agreed in review.")
            say(slug(decision), "p-about", object: slug(projects[index % projects.count]))
        }
        for (index, project) in projects.enumerated() {
            say(slug(project), "p-owner", object: index == 0 ? "u-steve" : "u-olga", kind: "user")
            say(slug(project), "p-status", value: ["Shipping", "Beta", "Planning"][index], kind: "user")
        }
        say("s-ios-tabs", "core:about", object: "mobile-apps", kind: "system")
        say("s-memory-page", "core:about", object: "desktop-app", kind: "system")
        return out
    }

    private static var graph: [String: Any] {
        [
            "entities": entities, "classes": classes, "predicates": predicates, "assertions": assertions, "linkFields": [], "truncated": false,
        ]
    }

    /// One entity's page: what is said of it and what names it, and its card.
    private static func entity(_ id: String) -> [String: Any]? {
        guard let found = entities.first(where: { $0["id"] as? String == id }) else { return nil }
        let own = assertions.filter { $0["subjectId"] as? String == id }
        var history = own
        // One older value, since retracted, for the history.
        if let first = own.first, first["value"] is String {
            var old = first
            old["id"] = "old-\(id)"
            old["value"] = "old@example.test"
            old["source"] = ["kind": "user", "id": "olga"]
            old["assertedAt"] = 1_760_000_000_000
            old["retractedAt"] = 1_765_500_000_000
            history.append(old)
        }
        let incoming = assertions.filter { $0["objectId"] as? String == id }
        let names = Dictionary(entities.map { ($0["id"] as? String ?? "", $0["name"] as? String ?? "") }, uniquingKeysWith: { first, _ in first })
        let labels = Dictionary(predicates.map { ($0["id"] as? String ?? "", ($0["ui"] as? [String: String])?["label"] ?? Self.words($0["name"] as? String ?? "")) },
                                uniquingKeysWith: { first, _ in first })
        let pairs: [(String, String)] = own.map { assertion in
            let key = labels[assertion["predicateId"] as? String ?? ""] ?? Self.words(assertion["predicateId"] as? String ?? "")
            if let object = assertion["objectId"] as? String { return (key, names[object] ?? object) }
            if assertion["predicateId"] as? String == "p-since", let ms = assertion["value"] as? Double {
                return (key, DateFormatter.localizedString(from: Date(timeIntervalSince1970: ms / 1000), dateStyle: .medium, timeStyle: .none))
            }
            return (key, "\(assertion["value"] ?? "")")
        }
        let related = entities.filter { candidate in
            let other = candidate["id"] as? String ?? ""
            return own.contains { $0["objectId"] as? String == other } || incoming.contains { $0["subjectId"] as? String == other }
        }
        return ["entity": found, "assertions": history, "incoming": incoming, "related": related, "predicates": predicates, "linkFields": [],
                "ui": card(title: found["name"] as? String ?? id, kind: (found["types"] as? [String])?.first ?? "", pairs: pairs)]
    }

    private static func words(_ name: String) -> String {
        let bare = name.split(separator: "/").last.map(String.init) ?? name
        let spaced = bare.replacingOccurrences(of: "_", with: " ")
        return spaced.prefix(1).uppercased() + spaced.dropFirst()
    }

    /// The entity's card as the Gen UI compiler lays one out: a title over
    /// its class, then a pair per value.
    private static func card(title: String, kind: String, pairs: [(String, String)]) -> [String: Any] {
        var elements: [String: Any] = [
            "card": ["type": "box", "props": ["role": "card", "gap": "blocks"], "children": ["card.header"] + (pairs.isEmpty ? [] : ["keyvalue"])],
            "card.header": ["type": "box", "props": ["role": "header", "direction": "row", "gap": "inline", "align": "start", "justify": "between"],
                            "children": ["card.heading"]],
            "card.heading": ["type": "box", "props": ["gap": "tight", "grow": true], "children": ["card.title", "card.subtitle"]],
            "card.title": ["type": "text", "props": ["spans": [["text": title]], "role": "title"]],
            "card.subtitle": ["type": "text", "props": ["spans": [["text": kind]], "role": "caption"]],
            "keyvalue": ["type": "box", "props": ["gap": "items", "divide": "full", "leading": "none"],
                         "children": pairs.indices.map { "keyvalue.\($0)" }],
        ]
        for (index, pair) in pairs.enumerated() {
            let key = "keyvalue.\(index)"
            elements[key] = ["type": "box", "props": ["role": "item", "direction": "row", "gap": "inline", "align": "baseline", "leading": "none"],
                             "children": ["\(key).texts", "\(key).value"]]
            elements["\(key).texts"] = ["type": "box", "props": ["grow": true], "children": ["\(key).label"]]
            elements["\(key).label"] = ["type": "text", "props": ["spans": [["text": pair.0]], "role": "label"]]
            elements["\(key).value"] = ["type": "text", "props": ["spans": [["text": pair.1]], "role": "body", "align": "end", "fixed": true]]
        }
        return ["genuiRender": 1, "compiler": "1.0.0", "fallback": title, "root": "card", "elements": elements]
    }

    // MARK: Vaults

    private static func vaultItem(_ vault: String, _ id: String, _ name: String, folder: Bool, parent: String?, size: Int = 0, type: String? = nil) -> [String: Any] {
        ["id": id, "vaultId": vault, "parentId": parent ?? NSNull(), "name": name, "kind": folder ? "folder" : "file",
         "latestVersion": folder ? NSNull() : 1, "size": folder ? NSNull() : size, "sha256": NSNull(), "mediaType": type ?? NSNull(), "artifact": NSNull(),
         "createdAt": 1_765_000_000_000, "createdBy": ["userId": "steve", "agentId": NSNull()], "updatedAt": 1_766_000_000_000,
         "updatedBy": ["userId": "steve", "agentId": NSNull()], "deletedAt": NSNull(), "version": "v-\(id)"]
    }

    private static func vaultItems(_ vault: String, parent: String?) -> [[String: Any]] {
        switch (vault, parent) {
        case ("design", nil):
            return [vaultItem(vault, "brand", "Brand", folder: true, parent: nil), vaultItem(vault, "screens", "Screens", folder: true, parent: nil),
                    vaultItem(vault, "guide", "Style guide.md", folder: false, parent: nil, size: 4_812, type: "text/markdown"),
                    vaultItem(vault, "palette", "Palette.json", folder: false, parent: nil, size: 912, type: "application/json")]
        case ("design", "brand"?):
            return [vaultItem(vault, "logo", "Logo.svg", folder: false, parent: "brand", size: 2_048, type: "image/svg+xml")]
        case ("files", nil):
            return [vaultItem(vault, "launch", "Launch", folder: true, parent: nil), vaultItem(vault, "research", "Research", folder: true, parent: nil),
                    vaultItem(vault, "notes", "Meeting notes.md", folder: false, parent: nil, size: 7_340, type: "text/markdown"),
                    vaultItem(vault, "plan", "Q1 plan.pdf", folder: false, parent: nil, size: 482_113, type: "application/pdf"),
                    vaultItem(vault, "budget", "Budget.csv", folder: false, parent: nil, size: 3_120, type: "text/csv")]
        case ("policy", nil):
            return [vaultItem(vault, "instructions", "Instructions.md", folder: false, parent: nil, size: 1_204, type: "text/markdown")]
        default:
            return []
        }
    }
}
#endif
