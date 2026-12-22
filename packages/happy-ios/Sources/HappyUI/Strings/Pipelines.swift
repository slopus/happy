import Foundation
import HappyCore
import HappyWire

// A Happy Cloud server's pipelines, in desktop's words (HappyAgentPipelinesPage,
// PipelineRunsAcrossList, pipelinePresentation). happy-app has no pipelines,
// so en.ts has none of these; they stay English in every language, as the
// agent screens' others do.
extension Strings {
    enum Pipelines {
        static var title: String { L.native_pipelines_title }
        static var runs: String { L.native_pipelines_runs }
        static var loading: String { L.native_pipelines_loading }
        static var empty: String { L.native_pipelines_empty }
        static var unavailable: String { L.native_pipelines_unavailable }
        static var outOfDate: String { L.native_pipelines_outOfDate }
        static var runsLoading: String { L.native_pipelines_runsLoading }
        static var runsEmpty: String { L.native_pipelines_runsEmpty }
        static var runsUnlisted: String { L.native_pipelines_runsUnlisted }
        static var runsOutOfDate: String { L.native_pipelines_runsOutOfDate }
        static var runsLoadingMore: String { L.native_pipelines_runsLoadingMore }
        static var neverRun: String { L.native_pipelines_neverRun }
        static var disabled: String { L.native_pipelines_disabled }
        static var archived: String { L.native_pipelines_archived }

        nonisolated static func count(_ count: Int) -> String { L.native_pipelines_count(count: count) }
        nonisolated static func version(_ number: Int) -> String { L.native_pipelines_version(number: number) }

        nonisolated static func state(_ state: PipelineRunState) -> String {
            switch state {
            case .queued: L.native_pipelines_state_queued
            case .running: L.native_pipelines_state_running
            case .succeeded: L.native_pipelines_state_succeeded
            case .failed: L.native_pipelines_state_failed
            case .aborted: L.native_pipelines_state_aborted
            case .superseded: L.native_pipelines_state_superseded
            }
        }

        /// How a pipeline's newest run stands, on its row.
        nonisolated static func lastRun(_ state: PipelineRunState) -> String {
            switch state {
            case .queued: L.native_pipelines_lastRun_queued
            case .running: L.native_pipelines_lastRun_running
            default: L.native_pipelines_lastRun(state: "\(Self.state(state).lowercased())")
            }
        }

        /// Who started a run: an agent, or for a child the run and node it
        /// came from. `parent` names the parent's pipeline when that run is
        /// listed.
        nonisolated static func startedBy(_ run: PipelineRunListEntry, agent: (String) -> String?, parent: (String) -> String?) -> String {
            switch run.trigger {
            case .pipeline(let runId, let nodeId):
                if let name = parent(runId) { return L.native_pipelines_name(name: "\(name)", nodeId: "\(nodeId)") }
                return L.native_pipelines_startedBy(nodeId: "\(nodeId)")
            case .agent(let agentId):
                if run.parentRunId != nil { return L.native_pipelines_startedBy_2 }
                return agentId.flatMap(agent).map { L.native_pipelines_startedBy_3(flatMap: $0) } ?? L.native_pipelines_startedByAgent
            case nil:
                return run.parentRunId == nil ? L.native_pipelines_startedBy_4 : L.native_pipelines_startedBy_5
            }
        }

        /// How long something took, or has taken so far: `12s`, `4m 5s`,
        /// `2h 10m` (desktop's `elapsedTimeFormat`).
        nonisolated static func elapsed(_ milliseconds: Double) -> String {
            let seconds = Int(max(0, milliseconds) / 1000)
            if seconds < 60 { return L.native_pipelines_seconds(seconds: seconds) }
            let minutes = seconds / 60
            if minutes < 60 { return L.native_pipelines_minutes(minutes: minutes, seconds: seconds % 60) }
            return L.native_pipelines_elapsed(minutes: minutes / 60, minutes2: minutes % 60)
        }

        /// When, at a glance: `now`, `5m`, `3h`, a weekday within the week,
        /// then the day and month (desktop's `localAgoTime`).
        nonisolated static func ago(_ at: Date, now: Date, calendar: Calendar) -> String {
            let minutes = Int(max(0, now.timeIntervalSince(at)) / 60)
            if minutes < 1 { return L.native_pipelines_minutes_2 }
            if minutes < 60 { return L.native_pipelines_ago(minutes: minutes) }
            if minutes < 24 * 60 { return L.native_pipelines_ago_2(minutes: minutes / 60) }
            let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: at), to: calendar.startOfDay(for: now)).day ?? 0
            let formatter = DateFormatter()
            formatter.locale = AppLocalization.locale
            formatter.calendar = calendar
            formatter.timeZone = calendar.timeZone
            formatter.setLocalizedDateFormatFromTemplate(days < 7 ? "EEE" : "dM")
            return formatter.string(from: at)
        }

        // The run page.
        static var run: String { L.native_pipelines_run }
        static var runLoading: String { L.native_pipelines_runLoading }
        static var runMissing: String { L.native_pipelines_runMissing }
        static var runUnreadable: String { L.native_pipelines_runUnreadable }
        static var runOutOfDate: String { L.native_pipelines_runOutOfDate }
        static var graphUnavailable: String { L.native_pipelines_graphUnavailable }
        static var aborting: String { L.native_pipelines_aborting }
        static var abortTitle: String { L.native_pipelines_abortTitle }
        static var abortMessage: String { L.native_pipelines_abortMessage }
        static var abortConfirm: String { L.native_pipelines_abortConfirm }
        nonisolated static func abortFailed(_ message: String?) -> String { L.native_pipelines_abortFailed + (message ?? L.native_pipelines_abortFailed_2) }
        static var startedByLabel: String { L.native_pipelines_startedByLabel }
        static var group: String { L.native_pipelines_group }
        static var queuedAt: String { L.native_pipelines_queuedAt }
        static var startedAt: String { L.native_pipelines_startedAt }
        static var endedAt: String { L.native_pipelines_endedAt }
        static var nodes: String { L.native_pipelines_nodes }
        static var node: String { L.native_pipelines_node }
        static var nodeMissing: String { L.native_pipelines_nodeMissing }
        static var agent: String { L.native_pipelines_agent }
        static var pipeline: String { L.native_pipelines_pipeline }
        static var parentRun: String { L.native_pipelines_parentRun }
        static var childRuns: String { L.native_pipelines_childRuns }
        static var childRun: String { L.native_pipelines_childRun }
        static var input: String { L.native_pipelines_input }
        static var output: String { L.native_pipelines_output }
        static var result: String { L.native_pipelines_result }
        static var failure: String { L.native_pipelines_failure }
        static var noMessage: String { L.native_pipelines_noMessage }
        static var usage: String { L.native_pipelines_usage }
        static var cached: String { L.native_pipelines_cached }
        static var reasoning: String { L.native_pipelines_reasoning }
        static var notPriced: String { L.native_pipelines_notPriced }
        static var noInference: String { L.native_pipelines_noInference }
        static var computers: String { L.native_pipelines_computers }
        static var log: String { L.native_pipelines_log }
        static var logLive: String { L.native_pipelines_logLive }
        static var nodeSkipped: String { L.native_pipelines_nodeSkipped }
        static var nodePending: String { L.native_pipelines_nodePending }
        static var logLoading: String { L.native_pipelines_logLoading }
        static var logEmpty: String { L.native_pipelines_logEmpty }
        static var logOutOfDate: String { L.native_pipelines_logOutOfDate }
        static var showOutput: String { L.native_pipelines_showOutput }
        static var hideOutput: String { L.native_pipelines_hideOutput }
        static var outputCut: String { L.native_pipelines_outputCut }
        nonisolated static func dropped(_ count: Int) -> String { L.native_pipelines_dropped(count: count) }
        nonisolated static func runOf(version: Int) -> String { L.native_pipelines_runOf(version: version) }

        nonisolated static func nodeState(_ state: PipelineNodeRunState) -> String {
            switch state {
            case .pending: L.native_pipelines_nodeState_pending
            case .running: L.native_pipelines_nodeState_running
            case .succeeded: L.native_pipelines_nodeState_succeeded
            case .failed: L.native_pipelines_nodeState_failed
            case .skipped: L.native_pipelines_nodeState_skipped
            case .aborted: L.native_pipelines_nodeState_aborted
            }
        }

        /// What kind of step a node is: `Code`, `Agent · openai/gpt-6.1`, `Runs Build`.
        nonisolated static func kind(_ kind: String, model: String?, pipeline: String?) -> String {
            switch kind {
            case "agent": model.map { L.native_pipelines_kind(value: "\($0)") } ?? L.native_pipelines_kind_2
            case "pipeline": pipeline.map { L.native_pipelines_kind_3(value: "\($0)") } ?? L.native_pipelines_kind_4
            default: L.native_pipelines_kind_5
            }
        }

        /// What the cluster's failure codes mean, in a few words; a code an
        /// agent node made up reads as its words (`tests_failed` is "Tests failed").
        nonisolated static func failureTitle(_ code: String) -> String {
            let known = [
                "exception": L.native_pipelines_failureTitle, "type_error": L.native_pipelines_failureTitle_2, "invalid_output": L.native_pipelines_failureTitle_3,
                "output_too_large": L.native_pipelines_failureTitle_4, "timeout": L.native_pipelines_failureTitle_5, "compute_unavailable": L.native_pipelines_failureTitle_6,
                "permission_denied": L.native_pipelines_failureTitle_7, "unsupported": L.native_pipelines_failureTitle_8, "internal_error": L.native_pipelines_failureTitle_9,
                "no_output": L.native_pipelines_failureTitle_10, "agent_error": L.native_pipelines_failureTitle_11, "model_unavailable": L.native_pipelines_failureTitle_12,
                "child_failed": L.native_pipelines_failureTitle_13, "child_aborted": L.native_pipelines_failureTitle_14, "child_superseded": L.native_pipelines_failureTitle_15,
                "child_unavailable": L.native_pipelines_failureTitle_16, "cycle": L.native_pipelines_failureTitle_17, "too_deep": L.native_pipelines_failureTitle_18,
            ]
            if let title = known[code] { return title }
            let words = code.replacingOccurrences(of: "_", with: " ").trimmingCharacters(in: .whitespaces)
            return words.isEmpty ? L.native_pipelines_failureTitle_19 : words.prefix(1).uppercased() + words.dropFirst()
        }

        /// How a child run is tied to the run on screen: the nodes waiting on it.
        nonisolated static func childVia(_ nodeIds: [String]) -> String {
            switch nodeIds.count {
            case 0: L.native_pipelines_childVia_0
            case 1: L.native_pipelines_childVia_1(nodeIds: "\(nodeIds[0])")
            default: L.native_pipelines_childVia(dropLast: "\(nodeIds.dropLast().joined(separator: ", "))", nodeIds: "\(nodeIds.last ?? "")")
            }
        }

        nonisolated static func parentVia(_ trigger: PipelineRunTrigger?) -> String {
            if case .pipeline(_, let nodeId) = trigger { return L.native_pipelines_parentVia_pipeline(nodeId: "\(nodeId)") }
            return L.native_pipelines_parentVia
        }

        /// Where a run beside this one stands: how far through its nodes,
        /// and its newest status line while it runs.
        nonisolated static func progress(_ relative: PipelineRunRelative) -> String {
            switch relative.state {
            case .queued: return L.native_pipelines_progress_queued
            case .running:
                let count = relative.nodesTotal.map { L.native_pipelines_count_2(nodesEnded: "\(relative.nodesEnded)", value: "\($0)") }
                    ?? (L.native_pipelines_progress(nodesEnded: relative.nodesEnded))
                return relative.status.map { "\(count) · \($0.text)" } ?? count
            default: return state(relative.state)
            }
        }

        /// A status line's progress, as a percentage.
        nonisolated static func percent(_ progress: Double) -> String { "\(Int((progress * 100).rounded()))%" }

        /// A token count at a glance: `840`, `12.4k`, `3.1M`.
        nonisolated static func tokens(_ count: Double) -> String {
            if count < 1_000 { return "\(Int(count.rounded()))" }
            if count < 1_000_000 { return String(format: count < 10_000 ? L.native_pipelines_tokens : L.native_pipelines_tokens_2, count / 1_000) }
            return String(format: "%.1fM", count / 1_000_000)
        }

        nonisolated static func tokensInOut(input: Double, output: Double) -> String { L.native_pipelines_tokensInOut(input: "\(tokens(input))", output: "\(tokens(output))") }

        /// US dollars to the cent, and a hint below a cent.
        nonisolated static func cost(_ usd: Double) -> String {
            if usd == 0 { return "$0.00" }
            if usd < 0.01 { return "< $0.01" }
            return String(format: "$%.2f", usd)
        }

        nonisolated static func costOf(_ usage: [PipelineModelUsage]) -> String {
            let priced = usage.compactMap(\.costUsd)
            if priced.isEmpty { return notPriced }
            return cost(priced.reduce(0, +)) + (priced.count < usage.count ? L.native_pipelines_costOf : "")
        }

        nonisolated static func lease(_ lease: PipelineLease, now: Date, calendar: Calendar) -> String {
            if let released = lease.releasedAt {
                return L.native_pipelines_released(computerId: "\(lease.computerId)", ago: "\(ago(Date(timeIntervalSince1970: released / 1000), now: now, calendar: calendar))")
            }
            return L.native_pipelines_lease(computerId: "\(lease.computerId)", lease: "\(lease.holders.isEmpty ? "nobody" : lease.holders.joined(separator: ", "))")
        }

        /// A command's state, as its row ends: `Running`, `Aborted`, `Exit 1`.
        nonisolated static func commandState(_ command: PipelineLogCommand) -> String {
            switch command.state {
            case "running": L.native_pipelines_commandState
            case "aborted": L.native_pipelines_commandState_2
            default: L.native_pipelines_commandState_3(map: "\(command.exitCode.map(String.init) ?? "?")")
            }
        }

        nonisolated static func toolState(_ state: String) -> String {
            switch state {
            case "running": L.native_pipelines_toolState
            case "ok": L.native_pipelines_toolState_2
            default: L.native_pipelines_toolState_3
            }
        }

        /// How long a command or call took: `350ms` under a second.
        nonisolated static func duration(_ milliseconds: Double?) -> String? {
            guard let milliseconds else { return nil }
            return milliseconds < 1000 ? L.native_pipelines_duration(milliseconds: "\(Int(milliseconds))") : elapsed(milliseconds)
        }

        /// When, exactly: the time today, else the day and time.
        nonisolated static func moment(_ at: Date, now: Date, calendar: Calendar) -> String {
            let formatter = DateFormatter()
            formatter.locale = AppLocalization.locale
            formatter.calendar = calendar
            formatter.timeZone = calendar.timeZone
            formatter.setLocalizedDateFormatFromTemplate(calendar.isDate(at, inSameDayAs: now) ? "jms" : "MMMdjm")
            return formatter.string(from: at)
        }

        /// A JSON value as it reads, indented; `null` for nothing.
        nonisolated static func value(_ value: JSONValue?) -> String {
            guard let value else { return L.native_pipelines_value }
            if case .string(let text) = value { return text.contains("\n") ? text : (try? value.encodedString()) ?? text }
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]
            return (try? encoder.encode(value)).flatMap { String(data: $0, encoding: .utf8) } ?? "null"
        }

        // The pipeline page, its versions' and its nodes' definitions.
        static var pipelineLoading: String { L.native_pipelines_pipelineLoading }
        static var pipelineMissing: String { L.native_pipelines_pipelineMissing }
        static var archivedNote: String { L.native_pipelines_archivedNote }
        static var pipelineUnreadable: String { L.native_pipelines_pipelineUnreadable }
        static var pipelineOutOfDate: String { L.native_pipelines_pipelineOutOfDate }
        static var definitionLoading: String { L.native_pipelines_definitionLoading }
        static var definitionUnreadable: String { L.native_pipelines_definitionUnreadable }
        static var status: String { L.native_pipelines_status }
        static var enabled: String { L.native_pipelines_enabled }
        static var disabledNote: String { L.native_pipelines_disabledNote }
        static var description: String { L.native_pipelines_description }
        static var createdBy: String { L.native_pipelines_createdBy }
        static var updated: String { L.native_pipelines_updated }
        static var latest: String { L.native_pipelines_latest }
        static var versions: String { L.native_pipelines_versions }
        static var versionsLoading: String { L.native_pipelines_versionsLoading }
        static var versionNoMessage: String { L.native_pipelines_versionNoMessage }
        static var digest: String { L.native_pipelines_digest }
        static var concurrency: String { L.native_pipelines_concurrency }
        static var startedByHeading: String { L.native_pipelines_startedByHeading }
        static var noTrigger: String { L.native_pipelines_noTrigger }
        static var rawSchema: String { L.native_pipelines_rawSchema }
        static var graph: String { L.native_pipelines_graph }
        static var root: String { L.native_pipelines_root }
        static var endsRun: String { L.native_pipelines_endsRun }
        static var permissions: String { L.native_pipelines_permissions }
        static var ceiling: String { L.native_pipelines_ceiling }
        static var nothingGranted: String { L.native_pipelines_nothingGranted }
        static var nothingGrantedNote: String { L.native_pipelines_nothingGrantedNote }
        static var nodeNothingGranted: String { L.native_pipelines_nodeNothingGranted }
        static var compute: String { L.native_pipelines_compute }
        static var source: String { L.native_pipelines_source }
        static var instructions: String { L.native_pipelines_instructions }
        static var lastRunLabel: String { L.native_pipelines_lastRunLabel }
        static var thisPipelineRunsEmpty: String { L.native_pipelines_thisPipelineRunsEmpty }

        /// How runs of it share the cluster, in plain words (desktop's `CONCURRENCY_TEXT`).
        nonisolated static func mode(_ mode: PipelineDefinition.Mode) -> (title: String, detail: String) {
            switch mode {
            case .independent: (L.native_pipelines_mode_independent, L.native_pipelines_mode_independent_2)
            case .supersede: (L.native_pipelines_mode_supersede, L.native_pipelines_mode_supersede_2)
            case .queue: (L.native_pipelines_mode_queue, L.native_pipelines_mode_queue_2)
            }
        }

        nonisolated static func group(_ group: String?) -> (title: String, detail: String) {
            guard let group else { return (L.native_pipelines_group_2, L.native_pipelines_group_3) }
            return (L.native_pipelines_group_4(group: "\(group)"), L.native_pipelines_group_5)
        }

        static var batching: (String, String) { (L.native_pipelines_batching, L.native_pipelines_batching_2) }

        nonisolated static func versionTitle(_ number: Int, latest: Bool) -> String { latest ? L.native_pipelines_versionTitle(number: number) : L.native_pipelines_versionTitle_2(number: number) }

        /// What a pipeline result's row in a chat names: `Deploy preview · version 7`.
        nonisolated static func notice(name: String, version: Int?) -> String {
            version.map { L.native_pipelines_notice(name: name, value: "\($0)") } ?? name
        }

        /// Who made the pipeline: `You`, a teammate's name, or `Someone`.
        nonisolated static func creator(_ id: String, people: [String: String], me: String?) -> String {
            id == me ? L.native_pipelines_creator : people[id] ?? L.native_pipelines_creator_2
        }

        /// Who published a version, by name where this app knows it: `By you`, `By Olga’s agent`.
        nonisolated static func author(_ author: PipelineAuthor?, agents: [String: String], people: [String: String], me: String?) -> String {
            func person(_ id: String?) -> String? {
                guard let id else { return nil }
                if id == me { return L.native_pipelines_person }
                return people[id]
            }
            switch author {
            case .user(let id)?: return L.native_pipelines_author_user + (person(id) ?? L.native_pipelines_author_user_2)
            case .agent(let agentId, let user)?:
                if let name = agents[agentId], !name.isEmpty { return L.native_pipelines_name_2(name: "\(name)") }
                guard let name = person(user) else { return L.native_pipelines_name_3 }
                return name == L.native_pipelines_person ? L.native_pipelines_author : L.native_pipelines_author_2(name: "\(name)")
            case nil: return L.native_pipelines_author_nil
            }
        }

        /// A type in a few plain words: `text`, `list of whole number`, `one of "a", "b"`, `… or null`.
        nonisolated static func type(_ type: PipelineType) -> String {
            var text: String
            if let values = type.values, !values.isEmpty {
                text = L.native_pipelines_values + values.joined(separator: ", ")
            } else {
                switch type.kind {
                case .string: text = L.native_pipelines_type_string
                case .number: text = L.native_pipelines_type_number
                case .integer: text = L.native_pipelines_type_integer
                case .boolean: text = L.native_pipelines_type_boolean
                case .null: text = L.native_pipelines_type_null
                case .array: text = L.native_pipelines_type_array + (type.items.first.map { Self.type($0) } ?? L.native_pipelines_type_array_2)
                case .object: text = type.fields.isEmpty ? L.native_pipelines_type_object : L.native_pipelines_type_object_2
                }
            }
            return type.nullable ? text + L.native_pipelines_type : text
        }

        nonisolated static func requirement(_ required: Bool) -> String { required ? L.native_pipelines_requirement : L.native_pipelines_requirement_2 }
        nonisolated static func outputPresence(_ required: Bool) -> String { required ? L.native_pipelines_outputPresence : L.native_pipelines_outputPresence_2 }
        nonisolated static func nodesCount(_ count: Int) -> String { L.native_pipelines_nodesCount(count: count) }
        nonisolated static func versionsCount(_ count: Int) -> String { L.native_pipelines_versionsCount(count: count) }
        nonisolated static func wholeType(_ type: PipelineType) -> String { L.native_pipelines_wholeType + Self.type(type) }

        /// What a node does: `Code`, `Agent · openai/gpt-6.1 · high effort`, `Runs Build and sign`.
        nonisolated static func definitionKind(_ node: PipelineDefinitionNode, pipeline: String?) -> String {
            switch node.kind {
            case "agent": return [L.native_pipelines_definitionKind, node.model, node.effort.map { L.native_pipelines_definitionKind_2(value: "\($0)") }].compactMap { $0 }.joined(separator: " · ")
            case "pipeline": return L.native_pipelines_definitionKind_3 + (pipeline ?? L.native_pipelines_definitionKind_4)
            default: return L.native_pipelines_definitionKind_5
            }
        }

        /// Where a node leads: `On success → b, c · On failure → d`, or that the run ends there.
        nonisolated static func leads(success: [String], failure: [String]) -> String {
            var parts: [String] = []
            if !success.isEmpty { parts.append(L.native_pipelines_leads + success.joined(separator: ", ")) }
            if !failure.isEmpty { parts.append(L.native_pipelines_leads_2 + failure.joined(separator: ", ")) }
            return parts.isEmpty ? endsRun : parts.joined(separator: " · ")
        }

        /// A permission set, one line per kind of grant it holds.
        nonisolated static func grants(_ permissions: PipelinePermissions, name: (String, String) -> String) -> [(title: String, detail: String)] {
            func list(_ kind: String, _ ids: [String]) -> String { ids.map { name(kind, $0) }.joined(separator: ", ") }
            func grants(_ kind: String, _ grants: [PipelinePermissions.Grant]) -> String {
                grants.map { "\(name(kind, $0.id)) (\($0.access == "write" ? L.native_pipelines_readWrite : L.native_pipelines_readOnly))" }.joined(separator: ", ")
            }
            var lines: [(String, String)] = []
            if !permissions.vaults.isEmpty { lines.append((L.native_pipelines_grants, grants(L.native_pipelines_grants_2, permissions.vaults))) }
            if !permissions.secrets.isEmpty { lines.append((L.native_pipelines_grants_3, list(L.native_pipelines_grants_4, permissions.secrets))) }
            if !permissions.repositories.isEmpty { lines.append((L.native_pipelines_grants_5, grants(L.native_pipelines_grants_6, permissions.repositories))) }
            if !permissions.agents.isEmpty { lines.append((L.native_pipelines_grants_7, list(L.native_pipelines_grants_8, permissions.agents))) }
            if !permissions.pipelines.isEmpty { lines.append((L.native_pipelines_grants_9, list(L.native_pipelines_grants_10, permissions.pipelines))) }
            if !permissions.tools.isEmpty { lines.append((L.native_pipelines_grants_11, permissions.tools.joined(separator: ", "))) }
            if !permissions.egressHosts.isEmpty { lines.append((L.native_pipelines_grants_12, permissions.egressHosts.joined(separator: ", "))) }
            if let compute = permissions.compute, !(compute.pools.isEmpty && compute.computers.isEmpty) {
                var parts: [String] = []
                if !compute.pools.isEmpty { parts.append(L.native_pipelines_compute_2 + compute.pools.joined(separator: ", ")) }
                if !compute.computers.isEmpty { parts.append(L.native_pipelines_compute_3 + compute.computers.joined(separator: ", ")) }
                if let most = compute.maxLeases { parts.append(L.native_pipelines_most(most: "\(most)")) }
                lines.append((L.native_pipelines_compute_4, parts.joined(separator: " · ")))
            }
            return lines
        }

        /// A node's leases: what it acquires, uses and hands on.
        nonisolated static func leases(_ node: PipelineDefinitionNode) -> [(title: String, detail: String)] {
            var lines: [(String, String)] = []
            if !node.acquire.isEmpty {
                lines.append((L.native_pipelines_leases, node.acquire.map { lease in
                    lease.pool.map { L.native_pipelines_leases_2(name: "\(lease.name)", value: "\($0)") } ?? lease.computer.map { L.native_pipelines_leases_3(name: "\(lease.name)", value: "\($0)") } ?? lease.name
                }.joined(separator: ", ")))
            }
            if !node.uses.isEmpty { lines.append((L.native_pipelines_leases_4, node.uses.joined(separator: ", "))) }
            if !node.passes.isEmpty { lines.append((L.native_pipelines_leases_5, node.passes.joined(separator: ", "))) }
            return lines
        }

        /// Seconds as the largest whole unit that fits: `10 min`, `1 h`, `90 s`.
        nonisolated static func seconds(_ seconds: Int) -> String {
            if seconds % 3600 == 0 { return L.native_pipelines_seconds_2(seconds: seconds / 3600) }
            if seconds % 60 == 0 { return L.native_pipelines_seconds_3(seconds: seconds / 60) }
            return L.native_pipelines_seconds_4(seconds: seconds)
        }

        nonisolated static func join(_ join: String) -> String { join == "any" ? L.native_pipelines_join : L.native_pipelines_join_2 }
        static var timesOut: String { L.native_pipelines_timesOut }
        static var runsWhen: String { L.native_pipelines_runsWhen }
        static var childPipeline: String { L.native_pipelines_childPipeline }
    }
}
