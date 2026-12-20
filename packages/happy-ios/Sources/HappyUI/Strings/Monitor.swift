import Foundation
import HappyCore

// Happy Desktop's System Monitor's words, as its machine overview says
// them. happy-app has no System Monitor, so en.ts has none; they stay
// English in every language, as the agent screens' others do.
extension Strings {
    enum Monitor {
        static var title: String { L.native_monitor_title }
        /// Settings' System Monitor, on a computer with none to read.
        static var none: String { L.native_monitor_none }
        /// Settings' System Monitor, the computer not reached to ask.
        static var unreadable: String { L.native_monitor_unreadable }
        static var overview: String { L.native_monitor_overview }
        static var waitingHost: String { L.native_monitor_waitingHost }
        static var unreachable: String { L.native_monitor_unreachable }

        nonisolated static func status(_ status: SystemMonitorFeed.Status) -> String {
            switch status {
            case .loading: L.native_monitor_status_loading
            case .ready: L.native_monitor_status_ready
            case .reconnecting: L.native_monitor_status_reconnecting
            case .missing: L.native_monitor_status_missing
            case .unsupported: L.native_monitor_status_unsupported
            }
        }

        /// The status as short as the host card's line wants it.
        nonisolated static func shortStatus(_ status: SystemMonitorFeed.Status) -> String {
            switch status {
            case .loading: L.native_monitor_shortStatus_loading
            case .ready: L.native_monitor_shortStatus_ready
            case .reconnecting: L.native_monitor_shortStatus_reconnecting
            case .missing: L.native_monitor_shortStatus_missing
            case .unsupported: L.native_monitor_shortStatus_unsupported
            }
        }

        static let cpu = "CPU"
        static let gpu = "GPU"
        static var memory: String { L.native_monitor_memory }
        static var disk: String { L.native_monitor_disk }
        static var processes: String { L.native_monitor_processes }

        static var waitingCPU: String { L.native_monitor_waitingCPU }
        static var waitingGPU: String { L.native_monitor_waitingGPU }
        static var noGPU: String { L.native_monitor_noGPU }
        static var gpuUnavailable: String { L.native_monitor_gpuUnavailable }
        static var gpuWaiting: String { L.native_monitor_gpuWaiting }
        static var waitingMemory: String { L.native_monitor_waitingMemory }
        static var noVolumes: String { L.native_monitor_noVolumes }

        static var logicalCores: String { L.native_monitor_logicalCores }
        static var frequency: String { L.native_monitor_frequency }
        static var temperature: String { L.native_monitor_temperature }
        static var videoMemory: String { L.native_monitor_videoMemory }
        static var power: String { L.native_monitor_power }
        static var physicalUsed: String { L.native_monitor_physicalUsed }
        static var available: String { L.native_monitor_available }
        static var cached: String { L.native_monitor_cached }
        static var swap: String { L.native_monitor_swap }
        static var read: String { L.native_monitor_read }
        static var write: String { L.native_monitor_write }
        static var readIO: String { L.native_monitor_readIO }
        static var writeIO: String { L.native_monitor_writeIO }
        static var unknownFileSystem: String { L.native_monitor_unknownFileSystem }

        nonisolated static func memorySubtitle(_ total: String) -> String { L.native_monitor_memorySubtitle(total: total) }
        nonisolated static func diskSubtitle(used: String, total: String) -> String { L.native_monitor_diskSubtitle(used: used, total: total) }
        nonisolated static func free(_ bytes: String) -> String { L.native_monitor_free(bytes: bytes) }
        nonisolated static func host(os: String, arch: String, uptime: String) -> String { L.native_monitor_host(os: os, arch: arch, uptime: uptime) }

        static var filter: String { L.native_monitor_filter }
        static var sort: String { L.native_monitor_sort }
        static var waitingProcesses: String { L.native_monitor_waitingProcesses }
        static var processesUnavailable: String { L.native_monitor_processesUnavailable }
        static var processesUnavailableNote: String { L.native_monitor_processesUnavailableNote }
        static var noMatches: String { L.native_monitor_noMatches }
        static var noProcesses: String { L.native_monitor_noProcesses }
        static var lastSample: String { L.native_monitor_lastSample }

        nonisolated static func processCount(total: Int, threads: Int?) -> String {
            let processes = L.native_monitor_processes_2(total: "\(MonitorFormat.count(total))")
            return threads.map { L.native_monitor_processes_3(processes: "\(processes)", count: "\(MonitorFormat.count($0))") } ?? processes
        }

        nonisolated static func column(_ column: ProcessTable.Column) -> String {
            switch column {
            case .pid: "PID"
            case .name: L.native_monitor_column_name
            case .user: L.native_monitor_column_user
            case .cpu: "CPU"
            case .memory: L.native_monitor_column_memory
            case .state: L.native_monitor_column_state
            case .threads: L.native_monitor_column_threads
            }
        }

        nonisolated static func processMeta(_ process: SystemMonitorSample.Process) -> String {
            var parts = ["PID \(process.pid)"]
            if let user = process.user { parts.append(user) }
            if let state = process.state { parts.append(state) }
            if let threads = process.threads { parts.append(L.native_monitor_threads(threads: threads)) }
            return parts.joined(separator: " · ")
        }

        nonisolated static func shown(_ count: Int, of total: Int) -> String {
            L.native_monitor_shown(count: count, total: total)
        }

        nonisolated static func activity(seconds: Int?) -> String {
            seconds.map { L.native_monitor_activity(value: "\($0)") } ?? L.native_monitor_activity_2
        }

        nonisolated static func sampled(_ time: String?, every seconds: Double) -> String {
            guard let time else { return L.native_monitor_sampled }
            let interval = seconds.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(seconds)) : String(seconds)
            return L.native_monitor_sampled_2(time: "\(time)", interval: "\(interval)")
        }
    }
}
