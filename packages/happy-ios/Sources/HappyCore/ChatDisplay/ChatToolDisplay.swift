import Foundation
import HappyWire

// How a tool call reads in the chat: its category, its one-line activity
// label, and whether it gets a card or a compact row. A port of happy-app's
// `utils/toolDisplay.ts`, `utils/happyToolDisplay.ts` and
// `utils/toolCommand.ts`. The localized action words come in from the UI.

/// The words an activity row starts with (en.ts `toolGroup`).
public struct ToolActionWords: Equatable, Sendable {
    public var ran: String
    public var edited: String
    public var read: String
    public var searched: String
    public var fetched: String
    public var ranTask: String

    public init(ran: String, edited: String, read: String, searched: String, fetched: String, ranTask: String) {
        self.ran = ran
        self.edited = edited
        self.read = read
        self.searched = searched
        self.fetched = fetched
        self.ranTask = ranTask
    }
}

public enum ToolCategory: String, Equatable, Sendable {
    case terminal, edit, read, search, web, task, other
}

public enum ChatToolDisplay {
    static let terminalNames: Set<String> = [
        "Bash", "CodexBash", "GeminiBash", "shell", "execute", "exec_command", "run_terminal_command", "write_stdin",
    ]
    static let editNames: Set<String> = [
        "Edit", "MultiEdit", "Write", "CodexPatch", "GeminiPatch", "edit", "NotebookEdit", "apply_patch", "search_replace",
    ]
    static let readNames: Set<String> = [
        "Read", "read", "NotebookRead", "LS", "read_file", "read_agent_history", "view_image", "get_provider_usage", "get_goal", "agent_info",
    ]
    static let searchNames: Set<String> = [
        "Grep", "Glob", "grep", "search", "WebSearch", "list_dir", "list_agents", "list_projects", "list_workspaces",
        "list_workspace_sessions", "TaskList",
    ]
    static let webNames: Set<String> = ["WebFetch"]
    static let taskNames: Set<String> = [
        "Task", "Agent", "TaskCreate", "TaskOutput", "TaskStop", "TaskUpdate", "Workflow", "archive_workspace", "create_goal",
        "create_workspace", "delegate_to_workspace", "followup_task", "interrupt_agent", "schedule_message", "send_message",
        "agent_me", "agent_send", "spawn_agent", "stop_workflow", "update_goal", "update_plan", "wait_agent", "wait_for_workflow",
        "workflow", "workflow_status",
    ]
    static let interactiveQuestionNames: Set<String> = ["AskUserQuestion", "request_user_input"]
    /// knownTools entries marked `hidden`: never rendered at all.
    static let hiddenNames: Set<String> = [
        "CodexReasoning", "GeminiReasoning", "think", "change_title", "Skill", "ToolSearch", "tool_search",
    ]
    /// Patch tools head each changed file themselves, and `file` is a
    /// picture with no card, so none of them gets a card header.
    static let selfHeadingNames: Set<String> = ["CodexPatch", "GeminiPatch", "apply_patch", "file"]
    static let shellWrappers: Set<String> = ["bash", "/bin/bash", "sh", "/bin/sh", "zsh", "/bin/zsh"]

    /// Happy Agent's own tools: a category and a readable title.
    static var happyTools: [String: (category: ToolCategory, title: String)] { [
        "BashInput": (.terminal, L.native_toolTitle_sendShellInput),
        "BashOutput": (.terminal, L.native_toolTitle_readShellOutput),
        "BashStop": (.terminal, L.native_toolTitle_stopShell),
        "write_stdin": (.terminal, L.native_toolTitle_shellSession),
        "kill_session": (.terminal, L.native_toolTitle_stopShell),
        "get_command_or_subagent_output": (.terminal, L.native_toolTitle_readShellOutput),
        "send_command_input": (.terminal, L.native_toolTitle_sendShellInput),
        "kill_command_or_subagent": (.terminal, L.native_toolTitle_stopShell),
        "create_agent": (.task, L.native_toolTitle_startCollaborator),
        "send_agent_message": (.task, L.native_toolTitle_sendAgentMessage),
        "interrupt_agent": (.task, L.native_toolTitle_interruptAgent),
        "create_task": (.task, L.native_toolTitle_createTask),
        "list_tasks": (.search, L.native_toolTitle_listTasks),
        "get_task": (.read, L.native_toolTitle_readTask),
        "update_task": (.task, L.native_toolTitle_updateTask),
        "complete_task": (.task, L.native_toolTitle_completeTask),
        "remove_task": (.task, L.native_toolTitle_removeTask),
        "create_goal": (.task, L.native_toolTitle_createGoal),
        "get_goal": (.read, L.native_toolTitle_readGoal),
        "update_goal": (.task, L.native_toolTitle_updateGoal),
        "clear_goal": (.task, L.native_toolTitle_clearGoal),
        "create_workspace": (.task, L.native_toolTitle_createWorkspace),
        "create_child_workspace": (.task, L.native_toolTitle_createWorkspace),
        "list_workspaces": (.search, L.native_toolTitle_listWorkspaces),
        "get_workspace": (.read, L.native_toolTitle_readWorkspace),
        "rename_workspace": (.task, L.native_toolTitle_renameWorkspace),
        "archive_workspace": (.task, L.native_toolTitle_archiveWorkspace),
        "get_workspace_branch_metadata": (.read, L.native_toolTitle_readBranchMetadata),
        "list_projects": (.search, L.native_toolTitle_listProjects),
        "list_quests": (.search, L.native_toolTitle_listQuests),
        "set_project_avatar": (.task, L.native_toolTitle_setProjectAvatar),
        "run_workflow": (.task, L.native_toolTitle_runWorkflow),
        "list_workflows": (.search, L.native_toolTitle_listWorkflows),
        "workflow_status": (.read, L.native_toolTitle_checkWorkflow),
        "workflow_logs": (.read, L.native_toolTitle_readWorkflowLogs),
        "wait_workflow": (.task, L.native_toolTitle_waitForWorkflow),
        "cancel_workflow": (.task, L.native_toolTitle_cancelWorkflow),
        "resume_workflow": (.task, L.native_toolTitle_resumeWorkflow),
        "wait": (.task, L.native_toolTitle_wait),
        "wait_until": (.task, L.native_toolTitle_waitUntil),
        "schedule_message": (.task, L.native_toolTitle_scheduleMessage),
        "list_scheduled_messages": (.search, L.native_toolTitle_listScheduledMessages),
        "cancel_scheduled_message": (.task, L.native_toolTitle_cancelScheduledMessage),
        "read_user_input": (.read, L.native_toolTitle_readAnswer),
        "cancel_ask": (.task, L.native_toolTitle_cancelQuestion),
        "get_presence": (.read, L.native_toolTitle_checkPresence),
        "list_presences": (.search, L.native_toolTitle_listPresenceStates),
        "set_presence": (.task, L.native_toolTitle_setPresence),
        "list_secrets": (.search, L.native_toolTitle_listSecretReferences),
        "reference_secret": (.read, L.native_toolTitle_readSecretReference),
        "create_secret": (.task, L.native_toolTitle_createSecret),
        "update_secret": (.task, L.native_toolTitle_updateSecret),
        "attach_secret": (.task, L.native_toolTitle_attachSecret),
        "detach_secret": (.task, L.native_toolTitle_detachSecret),
        "list_mcp_servers": (.search, L.native_toolTitle_listMcpServers),
        "list_mcp_tools": (.search, L.native_toolTitle_listMcpTools),
        "list_mcp_resources": (.search, L.native_toolTitle_listMcpResources),
        "list_mcp_resource_templates": (.search, L.native_toolTitle_listMcpResourceTemplates),
        "list_mcp_prompts": (.search, L.native_toolTitle_listMcpPrompts),
        "read_mcp_resource": (.read, L.native_toolTitle_readMcpResource),
        "get_mcp_prompt": (.read, L.native_toolTitle_readMcpPrompt),
        "call_mcp_tool": (.task, L.native_toolTitle_callMcpTool),
        "configure_mcp_server": (.task, L.native_toolTitle_configureMcpServer),
        "reload_mcp_servers": (.task, L.native_toolTitle_reloadMcpServers),
        "list_skills": (.search, L.native_toolTitle_listSkills),
        "read_skill": (.read, L.native_toolTitle_readSkill),
        "get_usage": (.read, L.native_toolTitle_readTokenUsage),
        "get_agent_tree_usage": (.read, L.native_toolTitle_readAgentTreeUsage),
        "read_agent_history": (.read, L.native_toolTitle_readAgentHistory),
        "create_bot": (.task, L.native_toolTitle_createBot),
        "list_bots": (.search, L.native_toolTitle_listBots),
        "send_bot_message": (.task, L.native_toolTitle_sendBotMessage),
        "set_bot_avatar": (.task, L.native_toolTitle_setBotAvatar),
        "codex_imagegen": (.task, L.native_toolTitle_generateImage),
        "gemini_imagegen": (.task, L.native_toolTitle_generateImage),
        "gemini_generate_music": (.task, L.native_toolTitle_generateMusic),
        "gemini_analyze_media": (.read, L.native_toolTitle_analyzeMedia),
        "javascript": (.task, L.native_toolTitle_runJavascript),
        "python": (.task, L.native_toolTitle_runPython),
        "write": (.edit, L.native_toolTitle_writeFile),
        "web_fetch": (.web, L.native_toolTitle_fetchUrl),
        "bedrock_web_search": (.search, L.native_toolTitle_searchTheWeb),
        "claude_web_search": (.search, L.native_toolTitle_searchTheWeb),
        "codex_web_search": (.search, L.native_toolTitle_searchTheWeb),
        "gemini_web_search": (.search, L.native_toolTitle_searchTheWeb),
        "grok_web_search": (.search, L.native_toolTitle_searchTheWeb),
        "grok_x_search": (.search, "Search X"),
    ] }

    public static func isHidden(_ name: String) -> Bool { hiddenNames.contains(name) }

    public static func isInteractiveQuestion(_ name: String) -> Bool { interactiveQuestionNames.contains(name) }

    public static func isTerminal(_ name: String) -> Bool {
        terminalNames.contains(name) || happyTools[name]?.category == .terminal
    }

    public static func rendersCardHeader(_ name: String) -> Bool { !selfHeadingNames.contains(name) }

    /// A one-line activity row instead of a card. Name-agnostic on purpose,
    /// so a new provider tool never falls back to a raw JSON card; pictures
    /// and anything that needs its context on screen stay expanded.
    public static func usesCompactRow(_ tool: ToolCall, compactMode: Bool, hasInlineView: Bool = true) -> Bool {
        if tool.name == "file" || isInteractiveQuestion(tool.name) { return false }
        let pending = tool.permission?.status == .pending
        if (tool.name == "ExitPlanMode" || tool.name == "exit_plan_mode") && pending { return false }
        if !hasInlineView && pending { return false }
        return compactMode || !hasInlineView
    }

    public static func category(_ name: String) -> ToolCategory {
        if let happy = happyTools[name] { return happy.category }
        if terminalNames.contains(name) { return .terminal }
        if editNames.contains(name) { return .edit }
        if readNames.contains(name) { return .read }
        if searchNames.contains(name) { return .search }
        if webNames.contains(name) { return .web }
        if taskNames.contains(name) { return .task }
        return .other
    }

    /// The tool's title: the provider's, Happy Agent's, or the action word.
    public static func displayTitle(_ tool: ToolCall, words: ToolActionWords) -> String {
        if let title = tool.title?.trimmed, !title.isEmpty { return title }
        if let happy = happyTools[tool.name] { return happy.title }
        return action(category(tool.name), name: tool.name, words: words)
    }

    /// The row's label: the command for a terminal tool, otherwise the
    /// provider's description when it says more than the arguments do, and
    /// failing that the action and its detail.
    public static func activityLabel(_ tool: ToolCall, words: ToolActionWords) -> String {
        if let command = terminalCommand(tool) { return command }
        if let control = shellControl(tool) { return control.label }
        var withoutDescription = tool
        withoutDescription.description = nil
        let summary = summaryDetail(withoutDescription)
        let detail = isGenericDescription(tool.name, summary) ? nil : summary
        if let description = providerDescription(tool, detail: detail) { return description }
        let action = displayTitle(tool, words: words)
        guard let detail, normalize(detail) != normalize(action) else { return action }
        return "\(action): \(detail)"
    }

    /// The command a terminal tool ran, from whichever field carried it.
    public static func terminalCommand(_ tool: ToolCall) -> String? {
        guard isTerminal(tool.name) else { return nil }
        if let parsed = tool.input["parsed_cmd"]?.arrayValue, !parsed.isEmpty,
           let command = parsed.lazy.compactMap({ $0["cmd"]?.stringValue }).first(where: { !$0.trimmed.isEmpty }) {
            return command.trimmed
        }
        if let command = stringifyCommand(tool.input["command"] ?? tool.input["cmd"]) { return command }
        if let title = tool.input["toolCall"]?["title"]?.stringValue {
            let command: Substring
            if let bracket = title.range(of: " ["), bracket.lowerBound > title.startIndex {
                command = title[..<bracket.lowerBound]
            } else {
                command = Substring(title)
            }
            let trimmed = String(command).trimmed
            if !trimmed.isEmpty { return trimmed }
        }
        return nil
    }

    /// A command as a string or an argv; `bash -c "…"` shows only the script.
    public static func stringifyCommand(_ command: JSONValue?) -> String? {
        if let string = command?.stringValue {
            let trimmed = string.trimmed
            return trimmed.isEmpty ? nil : trimmed
        }
        guard let array = command?.arrayValue else { return nil }
        let parts = array.compactMap(\.stringValue).map(\.trimmed).filter { !$0.isEmpty }
        if parts.isEmpty { return nil }
        if parts.count >= 3, shellWrappers.contains(parts[0]), parts[1] == "-c" || parts[1] == "-lc" {
            let wrapped = parts[2...].joined(separator: " ").trimmed
            return wrapped.isEmpty ? nil : wrapped
        }
        return parts.joined(separator: " ")
    }

    /// Stop, read and type into a running shell. These carry a session id,
    /// never a command, so the id is never shown as one.
    public static func shellControl(_ tool: ToolCall) -> (label: String, chars: String?)? {
        let args = tool.input
        var target: String?
        if let id = args["session_id"] ?? args["bash_id"] ?? args["task_id"], let text = id.stringValue ?? id.numberValue.map(formatNumber) {
            target = text
        } else if let ids = args["task_ids"]?.arrayValue?.compactMap(\.stringValue), !ids.isEmpty {
            target = ids.joined(separator: ", ")
        }
        switch tool.name {
        case "kill_session", "BashStop", "kill_command_or_subagent":
            return (target.map { L.native_toolTitle_stoppingShellNamed(target: $0) } ?? L.native_toolTitle_stoppingShell, nil)
        case "BashOutput", "get_command_or_subagent_output":
            return (target.map { L.native_toolTitle_readingShellNamed(target: $0) } ?? L.native_toolTitle_readingShell, nil)
        case "write_stdin", "BashInput", "send_command_input":
            let chars = (tool.name == "write_stdin" ? args["chars"] : args["input"])?.stringValue
            if let chars, !chars.isEmpty { return (target.map { L.native_toolTitle_sendingShellNamed(target: $0) } ?? L.native_toolTitle_sendingShell, chars) }
            return (target.map { L.native_toolTitle_waitingShellNamed(target: $0) } ?? L.native_toolTitle_waitingShell, nil)
        default:
            return nil
        }
    }

    /// The argument that says what the tool worked on: a command, a path, a
    /// pattern, a URL or a short identifier. Never code or message bodies.
    public static func summaryDetail(_ tool: ToolCall) -> String? {
        if let command = terminalCommand(tool) { return command }
        let input = tool.input
        if let path = (input["file_path"] ?? input["target_file"])?.stringValue, !path.trimmed.isEmpty { return path.trimmed }
        let files = ChatPatch.files(input)
        if let first = files.first { return files.count == 1 ? first : "\(first) +\(files.count - 1)" }
        if let path = (input["path"] ?? input["target_directory"])?.stringValue, !path.trimmed.isEmpty { return path.trimmed }
        if let pattern = input["pattern"]?.stringValue, !pattern.trimmed.isEmpty { return pattern.trimmed }
        if let url = input["url"]?.stringValue, !url.trimmed.isEmpty { return url.trimmed }
        let args = input["input"]?.objectValue != nil ? input["input"]! : input
        for key in ["query", "title", "name", "objective", "workspaceId", "requestId", "ask_id", "id", "task_id", "toAgentId", "targetAgentId", "target", "agent_id", "server", "at"] {
            if let value = args[key]?.stringValue, !value.trimmed.isEmpty { return value.trimmed }
        }
        if let description = tool.description?.trimmed, !description.isEmpty { return description }
        return nil
    }

    /// `mcp__linear__create_issue` as `MCP: Linear Create Issue`.
    public static func mcpTitle(_ name: String) -> String {
        let bare = name.hasPrefix("mcp__") ? String(name.dropFirst(5)) : name
        let parts = bare.components(separatedBy: "__").map { part in
            part.split(separator: "_").map { word in word.prefix(1).uppercased() + word.dropFirst().lowercased() }.joined(separator: " ")
        }
        return "MCP: \(parts.joined(separator: " "))"
    }

    /// `snake_case` and `camelCase` as Title Case words.
    public static func formatName(_ value: String) -> String {
        var spaced = ""
        var previous: Character?
        for character in value {
            if character == "_" || character == "-" {
                if previous != "_" && previous != "-" { spaced.append(" ") }
            } else {
                if let previous, previous.isLowercaseASCII, character.isUppercaseASCII { spaced.append(" ") }
                spaced.append(character)
            }
            previous = character
        }
        return spaced.split(whereSeparator: \.isWhitespace).map { $0.prefix(1).uppercased() + $0.dropFirst() }.joined(separator: " ")
    }

    static func action(_ category: ToolCategory, name: String, words: ToolActionWords) -> String {
        switch category {
        case .terminal: words.ran
        case .edit: words.edited
        case .read: words.read
        case .search: words.searched
        case .web: words.fetched
        case .task: name == "Task" || name == "Agent" ? words.ranTask : formatName(name)
        case .other: name.hasPrefix("mcp__") ? mcpTitle(name) : formatName(name)
        }
    }

    static func providerDescription(_ tool: ToolCall, detail: String?) -> String? {
        guard let description = tool.description?.trimmed, !description.isEmpty,
              normalize(description) != normalize(detail ?? "") else { return nil }
        let generic: Set<String> = [
            normalize(tool.name), normalize(formatName(tool.name)),
            normalize("Running \(tool.name)"), normalize("Running \(formatName(tool.name))"),
            "terminal", "bash", "run command", "running command", "search", "web search", "read", "read file",
            "edit", "edit file", "write", "write file", "fetch url", "task",
        ]
        return generic.contains(normalize(description)) ? nil : description
    }

    static func isGenericDescription(_ name: String, _ value: String?) -> Bool {
        guard let value else { return false }
        let normalized = normalize(value)
        return normalized == normalize(name) || normalized == normalize(formatName(name))
            || normalized == normalize("Running \(name)") || normalized == normalize("Running \(formatName(name))")
    }

    static func normalize(_ value: String) -> String {
        value.split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased()
    }

    static func formatNumber(_ value: Double) -> String {
        value.rounded() == value && abs(value) < 1e15 ? String(Int64(value)) : String(value)
    }
}

extension String {
    var trimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
}

extension Character {
    var isLowercaseASCII: Bool { ("a"..."z").contains(self) }
    var isUppercaseASCII: Bool { ("A"..."Z").contains(self) }
}
