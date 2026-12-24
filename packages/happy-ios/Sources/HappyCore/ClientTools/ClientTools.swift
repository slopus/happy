import Foundation
import HappyWire

/// The tools this app offers. Adding one is adding an entry here; none may
/// approve a permission, answer an agent's question, send a message, read
/// a secret or change a security setting.
public enum ClientTools {
    public static let all: [ClientTool] = [currentView, openLink, switchTab, createDraft, openWebPage]

    public static func named(_ name: String) -> ClientTool? { all.first { $0.name == name } }

    static func offered(_ scope: ClientToolScope) -> [ClientTool] { all.filter { $0.isOffered(scope) } }

    static let done = JSONValue.object(["done": .bool(true)])
    static let longestDraft = 20_000
    static let longestAddress = 2_048

    private struct None: Decodable, Sendable {}
    private struct Address: Decodable, Sendable { let url: String }
    private struct TabChoice: Decodable, Sendable { let tab: String }
    private struct Draft: Decodable, Sendable { let text: String; let agentId: String? }

    private static let currentView = ClientTool(
        "get_current_view",
        description: { _ in "What the person has on screen in this app: its kind, its title, and its happy:// link when it has one." },
        inputSchema: { _ in schema([:]) },
        effect: .read, confirmation: .never,
        question: { L.native_clientTools_question_getCurrentView }, note: { L.native_clientTools_note_getCurrentView }, title: { L.native_clientTools_title_getCurrentView },
        details: { (_: None) in [] },
        run: { (_: None, host) in try await host.currentView().json }
    )

    private static let openLink = ClientTool(
        "open_link",
        description: { _ in
            "Opens a happy:// link in this app: a conversation (happy://agents/<id>), an artifact, a file, a vault, a channel, a Space or a settings page (happy://settings/<page>). Only links to this server open."
        },
        inputSchema: { _ in schema(["url": string("The happy:// link.", longest: HappyLink.maxLength)], required: ["url"]) },
        effect: .view, confirmation: .never,
        question: { L.native_clientTools_question_openLink }, title: { L.native_clientTools_title_openLink },
        details: { (address: Address) in _ = try link(address.url); return [.link(address.url)] },
        run: { (address: Address, host) in
            try await host.open(link: link(address.url))
            return done
        }
    )

    private static let switchTab = ClientTool(
        "switch_tab",
        description: { scope in
            "Shows one of this app's main sections. " + scope.tabs.map { "\($0.id): \"\($0.label)\"" }.joined(separator: ", ") + "."
        },
        inputSchema: { scope in
            schema(["tab": .object(["type": .string("string"), "enum": .array(scope.tabs.map { .string($0.id) })])], required: ["tab"])
        },
        effect: .view, confirmation: .never,
        isOffered: { !$0.tabs.isEmpty },
        question: { L.native_clientTools_question_switchTab }, title: { L.native_clientTools_title_switchTab },
        details: { (choice: TabChoice) in [.tab(choice.tab)] },
        run: { (choice: TabChoice, host) in
            try await host.select(tab: choice.tab)
            return done
        }
    )

    private static let createDraft = ClientTool(
        "create_draft",
        description: { _ in
            "Puts text in the message composer of a conversation, or of a new task without agentId, and shows it for the person to edit and send. It is added after a draft already there and is never sent. When `shown` is false in the result, the text is saved but not on screen yet: don't tell the person it is."
        },
        inputSchema: { _ in
            schema(["text": string("The draft, in Markdown.", longest: longestDraft),
                    "agentId": string("The conversation's agent ID. Leave out for a new task.", longest: 128)], required: ["text"])
        },
        effect: .write, confirmation: .never,
        isOffered: { $0.writes },
        question: { L.native_clientTools_question_createDraft }, note: { L.native_clientTools_note_createDraft }, title: { L.native_clientTools_title_createDraft },
        details: { (draft: Draft) in
            guard !draft.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw ClientToolError("The draft is empty.") }
            guard draft.text.count <= longestDraft else { throw ClientToolError("The draft is too long.") }
            return [.conversation(draft.agentId), .text(draft.text)]
        },
        run: { (draft: Draft, host) in
            let shown = try await host.draft(draft.text, agentId: draft.agentId)
            return .object(["saved": .bool(true), "shown": .bool(shown), "sent": .bool(false)])
        }
    )

    private static let openWebPage = ClientTool(
        "open_web_page",
        description: { _ in "Opens an https web page over this app, as tapping a link does. The person is asked first and sees the whole address." },
        inputSchema: { _ in schema(["url": string("The https address.", longest: longestAddress)], required: ["url"]) },
        effect: .view, confirmation: .always,
        question: { L.native_clientTools_question_openWebPage }, title: { L.native_clientTools_title_openWebPage },
        // The address that will open, as it was parsed.
        details: { (address: Address) in [.address(try page(address.url).absoluteString)] },
        run: { (address: Address, host) in
            try await host.open(page: page(address.url))
            return done
        }
    )

    /// An https page by the address both shown and opened: all ASCII, its
    /// host too, so no look-alike letter passes for another site, and no
    /// user name that reads as one. Not a Happy Cloud invite, whose token
    /// no browser should get.
    static func page(_ text: String) throws -> URL {
        guard text.count <= longestAddress, let url = URL(string: text), url.scheme?.lowercased() == "https",
              let host = url.host(percentEncoded: true), !host.isEmpty, !host.contains("%"), url.absoluteString.utf8.allSatisfy({ $0 < 128 }),
              url.user == nil, url.password == nil else {
            throw ClientToolError("Only a full https address without a user name or password can be opened.")
        }
        guard CloudInviteLink(url: url) == nil else { throw ClientToolError("Only the person can open a Happy Cloud invite.") }
        return url
    }

    private static func link(_ text: String) throws -> HappyLink {
        guard HappyLink.isHappyURL(text), let link = HappyLink(text) else { throw ClientToolError("That is not a happy:// link this app can open.") }
        return link
    }

    // MARK: Schemas

    private static func schema(_ properties: [String: JSONValue], required: [String] = []) -> JSONValue {
        .object(["type": .string("object"), "properties": .object(properties), "required": .array(required.map { .string($0) }), "additionalProperties": .bool(false)])
    }

    private static func string(_ description: String, longest: Int) -> JSONValue {
        .object(["type": .string("string"), "description": .string(description), "minLength": .number(1), "maxLength": .number(Double(longest))])
    }
}
