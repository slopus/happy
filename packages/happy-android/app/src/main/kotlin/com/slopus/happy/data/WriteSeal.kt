package com.slopus.happy.data

import java.util.concurrent.locks.ReentrantReadWriteLock
import kotlin.concurrent.read
import kotlin.concurrent.write

/**
 * Ends writing for good. What a connection keeps is deleted once it closes,
 * while a write of it may be under way, or about to begin, on another
 * thread: [close] waits for those begun, and [write] does nothing after it.
 */
class WriteSeal {
    private val lock = ReentrantReadWriteLock()
    private var closed = false

    /** Runs [block], unless closed: then null. */
    fun <T> write(block: () -> T): T? = lock.read { if (closed) null else block() }

    fun close() = lock.write { closed = true }
}
