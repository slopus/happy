import Foundation

// A turn's own rows, in desktop's words: a tool call's verb and subject
// (AgentActivityRow.tsx `toolVerb`, `humanizeToolName`, `diffVerb`), how
// the turn ended (TurnSummary.tsx), its fold control (agentTraceMeta.ts)
// and its questions (HappyAgentUserInputPrompt.tsx).

extension Strings {
    public enum Turns {
        // TurnSummary.tsx
        /// How a turn ended, by its reason, and how long it took when known:
        /// "Completed in 12s".
        public static func ended(_ reason: String, duration: String?) -> String {
            guard let duration else {
                return switch reason {
                case "steering": L.native_turns_steered
                case "compaction": L.native_turns_worked
                case "abort": L.native_turns_stopped
                case "error": L.native_turns_failed
                default: L.native_turns_completed
                }
            }
            return switch reason {
            case "steering": L.native_turns_steeredAfter(duration: duration)
            case "compaction": L.native_turns_workedFor(duration: duration)
            case "abort": L.native_turns_stoppedAfter(duration: duration)
            case "error": L.native_turns_failedAfter(duration: duration)
            default: L.native_turns_completedIn(duration: duration)
            }
        }
        public static var copyFinal: String { L.native_turns_copyFinal }
        public static var finalCopied: String { L.native_turns_finalCopied }

        // agentTraceMeta.ts
        public static var viewTraces: String { L.native_turns_viewTraces }
        public static var hideTraces: String { L.native_turns_hideTraces }
        public static func tools(_ count: Int) -> String { L.native_turns_tools(count: count) }

        // AgentActivityRow.tsx
        public static var spawning: String { L.native_turns_spawning }
        public static var spawned: String { L.native_turns_spawned }
        public static var failedToSpawn: String { L.native_turns_failedToSpawn }
        public static var subAgent: String { L.native_turns_subAgent }
        public static func subAgent(_ model: String) -> String { L.native_turns_subAgent_2(model: model) }
        public static var searching: String { L.native_turns_searching }
        public static var searched: String { L.native_turns_searched }
        public static var exploring: String { L.native_turns_exploring }
        public static var explored: String { L.native_turns_explored }
        public static var typing: String { L.native_turns_typing }
        public static var typed: String { L.native_turns_typed }
        public static var waiting: String { L.native_turns_waiting }
        public static var waited: String { L.native_turns_waited }
        public static var forSubagents: String { L.native_turns_forSubagents }
        public static var bash: String { L.native_turns_bash }
        public static var powerShell: String { L.native_turns_powerShell }
        public static var shell: String { L.native_turns_shell }
        public static var reading: String { L.native_turns_reading }
        public static var read: String { L.native_turns_read }
        public static var editing: String { L.native_turns_editing }
        public static var edited: String { L.native_turns_edited }
        public static var tool: String { L.native_turns_tool }
        public static var used: String { L.native_turns_used }
        public static var edit: String { L.native_turns_edit }
        public static var added: String { L.native_turns_added }
        public static var deleted: String { L.native_turns_deleted }
        public static func list(_ target: String) -> String { L.native_turns_list(target: target) }
        public static func readFile(_ name: String) -> String { L.native_turns_readFile(name: name) }
        public static func search(_ detail: String) -> String { L.native_turns_search(detail: detail) }
        public static func search(_ query: String, in path: String) -> String { L.native_turns_search_2(query: query, path: path) }
        /// `humanizeToolName`'s own names.
        public static var toolNames: [String: String] { [
            "Agent": L.native_turns_text,
            "compact": L.native_turns_text_2,
            "TaskInput": L.native_turns_text_3,
            "TaskList": L.native_turns_text_4,
            "TaskOutput": L.native_turns_text_5,
            "spawn_agent": L.native_turns_text_6,
            "wait_agent": L.native_turns_text_7,
            "workflow": L.native_turns_text_8,
            "write_stdin": L.native_turns_text_9,
        ] }
        public static func isRunning(_ tool: String) -> String { L.native_turns_isRunning(tool: tool) }
        public static var compacting: String { L.native_turns_compacting }
        public static var compacted: String { L.native_turns_compacted }
        /// `compactionSummary`: the context it started from, and what it
        /// came to once the next inference measured it.
        public static func compaction(before: Double?, after: Double?) -> String {
            switch (before, after) {
            case (nil, nil): L.native_turns_compaction
            case (nil, let after?): L.native_turns_compaction_2(after: "\(contextTokens(after))")
            case (let before?, nil): L.native_turns_compaction_3(before: "\(contextTokens(before))")
            case (let before?, let after?): L.native_turns_compaction_4(before: "\(contextTokens(before))", after: "\(contextTokens(after))")
            }
        }

        /// `contextTokenCount`: 950, 43.2k, 201k.
        public static func contextTokens(_ tokens: Double) -> String {
            if tokens < 1_000 { return String(Int(max(0, tokens.rounded()))) }
            let thousands = tokens / 1_000
            guard thousands < 100 else { return L.native_turns_thousands(int: "\(Int(thousands.rounded()))") }
            let tenths = (thousands * 10).rounded() / 10
            return tenths == tenths.rounded() ? L.native_turns_contextTokens(tenths: "\(Int(tenths))") : L.native_turns_contextTokens_2(tenths: "\(tenths)")
        }
        public static var creating: String { L.native_turns_creating }
        public static var created: String { L.native_turns_created }
        public static var updating: String { L.native_turns_updating }
        public static var updated: String { L.native_turns_updated }
        public static var opening: String { L.native_turns_opening }
        public static var opened: String { L.native_turns_opened }
        public static var failedCall: String { L.native_turns_failedCall }
        public static var artifact: String { L.native_turns_artifact }
        /// `mediaNoun`: what one call showed, by its items' kinds (an
        /// unknown kind is a file, as `mediaKindProject` reads it).
        public static func mediaNoun(_ kinds: [String]) -> String {
            let known = kinds.map { [L.native_turns_known, L.native_turns_known_2, L.native_turns_known_3].contains($0) ? $0 : L.native_turns_known_4 }
            let plural = known.count > 1
            guard Set(known).count == 1 else { return L.native_turns_plural }
            switch known[0] {
            case "image": return plural ? L.native_turns_mediaNoun : L.native_turns_mediaNoun_2
            case "video": return plural ? L.native_turns_mediaNoun_3 : L.native_turns_mediaNoun_4
            case "document": return plural ? L.native_turns_mediaNoun_5 : L.native_turns_mediaNoun_6
            default: return plural ? L.native_turns_mediaNoun_7 : L.native_turns_mediaNoun_8
            }
        }

        // HappyAgentUserInputPrompt.tsx
        public static var question: String { L.native_turns_question }
        public static var chooseOne: String { L.native_turns_chooseOne }
        public static var chooseAny: String { L.native_turns_chooseAny }
        public static var submit: String { L.native_turns_submit }
        public static var answerNotSent: String { L.native_turns_answerNotSent }
    }
}
