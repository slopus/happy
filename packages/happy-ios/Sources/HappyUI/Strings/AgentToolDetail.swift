import Foundation
import HappyCore

// A Happy Agent tool call's own screen, in desktop's words where its
// ToolCallPreview has them ("Terminal", "File edit", "Tool call", the
// status), and this app's own for the rest. A workspace's changes reuse
// the Changes screen's words.

extension Strings {
    enum ToolDetail {
        // ToolCallPreview.tsx `presentationTitle`
        static var terminal: String { L.native_toolDetail_terminal }
        static var fileEdit: String { L.native_toolDetail_fileEdit }
        static var toolCall: String { L.native_toolDetail_toolCall }
        static var exploration: String { L.native_toolDetail_exploration }
        static var search: String { L.native_toolDetail_search }
        static var web: String { L.native_toolDetail_web }
        static var subagent: String { L.native_toolDetail_subagent }
        static var plan: String { L.native_toolDetail_plan }
        static var message: String { L.native_toolDetail_message }
        static var question: String { L.native_toolDetail_question }
        static var compaction: String { L.native_toolDetail_compaction }
        static var media: String { L.native_toolDetail_media }

        // ToolCallPreview.tsx `statusLabel`
        static var running: String { L.native_toolDetail_running }
        static var completed: String { L.native_toolDetail_completed }
        static var failed: String { L.native_toolDetail_failed }

        static var command: String { L.native_toolDetail_command }
        static var input: String { L.native_toolDetail_input }
        static var output: String { L.native_toolDetail_output }
        static var result: String { L.native_toolDetail_result }
        static var error: String { L.native_toolDetail_error }
        static var arguments: String { L.native_toolDetail_arguments }
        static var prompt: String { L.native_toolDetail_prompt }
        static var content: String { L.native_toolDetail_content }
        static var explanation: String { L.native_toolDetail_explanation }
        static var sources: String { L.native_toolDetail_sources }
        static var operations: String { L.native_toolDetail_operations }
        static var questions: String { L.native_toolDetail_questions }
        static var patch: String { L.native_toolDetail_patch }
        static var files: String { L.native_toolDetail_files }
        static var review: String { L.native_toolDetail_review }
        static var noOutput: String { L.native_toolDetail_noOutput }
        static var noAnswer: String { L.native_toolDetail_noAnswer }
        static var loading: String { L.native_toolDetail_loading }
        /// A plan's line in the chat.
        static func planProgress(done: Int, of total: Int) -> String { L.native_toolDetail_planProgress(done: done, total: total) }

        static var listed: String { L.native_toolDetail_listed }
        static var read: String { L.native_toolDetail_read }
        static var searched: String { L.native_toolDetail_searched }

        static func omittedFiles(_ count: Int) -> String { L.native_toolDetail_omittedFiles(count: count) }
        static func omittedLines(_ count: Int) -> String { L.native_toolDetail_omittedLines(count: count) }

        // The automatic reviewer (API.md "review").
        static var allowed: String { L.native_toolDetail_allowed }
        static var denied: String { L.native_toolDetail_denied }
        static var unproven: String { L.native_toolDetail_unproven }
        static var decision: String { L.native_toolDetail_decision }
        static var risk: String { L.native_toolDetail_risk }
        static var authorization: String { L.native_toolDetail_authorization }
        static var access: String { L.native_toolDetail_access }
        static var fullAccess: String { L.native_toolDetail_fullAccess }
        static var sandboxed: String { L.native_toolDetail_sandboxed }
        static var reason: String { L.native_toolDetail_reason }
        static var timedOut: String { L.native_toolDetail_timedOut }
        static var unavailable: String { L.native_toolDetail_unavailable }

        static func kind(_ kind: HappyCore.ToolDetail.Kind) -> String {
            switch kind {
            case .terminal: terminal
            case .fileEdit: fileEdit
            case .exploration: exploration
            case .search: search
            case .web: web
            case .subagent: subagent
            case .plan: plan
            case .message: message
            case .question: question
            case .compaction: compaction
            case .media: media
            case .tool: toolCall
            }
        }

        static func status(_ status: HappyCore.ToolDetail.Status) -> String {
            switch status {
            case .running: running
            case .completed: completed
            case .failed: failed
            }
        }

        static func title(_ title: HappyCore.ToolDetail.Title) -> String {
            switch title {
            case .command: command
            case .input: input
            case .output: output
            case .result: result
            case .error: error
            case .arguments: arguments
            case .prompt: prompt
            case .message: message
            case .description: L.native_toolDetail_title_description
            case .content: content
            case .plan: plan
            case .explanation: explanation
            case .sources: sources
            case .operations: operations
            case .questions: questions
            case .patch: patch
            case .files: files
            case .review: review
            }
        }

        /// "high" → "High".
        static func level(_ value: String) -> String {
            value.prefix(1).uppercased() + value.dropFirst()
        }
    }

    enum WorkspaceChanges {
        static var changes: String { L.native_workspaceChanges_changes }
        static func summary(files: Int, insertions: Int, deletions: Int) -> String {
            var parts = [L.native_workspaceChanges_files(count: files)]
            if insertions > 0 { parts.append("+\(insertions)") }
            if deletions > 0 { parts.append("\u{2212}\(deletions)") }
            return parts.joined(separator: " ")
        }
        static var noRepository: String { L.native_workspaceChanges_noRepository }
    }
}
