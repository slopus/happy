import Foundation

extension AgentWire.Bot {
    /// A field this build can't read is none, never a lost bot list.
    public init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        systemKey = try container.decodeIfPresent(String.self, forKey: .systemKey)
        status = try container.decodeIfPresent(String.self, forKey: .status)
        avatar = try container.decodeIfPresent(AgentWire.Avatar.self, forKey: .avatar)
        version = try container.decodeIfPresent(String.self, forKey: .version)
        agent = try container.decodeIfPresent(AgentWire.Agent.self, forKey: .agent)
        kind = (try? container.decodeIfPresent(String.self, forKey: .kind)) ?? nil
        isAdmin = (try? container.decodeIfPresent(Bool.self, forKey: .isAdmin)) ?? nil
        editable = (try? container.decodeIfPresent(Bool.self, forKey: .editable)) ?? nil
        instructions = (try? container.decodeIfPresent(String.self, forKey: .instructions)) ?? nil
        revision = (try? container.decodeIfPresent(Int.self, forKey: .revision)) ?? nil
        canRename = (try? container.decodeIfPresent(Bool.self, forKey: .canRename)) ?? nil
        canEdit = (try? container.decodeIfPresent(Bool.self, forKey: .canEdit)) ?? nil
    }
}
