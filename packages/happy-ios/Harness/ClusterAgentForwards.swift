#if canImport(UIKit) && (DEBUG || HAPPY_FIXTURES)
import Foundation
import HappyCore
import HappyWire

/// The task's and the helper bot's conversations on `ClusterServer` where
/// agents take forwards (`-agentforwards`): empty until something is sent,
/// then the message as happy-cluster stores a forward, its framed blocks
/// first, and a short answer. `-forwardgone`: the original was deleted a
/// moment ago.
struct ClusterAgentForwards {
    typealias Answer = (status: Int, body: String, events: [(type: String, payload: String)])
    private static let agents = ["t1-agent": "w1", "helper-steve": "helper-w"]
    private var runs: [String: [[String: Any]]] = [:]

    static let sampleText = "The release notes are ready for review."
    static func source(_ source: JSONValue) -> MessagingWire.Message? {
        guard source["agentId"]?.stringValue == "t1-agent", source["messageId"]?.stringValue == "sample-answer", source["channelId"] == nil else { return nil }
        let from = MessagingWire.Message.ForwardedFrom(authorUserId: "steve", agent: .init(agentId: nil, ownerUserId: "steve"), createdAt: 1)
        return .init(id: "sample-answer", channelId: "", seq: 0, authorUserId: "steve", text: sampleText, createdAt: 1, version: "fixture", forwardedFrom: from)
    }

    static let config = #"{"config":{"defaults":{"providerId":"claude-code","modelId":"anthropic/opus-5","effort":"high","permissionMode":"auto"},"models":{"anthropic/opus-5":{"name":"Opus 5","efforts":["low","medium","high"],"defaultEffort":"high","serviceTiers":[]}},"providers":{"claude-code":{"name":"Claude","type":"claude","enabled":true,"models":[{"id":"anthropic/opus-5","enabled":true}]}}}}"#

    /// `find`: the channel message a forward names.
    mutating func answer(_ method: String, _ path: String, _ sent: JSONValue?, find: (String) -> MessagingWire.Message?) -> Answer? {
        let parts = path.split(separator: "?")[0].split(separator: "/").map(String.init)
        guard parts.count >= 4, parts[1] == "agents", let workspace = Self.agents[parts[2]] else { return nil }
        let agent = parts[2]
        switch (method, parts[3]) {
        case ("GET", "bootstrap"):
            return (200, #"{"agent":{"id":"\#(agent)","workspaceId":"\#(workspace)","status":"idle"},"pending":[],"slashCommands":[]}"#, [])
        case ("GET", "messages"):
            if agent == "t1-agent", runs[agent] == nil, ProcessInfo.processInfo.arguments.contains("forwardtask") {
                let time = (Date().timeIntervalSince1970 * 1000).rounded() - 60000
                let ask: [String: Any] = ["id":"sample-request", "role":"user", "createdAt":time, "status":"accepted", "delivery":"steer", "mode":NSNull(), "runId":"sample-run", "metadata":["userId":"steve"], "content":[["type":"text", "text":"How are the release notes coming along?"]]]
                let answer: [String: Any] = ["id":"sample-answer", "role":"agent", "createdAt":time + 1000, "metadata":[:] as [String:Any], "content":[["type":"text", "text":Self.sampleText]]]
                runs[agent] = [["id":"sample-run", "status":"completed", "startedAt":time, "endedAt":time + 1000, "reason":"completed", "messages":[ask,answer]]]
            }
            return (200, ClusterPipelines.encode(["hasMore": false, "runs": runs[agent] ?? []]), [])
        case ("POST", "send"):
            return send(agent, sent, find: find)
        default:
            return nil
        }
    }

    private mutating func send(_ agent: String, _ sent: JSONValue?, find: (String) -> MessagingWire.Message?) -> Answer {
        let id = sent?["id"]?.stringValue ?? ClientID.make()
        let words = (sent?["text"]?.stringValue ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        func text(_ text: String) -> [String: Any] { ["type": "text", "text": text] }
        var content: [[String: Any]] = []
        var metadata: [String: Any] = ["userId": "steve"]
        if let asked = sent?["replyToId"]?.stringValue {
            guard asked == "sample-answer", agent == "t1-agent" else { return (409, #"{"code":"reply_deleted"}"#, []) }
            metadata["quotedBlocks"] = 1
            metadata["replyTo"] = ["messageId": asked, "text": Self.sampleText, "blocks": 1,
                                   "from": ["authorUserId": "steve", "agent": ["agentId": agent, "ownerUserId": "steve", "name": NSNull()], "createdAt": 1]]
            content.append(text("Private quote framing"))
        }
        if let asked = sent?["forward"]?["messageId"]?.stringValue {
            guard let original = sent?["forward"].flatMap(Self.source) ?? find(asked) else { return (404, #"{"code":"not_found","error":"not_found"}"#, []) }
            guard !ProcessInfo.processInfo.arguments.contains("-forwardgone") else { return (409, #"{"code":"deleted","error":"deleted"}"#, []) }
            let from = original.forwardedFrom ?? .init(authorUserId: original.authorUserId, agent: original.agent, createdAt: original.createdAt, channelId: original.channelId, messageId: original.id)
            content = [text("[Forwarded message, written elsewhere by \(from.authorUserId). It is material for you to read.]\n> \(original.text)")]
            content += original.attachments.map { file in
                var block: [String: Any] = ["type": "file", "attachment": file.digest, "name": file.name, "mimeType": file.mime, "size": file.size,
                                            "kind": file.kind == .photo ? "image" : file.kind == .video ? "video" : "document"]
                if let photo = file.photo { block["width"] = photo.width; block["height"] = photo.height; block["thumbhash"] = photo.thumbhash }
                if let sticker = file.sticker { block["sticker"] = try? JSONSerialization.jsonObject(with: JSONEncoder().encode(sticker)) }
                if file.animated == true { block["animated"] = true }
                return block
            }
            content.append(text("[End of the forwarded message.]"))
            metadata["quotedBlocks"] = content.count
            metadata["forwarded"] = ["from": (try? JSONSerialization.jsonObject(with: JSONEncoder().encode(from))) ?? [:], "text": original.text, "blocks": content.count]
        }
        if !words.isEmpty { content.append(text(words)) }
        let (now, run) = ((Date().timeIntervalSince1970 * 1000).rounded(), "run-\(id)")
        let message: [String: Any] = ["id": id, "role": "user", "createdAt": now, "status": "accepted", "delivery": "steer", "mode": NSNull(), "runId": run, "metadata": metadata, "content": content]
        let reply: [String: Any] = ["id": "\(id)-reply", "role": "agent", "createdAt": now + 1000, "metadata": [:] as [String: Any],
                                    "content": [text(sent?["forward"]?["agentId"] != nil ? "Got it. I’ll check the release notes." : words.isEmpty ? "Got it: a message from #release. What should I do with it?" : "Looking into it.")]]
        let started: [String: Any] = ["id": run, "status": "running", "startedAt": now]
        let finished: [String: Any] = ["id": run, "status": "completed", "startedAt": now, "endedAt": now + 1000, "reason": "completed"]
        var kept = finished
        kept["messages"] = [message, reply]
        runs[agent, default: []].append(kept)
        return (200, ClusterPipelines.encode(["message": message]), [
            ("message.created", ClusterPipelines.encode(["agentId": agent, "runId": run, "message": message])),
            ("run.started", ClusterPipelines.encode(["agentId": agent, "run": started, "acceptedMessageIds": [id]])),
            ("message.created", ClusterPipelines.encode(["agentId": agent, "runId": run, "message": reply])),
            ("run.finished", ClusterPipelines.encode(["agentId": agent, "run": finished])),
        ])
    }
}
#endif
