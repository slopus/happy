#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
@testable import HappyCore
@testable import HappyUI
import HappyWire

/// `-peopleshares`: folders and private documents shared with people on
/// `ClusterServer` (`capabilities.sharePeople`, `privateDocumentShares`,
/// `sidebarFolderShares`). With `-sidebar -folders`, "Mobile launch" stands
/// for Steve, Ann and Ben; with `-serverdocuments`, "Launch plan" is private
/// and shared with Ann and Chloe. Shares and removals are kept and told.
/// `-oldserver`: one from before both, which shares folders alone; asking it
/// for the routes it lacks ends the app.
/// `-theirs`: "Launch plan" is Ann's, shared with the reader.
/// `-open hold -holdrow <row> -holdpick Share…` opens a row's sheet;
/// `-open document:docplan -panel share` the document's.
enum ClusterPeopleShares {
    static let served = ProcessInfo.processInfo.arguments.contains("-peopleshares")
    static let theirs = ProcessInfo.processInfo.arguments.contains("-theirs")
    static let old = ProcessInfo.processInfo.arguments.contains("-oldserver")
    static let capabilities = [#""shares":true"#, #""sidebarFolderShares":true"#] + (old ? [] : [#""sharePeople":true"#, #""privateDocumentShares":true"#])

    private static let names = [
        ("steve", "Steve"), ("ann", "Ann Lee"), ("ben", "Ben Ortiz"), ("chloe", "Chloe Park"), ("dev", "Dev Patel"), ("eli", "Eli Novak"),
        ("fatima", "Fatima Khan"), ("gus", "Gus Berg"), ("hana", "Hana Ito"),
    ]
    nonisolated(unsafe) private(set) static var people: [String: [String]] = [
        "folder:mobile": ["steve", "ann", "ben"],
        "task:task-docplan": theirs ? ["steve", "chloe"] : ["ann", "chloe"],
    ]

    static func answer(_ method: String, _ path: String, sent: JSONValue?) async -> (response: HTTP1Response, events: [(type: String, payload: String)])? {
        guard served else { return nil }
        func ok(_ value: JSONValue, _ status: Int = 200) -> HTTP1Response {
            HTTP1Response(status: status, headers: ["content-type": "application/json"], body: (try? JSONEncoder().encode(value)) ?? Data())
        }
        func list(_ ids: [String]) -> JSONValue { .array(ids.map(JSONValue.string)) }
        func events(_ item: String) async -> [(type: String, payload: String)] {
            guard item.hasPrefix("task:task-") else { return [] }
            return await ClusterServerDocuments.shared.sharedNow(String(item.dropFirst("task:task-".count)))
        }
        let route = path.split(separator: "?").first.map(String.init) ?? path
        if old, route == "/v0/shares/people" || (route == "/v0/shares" && sent?["item"]?.stringValue?.hasPrefix("task:") == true) {
            fatalError("An older server has no \(method) \(route)")
        }
        switch (method, route) {
        case ("GET", "/v0/members"):
            return (ok(.object(["members": .array(names.map { .object(["accountId": .string($0.0), "userId": .string($0.0), "name": .string($0.1), "owner": .bool($0.0 == "steve"), "teams": .array([])]) })])), [])
        case ("GET", "/v0/shares/people"):
            guard let item = URLComponents(string: path)?.queryItems?.first(where: { $0.name == "item" })?.value else { return (ok(.object([:]), 400), []) }
            let document = item.hasPrefix("task:")
            return (ok(.object([
                "item": .string(item), "ownerUserId": .string(document && theirs ? "ann" : "steve"), "canShare": .bool(!(document && theirs)), "canRemove": .bool(document && !theirs),
                "people": .array((people[item] ?? []).map { .object(["userId": .string($0), "sharedAt": .number(1_798_000_000_000), "byUserId": .string("steve")]) }),
            ])), [])
        case ("POST", "/v0/shares"):
            guard let item = sent?["item"]?.stringValue, let ids = sent?["userIds"]?.arrayValue?.compactMap(\.stringValue) else { return (ok(.object([:]), 400), []) }
            people[item, default: []] += ids.filter { people[item]?.contains($0) != true }
            return (ok(.object(["item": .string(item), "shared": list(ids), "granted": list(ids)])), await events(item))
        case ("DELETE", "/v0/shares/people"):
            guard let item = sent?["item"]?.stringValue, let id = sent?["userId"]?.stringValue, item.hasPrefix("task:") else { return (ok(.object([:]), 400), []) }
            people[item]?.removeAll { $0 == id }
            return (ok(.object(["item": .string(item), "removed": .bool(true)])), await events(item))
        default: return nil
        }
    }
}
#endif
