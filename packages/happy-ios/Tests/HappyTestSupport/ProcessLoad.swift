#if canImport(Darwin)
import Darwin
import Foundation

/// How much this process holds now: its threads and its memory.
public enum ProcessLoad {
    /// How many threads it has, or how many go by `name`.
    public static func threads(named name: String? = nil) -> Int {
        var list: thread_act_array_t?
        var count: mach_msg_type_number_t = 0
        guard task_threads(mach_task_self_, &list, &count) == KERN_SUCCESS, let list else { return 0 }
        defer { vm_deallocate(mach_task_self_, vm_address_t(UInt(bitPattern: list)), vm_size_t(Int(count) * MemoryLayout<thread_t>.stride)) }
        var found = 0
        for index in 0..<Int(count) {
            defer { mach_port_deallocate(mach_task_self_, list[index]) }
            guard let name else { found += 1; continue }
            guard let thread = pthread_from_mach_thread_np(list[index]) else { continue }
            var words = [CChar](repeating: 0, count: 64)
            pthread_getname_np(thread, &words, words.count)
            if String(cString: words) == name { found += 1 }
        }
        return found
    }

    /// Its physical footprint in MB, what the system holds an app to.
    public static func footprint() -> Double {
        var info = task_vm_info_data_t()
        var count = mach_msg_type_number_t(MemoryLayout<task_vm_info_data_t>.size / MemoryLayout<natural_t>.size)
        let read = withUnsafeMutablePointer(to: &info) { pointer in
            pointer.withMemoryRebound(to: integer_t.self, capacity: Int(count)) { task_info(mach_task_self_, task_flavor_t(TASK_VM_INFO), $0, &count) }
        }
        return read == KERN_SUCCESS ? Double(info.phys_footprint) / 1_048_576 : 0
    }
}
#endif
