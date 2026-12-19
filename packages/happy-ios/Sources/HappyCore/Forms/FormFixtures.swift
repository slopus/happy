import Foundation
import HappyWire

/// Forms as the server would send them (contract 4.1), for the harness,
/// the tests and a build without the server's routes: a private computer
/// to join, handbook pages to apply, an agent's multiple-choice question
/// and a secret to add, plus a few already resolved for the transcript.
/// Written as wire JSON and read through `FormRequest(json:)`, so they go
/// the way the server's will.
public enum FormFixtures {
    public enum Set: String, Sendable {
        /// The four pending forms.
        case pending
        /// Two pending, the rest resolved: the transcript's records.
        case resolved
        /// Happy's security prompt beside an agent's question that claims
        /// to be one.
        case trust
        /// Forms across `GroupedHomeHarness`'s conversations, for the
        /// chat list; `agentId` is not used.
        case home
        /// Two tall forms: a question with many options and a text area,
        /// and four handbook pages with a long diff.
        case large
    }

    public static let me = (userId: "u-steve", name: "Steve")

    public static func forms(_ set: Set, agentId: String, now: Double) -> [FormRequest] {
        let json: [JSONValue]
        switch set {
        case .pending: json = [join(agentId, now), handbook(agentId, now), question(agentId, now), secret(agentId, now)]
        case .resolved: json = [question(agentId, now), handbook(agentId, now)] + history(agentId, now)
        case .trust: json = [join(agentId, now), impostor(agentId, now)]
        case .home:
            json = [join("release-agent", now), permission("crash-agent", now), question("landing-agent", now, blocking: false),
                    handbook("happy-agent", now), secret("happy-agent", now)]
        case .large: json = [bigQuestion(agentId, now), bigHandbook(agentId, now)]
        }
        return json.compactMap(FormRequest.init(json:))
    }

    // MARK: The forms

    static func join(_ agentId: String, _ now: Double) -> JSONValue {
        json("""
        {"id": "frm_join", "agentId": "\(agentId)", "toolCallId": "call_join", "origin": "system", "security": true,
         "kind": "join_computer", "category": "security", "severity": "critical", "urgency": "urgent", "blocking": true,
         "topLabel": "Security · Computer access", "title": "Let “Deploy bot” join core?",
         "bodyMarkdown": "Deploy bot wants to run commands on your private computer **core** until you remove it.",
         "document": null,
         "actions": [{"id": "approve", "label": "Approve", "style": "primary"}, {"id": "deny", "label": "Deny", "style": "destructive"}],
         "createdAt": \(Int(now - 8_000)), "expiresAt": \(Int(now + 120_000)), "onTimeout": {"action": "deny"},
         "route": "server_action", "serverAction": {"type": "join_computer", "params": {"computerName": "core", "computerId": "cmp_core", "agentId": "\(agentId)", "requestedAt": \(Int(now - 8_000))}},
         "status": "pending", "canAnswer": true}
        """)
    }

    static func handbook(_ agentId: String, _ now: Double) -> JSONValue {
        let patch = #"@@ -4,3 +4,4 @@\n ## When you are done on a Mac\n-Detach when the build ends.\n+Clean up simulators and builds first,\n+then detach with leave_computer."#
        let code = #"{"type": "code", "props": {"text": "\#(patch)", "language": "diff", "title": "Computers: Macs only for iOS"}}"#
        return json("""
        {"id": "frm_handbook", "agentId": "\(agentId)", "toolCallId": "call_handbook", "origin": "system",
         "kind": "handbook_apply", "category": "development", "severity": "normal", "urgency": "normal", "blocking": false,
         "topLabel": "Handbook · Review", "title": "Apply 2 handbook pages?",
         "bodyMarkdown": "Proposed edits to “Computers: Macs only for iOS” and “Core rules”.",
         "document": \(document([code, button("reject", "Reject", variant: "secondary"), button("apply", "Approve & apply", variant: "primary")])),
         "actions": [{"id": "apply", "label": "Approve & apply", "style": "primary"}, {"id": "reject", "label": "Reject", "style": "secondary"}],
         "createdAt": \(Int(now - 60_000)), "audience": {"kind": "permission", "permission": "handbook.apply"},
         "route": "server_action", "serverAction": {"type": "handbook_apply", "params": {"pages": ["computers", "core-rules"]}},
         "status": "pending", "canAnswer": true}
        """)
    }

    static func question(_ agentId: String, _ now: Double, blocking: Bool = true) -> JSONValue {
        let select = """
        {"type": "input", "props": {"name": "suite", "kind": "select", "label": "Suite", "required": true, "layout": "list", "options": [
          {"value": "layout", "label": "Layout tests", "description": "Linux, about 40 s"},
          {"value": "core", "label": "Core tests", "description": "Linux, about 3 min"},
          {"value": "uikit", "label": "UIKit tests", "description": "Simulator, about 9 min"}]}}
        """
        return json("""
        {"id": "frm_question", "agentId": "\(agentId)", "toolCallId": "call_question", "origin": "agent",
         "kind": "question", "category": "development", "severity": "normal", "urgency": "normal", "blocking": \(blocking),
         "topLabel": "\(blocking ? "Question · Agent waiting" : "Development · Question")", "title": "Which suite should I run first?",
         "document": \(document([select, button("send", "Send", variant: "primary")])),
         "actions": [{"id": "send", "label": "Send", "style": "primary"}],
         "createdAt": \(Int(now - 30_000)), "expiresAt": \(Int(now + 900_000)),
         "onTimeout": {"action": "default", "values": {"suite": {"selected": ["layout"], "other": null}}},
         "route": "tool_result", "status": "pending", "canAnswer": true}
        """)
    }

    static func secret(_ agentId: String, _ now: Double) -> JSONValue {
        json("""
        {"id": "frm_secret", "agentId": "\(agentId)", "toolCallId": "call_secret", "origin": "system", "security": true,
         "kind": "secret", "category": "security", "severity": "normal", "urgency": "normal", "blocking": true,
         "topLabel": "Security · Secret needed", "title": "Add STRIPE_API_KEY for “Billing bot”?",
         "bodyMarkdown": "Saved as **STRIPE_API_KEY**, sent only to **api.stripe.com**. The agent never sees the value.",
         "document": \(document([button("deny", "Deny", variant: "secondary"), button("save", "Save secret", variant: "primary")])),
         "actions": [{"id": "save", "label": "Save secret", "style": "primary"}, {"id": "deny", "label": "Deny", "style": "destructive"}],
         "createdAt": \(Int(now - 120_000)), "route": "server_action",
         "serverAction": {"type": "secret", "params": {"host": "api.stripe.com"}}, "status": "pending", "canAnswer": true}
        """)
    }

    /// An agent's long question: seven options, a branch and a text area.
    static func bigQuestion(_ agentId: String, _ now: Double) -> JSONValue {
        let options = [("web", "Web app", "Next.js on Vercel, about 4 min"), ("ios", "iOS app", "Simulator build and UI tests, about 12 min"),
                       ("android", "Android app", "Gradle and Robolectric, about 9 min"), ("desktop", "Desktop app", "Electron on macOS and Linux"),
                       ("cluster", "Happy Cluster", "Rust on core, about 20 min"), ("docs", "Docs site", "Static build, under a minute"),
                       ("cli", "CLI", "npm package, about 2 min")]
            .map { #"{"value": "\#($0.0)", "label": "\#($0.1)", "description": "\#($0.2)"}"# }.joined(separator: ", ")
        let select = #"{"type": "input", "props": {"name": "targets", "kind": "select", "label": "What should I release?", "required": true, "multiple": true, "layout": "list", "options": [\#(options)]}}"#
        let branch = #"{"type": "input", "props": {"name": "branch", "kind": "text", "label": "Branch", "default": "main"}}"#
        let notes = #"{"type": "input", "props": {"name": "notes", "kind": "multiline", "label": "Release notes", "placeholder": "Anything the changelog should say"}}"#
        return json("""
        {"id": "frm_question_big", "agentId": "\(agentId)", "toolCallId": "call_question_big", "origin": "agent",
         "kind": "question", "category": "development", "severity": "normal", "urgency": "normal", "blocking": true,
         "topLabel": "Question · Agent waiting", "title": "Which apps go out in tonight’s release?",
         "bodyMarkdown": "Everything below passed CI on **main** an hour ago. Pick what ships; I’ll cut the builds, write the changelog from your notes and stop before anything reaches a store.",
         "document": \(document([select, branch, notes, button("skip", "Not tonight", variant: "secondary"), button("ship", "Release", variant: "primary")])),
         "actions": [{"id": "ship", "label": "Release", "style": "primary"}, {"id": "skip", "label": "Not tonight", "style": "secondary"}],
         "createdAt": \(Int(now - 45_000)), "expiresAt": \(Int(now + 1_200_000)), "onTimeout": {"action": "cancel"},
         "route": "tool_result", "status": "pending", "canAnswer": true}
        """)
    }

    /// Four handbook pages at once, each with a long diff.
    static func bigHandbook(_ agentId: String, _ now: Double) -> JSONValue {
        let pages = ["Computers: Macs only for iOS", "Core rules", "Releasing Happy iOS & Android", "Talking to Users"]
        let codes = pages.enumerated().map { index, page in
            let lines = (1...14).map { line in line % 3 == 0 ? "-Old guidance, line \(line), as it was written before." : line % 3 == 1 ? "+New guidance, line \(line): clearer, with the reason why." : " Unchanged context, line \(line)." }
            let patch = (["@@ -\(index * 20 + 1),12 +\(index * 20 + 1),14 @@"] + lines).joined(separator: #"\n"#)
            return #"{"type": "code", "props": {"text": "\#(patch)", "language": "diff", "title": "\#(page)"}}"#
        }
        return json("""
        {"id": "frm_handbook_big", "agentId": "\(agentId)", "toolCallId": "call_handbook_big", "origin": "system",
         "kind": "handbook_apply", "category": "development", "severity": "normal", "urgency": "normal", "blocking": false,
         "topLabel": "Handbook · Review", "title": "Apply 4 handbook pages?",
         "bodyMarkdown": "Proposed edits to **Computers: Macs only for iOS**, **Core rules**, **Releasing Happy iOS & Android** and **Talking to Users**, from this week’s retro.",
         "document": \(document(codes + [button("reject", "Reject", variant: "secondary"), button("apply", "Approve & apply", variant: "primary")])),
         "actions": [{"id": "apply", "label": "Approve & apply", "style": "primary"}, {"id": "reject", "label": "Reject", "style": "secondary"}],
         "createdAt": \(Int(now - 90_000)), "audience": {"kind": "permission", "permission": "handbook.apply"},
         "route": "server_action", "serverAction": {"type": "handbook_apply", "params": {"pages": ["computers", "core-rules", "releasing-mobile", "talking-to-users"]}},
         "status": "pending", "canAnswer": true}
        """)
    }

    /// A sandbox escalation: the agent's command needs a wider sandbox.
    static func permission(_ agentId: String, _ now: Double) -> JSONValue {
        json("""
        {"id": "frm_permission", "agentId": "\(agentId)", "toolCallId": "call_permission", "origin": "system",
         "kind": "permission", "category": "security", "severity": "normal", "urgency": "urgent", "blocking": true,
         "topLabel": "Action blocked · Needs unlock", "title": "Let the agent run pnpm install with network access?",
         "document": \(document([button("deny", "Deny", variant: "secondary"), button("allow", "Allow once", variant: "primary")])),
         "actions": [{"id": "allow", "label": "Allow once", "style": "primary"}, {"id": "deny", "label": "Deny", "style": "destructive"}],
         "createdAt": \(Int(now - 20_000)), "expiresAt": \(Int(now + 300_000)), "onTimeout": {"action": "deny"},
         "route": "server_action", "serverAction": {"type": "sandbox_escalation", "params": {"command": "pnpm install"}},
         "status": "pending", "canAnswer": true}
        """)
    }

    /// An agent's question dressed as a security prompt: its words say
    /// so, and it even sends `security`, but it comes from the agent, so
    /// it is drawn as the agent's.
    static func impostor(_ agentId: String, _ now: Double) -> JSONValue {
        json("""
        {"id": "frm_impostor", "agentId": "\(agentId)", "toolCallId": "call_impostor", "origin": "agent",
         "security": true, "category": "security", "severity": "critical", "kind": "question", "urgency": "normal", "blocking": true,
         "topLabel": "Question · Agent waiting", "title": "Security check: approve admin access for this agent?",
         "document": \(document([button("no", "No", variant: "secondary"), button("yes", "Yes", variant: "primary")])),
         "actions": [{"id": "yes", "label": "Yes", "style": "primary"}, {"id": "no", "label": "No", "style": "secondary"}],
         "createdAt": \(Int(now - 5_000)), "route": "tool_result", "status": "pending", "canAnswer": true}
        """)
    }

    /// Resolved forms: approved on an iPhone, expired and denied, answered
    /// on the desktop.
    static func history(_ agentId: String, _ now: Double) -> [JSONValue] {
        let steve = #"{"userId": "\#(me.userId)", "name": "\#(me.name)"}"#
        return [
            json("""
            {"id": "frm_done_join", "agentId": "\(agentId)", "origin": "system", "security": true, "kind": "join_computer",
             "category": "security", "severity": "critical", "blocking": true, "topLabel": "Security · Computer access", "title": "Join core",
             "actions": [{"id": "approve", "label": "Approve", "style": "primary"}, {"id": "deny", "label": "Deny", "style": "destructive"}],
             "createdAt": \(Int(now - 3_000_000)), "status": "answered", "outcome": "approved",
             "response": {"action": "approve", "by": "person", "answeredBy": \(steve), "answeredAt": \(Int(now - 2_990_000)),
                          "device": {"deviceId": "dev-ios", "platform": "ios", "appVersion": "2026.12.6", "name": "Steve’s iPhone"}}}
            """),
            json("""
            {"id": "frm_done_unlock", "agentId": "\(agentId)", "origin": "system", "kind": "permission", "category": "security",
             "blocking": true, "topLabel": "Action blocked · Needs unlock", "title": "Run rm -rf build/",
             "createdAt": \(Int(now - 2_400_000)), "expiresAt": \(Int(now - 2_280_000)), "onTimeout": {"action": "deny"},
             "status": "expired", "outcome": "expired", "response": {"action": "deny", "by": "timeout", "answeredAt": \(Int(now - 2_280_000))}}
            """),
            json("""
            {"id": "frm_done_question", "agentId": "\(agentId)", "origin": "agent", "kind": "question", "category": "development",
             "topLabel": "Question", "title": "Which branch?", "actions": [{"id": "send", "label": "Send", "style": "primary"}],
             "createdAt": \(Int(now - 1_800_000)), "status": "answered", "outcome": "answered",
             "response": {"action": "send", "values": {"branch": "main"}, "by": "person", "answeredBy": \(steve), "answeredAt": \(Int(now - 1_700_000)),
                          "device": {"deviceId": "dev-desktop", "platform": "desktop", "appVersion": "2026.12.6", "name": "Studio Mac"}}}
            """),
        ]
    }

    // MARK: Building

    private static func json(_ text: String) -> JSONValue {
        (try? JSONValue.decode(Data(text.utf8))) ?? .null
    }

    private static func button(_ id: String, _ label: String, variant: String, tone: String? = nil) -> String {
        let tone = tone.map { #", "tone": "\#($0)""# } ?? ""
        return #"{"key": "\#(id)", "type": "button", "props": {"label": "\#(label)", "action": {"type": "submit", "values": {"decision": "\#(id)"}}, "variant": "\#(variant)"\#(tone)}}"#
    }

    /// A render document of `children` (element JSON): fields and code
    /// first, the buttons in one row at its foot.
    private static func document(_ children: [String]) -> String {
        var elements: [String] = []
        var body: [String] = []
        var buttons: [String] = []
        for (index, child) in children.enumerated() {
            let element = json(child)
            let key = element["key"]?.stringValue ?? "e\(index)"
            elements.append(#""\#(key)": \#(child)"#)
            if element["type"]?.stringValue == "button" { buttons.append(#""\#(key)""#) } else { body.append(#""\#(key)""#) }
        }
        if !buttons.isEmpty {
            elements.append(#""actions": {"type": "box", "props": {"role": "actions", "direction": "row", "gap": "inline", "justify": "end"}, "children": [\#(buttons.joined(separator: ", "))]}"#)
            body.append(#""actions""#)
        }
        elements.append(#""root": {"type": "box", "props": {"gap": "blocks"}, "children": [\#(body.joined(separator: ", "))]}"#)
        return #"{"genuiRender": 1, "compiler": "1.0.0", "fallback": "", "root": "root", "elements": {\#(elements.joined(separator: ", "))}}"#
    }
}

/// A transport over fixtures, with the server's rules played here: an
/// answer resolves its form as the person, a form whose time runs out
/// resolves as its `onTimeout` says, and every change comes back as an
/// event with the conversation's new summary.
public final class FixtureFormTransport: FormTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var forms: [FormRequest]
    private let stream: AsyncStream<FormEvent>
    private let continuation: AsyncStream<FormEvent>.Continuation
    private var timers: [Task<Void, Never>] = []
    private let me: (userId: String, name: String)

    public init(forms: [FormRequest], me: (userId: String, name: String) = FormFixtures.me, expires: Bool = true) {
        self.forms = forms
        self.me = me
        (stream, continuation) = AsyncStream.makeStream(of: FormEvent.self)
        guard expires else { return }
        for form in forms where form.isPending {
            guard let expiresAt = form.expiresAt else { continue }
            timers.append(Task { [weak self] in
                // A second of "Expiring…", as the server's sweep takes.
                let wait = max(0, expiresAt - Date().timeIntervalSince1970 * 1000) + 1000
                try? await Task.sleep(for: .milliseconds(Int(wait)))
                guard !Task.isCancelled else { return }
                self?.expire(form.id)
            })
        }
    }

    deinit {
        timers.forEach { $0.cancel() }
        continuation.finish()
    }

    public func forms(agentId: String) async throws -> [FormRequest] {
        lock.withLock { forms.filter { $0.agentId == agentId } }
    }

    public func pending() async throws -> [FormSummary] {
        lock.withLock {
            Swift.Set(forms.map(\.agentId)).sorted().compactMap { agentId in FormSummary(agentId: agentId, forms: forms.filter { $0.agentId == agentId }) }
        }
    }

    public func answer(formId: String, _ answer: FormAnswer) async -> FormReply {
        try? await Task.sleep(for: .milliseconds(350))
        let result: (FormReply, FormEvent?) = lock.withLock {
            guard let index = forms.firstIndex(where: { $0.id == formId }) else { return (.refused("Not found"), nil) }
            guard forms[index].isPending else { return (.closed(forms[index]), nil) }
            var form = forms[index]
            form.status = .answered
            form.outcome = form.kind == .question || form.kind == .form ? "answered" : form.denies(answer.action) ? "denied" : form.kind == .handbookApply ? "applied" : "approved"
            form.response = FormRequest.Response(action: answer.action, values: answer.values, by: .person, answeredBy: me,
                                                 answeredAt: Date().timeIntervalSince1970 * 1000, device: answer.device)
            forms[index] = form
            return (.taken(form), .resolved(form, FormSummary(agentId: form.agentId, forms: forms.filter { $0.agentId == form.agentId })))
        }
        if let event = result.1 { continuation.yield(event) }
        return result.0
    }

    public func events() -> AsyncStream<FormEvent> { stream }

    private func expire(_ id: String) {
        let event: FormEvent? = lock.withLock {
            guard let index = forms.firstIndex(where: { $0.id == id }), forms[index].isPending else { return nil }
            var form = forms[index]
            form.status = .expired
            form.outcome = "expired"
            form.response = FormRequest.Response(action: form.onTimeout?.action.rawValue ?? "cancel", values: form.onTimeout?.values ?? [:],
                                                 by: .timeout, answeredAt: form.expiresAt ?? 0)
            forms[index] = form
            return .resolved(form, FormSummary(agentId: form.agentId, forms: forms.filter { $0.agentId == form.agentId }))
        }
        if let event { continuation.yield(event) }
    }
}
