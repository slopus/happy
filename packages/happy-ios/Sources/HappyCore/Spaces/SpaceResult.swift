import Foundation
import HappyWire

/// A durable display summary from a completed Happy tool. Never take app
/// files, sharing controls, or the viewer’s own access from a transcript.
public struct SpaceResult: Sendable, Equatable {
    public let id: String
    public let title: String?
    public let version: Int?
    public let preview: Bool
    public let joined: Bool?
}

extension ChatItem.Tool {
    public var spaceResult: SpaceResult? {
        guard status == "completed", let result else { return nil }
        switch name {
        case "create_space", "save_space_draft", "publish_space", "share_space", "discard_space_draft", "fork_space", "read_space":
            guard let app = result["space"], app["type"]?.stringValue == "html",
                  let id = app["id"]?.stringValue, HappyLink.isInstanceID(id),
                  let title = app["title"]?.stringValue, !title.isEmpty else { return nil }
            let draft = app["draftVersion"]?.numberValue.flatMap(Int.init(exactly:))
            let live = app["publishedVersion"]?.numberValue.flatMap(Int.init(exactly:))
            let preview = draft != nil && (live == nil || name == "save_space_draft")
            guard let number = preview ? draft : live, number > 0 else { return nil }
            return SpaceResult(id: id, title: title, version: number, preview: preview, joined: nil)
        case "join_space", "leave_space":
            guard let id = result["spaceId"]?.stringValue, HappyLink.isInstanceID(id),
                  let joined = result["joined"]?.boolValue, joined == (name == "join_space") else { return nil }
            return SpaceResult(id: id, title: nil, version: nil, preview: false, joined: joined)
        default: return nil
        }
    }
}
