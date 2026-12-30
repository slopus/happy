#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
import HappyCore
import HappyWire

/// A Happy Cloud server's quests on `ClusterServer` (`-quests`):
/// the `quests` flag on in `GET /v0/config`, and three quests, one in
/// a picture, one in an emoji and one with none and no owner, as happy-cluster lists
/// them. `-open quests` opens the Quests page (`-questsnone`: there are
/// none; `-questsfail`: the list can't be read), `-open quest:<id>` one's
/// screen. Search is served (`POST
/// /v0/search`): the quests whose names hold the query, as `quest`
/// results; `-find <query>` types it into home's search. With `-open
/// quest:<id> -edit`, its owner's Edit opens the picker.
enum ClusterQuests {
    static let served = ProcessInfo.processInfo.arguments.contains("-quests")
    /// `-questlate`: the first list is read before the agent's new
    /// quest (`qstrelaunch`) is in it, while the sidebar already places it.
    static let late = ProcessInfo.processInfo.arguments.contains("-questlate")
    nonisolated(unsafe) static var listsRead = 0
    static let now = 1_798_000_000_000.0

    static var quests: String {
        #"""
        {"quests":[
          {"id":"qstrelaunch","name":"Website relaunch","avatar":{"kind":"image","thumbhash":"\#(ClusterServer.cardImage.thumbhash)","source":"user"},"ownerUserId":"steve","creatorAgentId":"cos-agent","createdAt":\#(now),"updatedAt":\#(now),"version":1},
          {"id":"qstlaunch","name":"Q1 launch","avatar":{"kind":"emoji","emoji":"🚀"},"ownerUserId":"olga","creatorAgentId":null,"createdAt":\#(now - 60_000),"updatedAt":\#(now - 60_000),"version":1},
          {"id":"qsthiring","name":"Hiring","avatar":null,"ownerUserId":null,"taskId":"tskhiring","agentId":"qsthiring","private":false,"taskVersion":"1","creatorAgentId":null,"createdAt":\#(now - 120_000),"updatedAt":\#(now - 120_000),"version":1}]}
        """#
    }

    static func answer(_ method: String, _ path: String, sent: JSONValue? = nil) -> HTTP1Response? {
        guard served else { return nil }
        func ok(_ text: String) -> HTTP1Response { HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: Data(text.utf8)) }
        if method == "POST", path == "/v0/search" {
            let asked = sent?["q"]?.stringValue?.lowercased() ?? ""
            let all = (try? JSONValue.decode(Data(quests.utf8)))?["quests"]?.arrayValue ?? []
            let found = all.filter { !asked.isEmpty && ($0["name"]?.stringValue?.lowercased().contains(asked) ?? false) }.enumerated().map { index, quest -> JSONValue in
                .object(["type": .string("quest"), "key": .string("quest:" + (quest["id"]?.stringValue ?? "")), "rank": .number(Double(index + 1)),
                         "questId": quest["id"] ?? .null, "id": quest["id"] ?? .null, "name": quest["name"] ?? .null, "avatar": quest["avatar"] ?? .null,
                         "ownerUserId": quest["ownerUserId"] ?? .null, "match": .string("name")])
            }
            guard let body = try? JSONEncoder().encode(JSONValue.object(["results": .array(found), "truncated": .bool(false), "partial": .bool(false)])) else { return nil }
            return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: body)
        }
        // A rename or an icon set, as the server takes them: the quest as it was.
        if method == "PATCH" || method == "PUT" || method == "DELETE", path.hasPrefix("/v0/quests/") {
            let id = path.split(separator: "/").dropFirst(2).first.map(String.init) ?? ""
            return answer("GET", "/v0/quests/" + id)
        }
        guard method == "GET" else { return nil }
        let path = path.split(separator: "?").first.map(String.init) ?? path
        switch path {
        case "/v0/config": return ok(#"{"config":{},"featureFlags":["quests"]}"#)
        case "/v0/quests":
            let given = ProcessInfo.processInfo.arguments
            if given.contains("-questsnone") { return ok(#"{"quests":[]}"#) }
            if given.contains("-questsfail") { return HTTP1Response(status: 500, headers: ["content-type": "application/json"], body: Data(#"{"error":"internal"}"#.utf8)) }
            listsRead += 1
            guard late, listsRead == 1, let value = try? JSONValue.decode(Data(quests.utf8)),
                  let body = try? JSONEncoder().encode(JSONValue.object(["quests": .array((value["quests"]?.arrayValue ?? []).filter { $0["id"]?.stringValue != "qstrelaunch" })])) else { return ok(quests) }
            return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: body)
        case "/v0/quests/qstrelaunch/avatar": return HTTP1Response(status: 200, headers: ["content-type": "image/png"], body: ClusterServer.cardImage.png)
        default:
            guard path.hasPrefix("/v0/quests/"), let value = try? JSONValue.decode(Data(quests.utf8)),
                  let quest = value["quests"]?.arrayValue?.first(where: { "/v0/quests/" + ($0["id"]?.stringValue ?? "") == path }),
                  let body = try? JSONEncoder().encode(JSONValue.object(["quest": quest])) else { return nil }
            return HTTP1Response(status: 200, headers: ["content-type": "application/json"], body: body)
        }
    }
}
#endif
