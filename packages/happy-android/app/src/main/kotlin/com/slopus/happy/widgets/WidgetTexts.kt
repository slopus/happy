package com.slopus.happy.widgets

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.data.WriteSeal
import java.io.File
import java.io.IOException
import java.security.MessageDigest
import kotlin.random.Random
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.selects.select
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext

/**
 * A text of one server's that every widget names by SHA-256, so that it
 * changes without a new app: the preambles it runs before a script
 * ([PREAMBLES], [Widget.preamble]) or the base styles it puts before a web
 * page ([PAGE_STYLES], [Widget.pageStyle]). Each is asked of that server
 * once, kept in [directory] under its hash, and never used unless its bytes
 * have it.
 */
class WidgetTexts(
    /** Where the server has them, by hash: [PREAMBLES] or [PAGE_STYLES]. */
    private val path: String,
    /** Null keeps none on disk. */
    private val directory: File?,
    private val seal: WriteSeal,
    /** The bytes at a path of the server. */
    private val ask: suspend (path: String) -> ByteArray,
    /** Reads the server's widgets again: it no longer has the hash they name. */
    private val reread: () -> Unit,
    private val log: (String, Throwable?) -> Unit = { message, e -> android.util.Log.w("Widgets", message, e) },
) {
    private class Asking {
        /** Held by the one that asks; the others find what it kept. */
        val lock = Mutex()
        var failures = 0
    }

    private val asking = HashMap<String, Asking>()
    /** The last one used, by its hash: what a full disk couldn't keep is still asked for once. */
    @Volatile private var last: Pair<String, String>? = null

    /** The hashes whose last try failed. */
    private val failing = MutableStateFlow(emptySet<String>())

    /**
     * The text [hash] names, or, where the server can't give it now, the
     * newest one held: the caller has something to draw with at once, and
     * keeps [text] asking for the next time. With none held it waits.
     */
    suspend fun textOrNewest(hash: String): String = coroutineScope {
        val right = async { text(hash) }
        val other = async {
            failing.first { hash in it }
            newest() ?: awaitCancellation()
        }
        select {
            right.onAwait { it }
            other.onAwait { it }
        }.also { coroutineContext.cancelChildren() }
    }

    /** The one used last. */
    private suspend fun newest(): String? = last?.second ?: withContext(Dispatchers.IO) {
        directory?.listFiles().orEmpty().sortedByDescending { it.lastModified() }.firstNotNullOfOrNull { file ->
            runCatching { file.readBytes() }.getOrNull()?.takeIf { hashOf(it) == file.name }?.decodeToString()
        }
    }

    /** The text [hash] names, from disk or else its server, asked again until it has it: cancelled once nobody waits. */
    suspend fun text(hash: String): String {
        kept(hash)?.let { return it }
        val asking = synchronized(asking) { asking.getOrPut(hash) { Asking() } }
        asking.lock.withLock {
            while (true) {
                kept(hash)?.let { return it }
                // Also for one that takes over from another that stopped waiting.
                if (asking.failures > 0) delay(pause(asking.failures))
                try {
                    val bytes = ask("$path/$hash")
                    if (hashOf(bytes) != hash) throw IOException("its bytes have another hash")
                    keep(hash, bytes)
                    asking.failures = 0
                    failing.update { it - hash }
                    return bytes.decodeToString().also { last = hash to it }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    log("Couldn't read $path/$hash", e)
                    if (e is AgentApiException && e.status == 404) reread()
                    asking.failures++
                    failing.update { it + hash }
                }
            }
        }
    }

    private suspend fun kept(hash: String): String? {
        last?.let { (held, text) -> if (held == hash) return text }
        val file = directory?.resolve(hash) ?: return null
        return withContext(Dispatchers.IO) {
            val bytes = runCatching { file.readBytes() }.getOrNull() ?: return@withContext null
            if (hashOf(bytes) != hash) {
                seal.write { file.delete() }
                return@withContext null
            }
            seal.write { file.setLastModified(System.currentTimeMillis()) }
            bytes.decodeToString().also { last = hash to it }
        }
    }

    private suspend fun keep(hash: String, bytes: ByteArray) = withContext(Dispatchers.IO) {
        val directory = directory ?: return@withContext
        try {
            seal.write {
                directory.mkdirs()
                val temp = directory.resolve("$hash.tmp")
                temp.writeBytes(bytes)
                if (!temp.renameTo(directory.resolve(hash))) temp.delete()
                directory.listFiles().orEmpty().sortedByDescending { it.lastModified() }.filter { it.name != hash }.drop(KEPT - 1).forEach { it.delete() }
            }
        } catch (e: IOException) {
            log("Couldn't keep $path/$hash", e)
        }
    }

    companion object {
        const val PREAMBLES = "${Widget.PATH}/preambles"
        const val PAGE_STYLES = "${Widget.PATH}/page-styles"
        /** How many are kept, the last used. */
        const val KEPT = 4
        private val HASH = Regex("[0-9a-f]{64}")

        /** [value] where it can be a hash: it names a file and a path. */
        fun hash(value: String?): String? = value?.takeIf(HASH::matches)

        fun hashOf(bytes: ByteArray): String = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

        /** 1 s after the first failure, doubling to 30 s, give or take a quarter. */
        private fun pause(failures: Int): Long {
            val base = (1_000L shl (failures - 1).coerceAtMost(5)).coerceAtMost(30_000)
            return base * 3 / 4 + Random.nextLong(base / 2)
        }
    }
}
