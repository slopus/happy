import Foundation

/// The calling thread's own CPU time, in nanoseconds: what a synchronous
/// microbenchmark costs, not how long a busy machine kept it off a core.
public func threadCPUNanoseconds() -> UInt64 {
    var time = timespec()
    clock_gettime(CLOCK_THREAD_CPUTIME_ID, &time)
    return UInt64(time.tv_sec) * 1_000_000_000 + UInt64(time.tv_nsec)
}
