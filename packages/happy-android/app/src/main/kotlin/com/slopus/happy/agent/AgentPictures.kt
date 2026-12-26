package com.slopus.happy.agent

import com.slopus.happy.data.DiskThread
import com.slopus.happy.media.PictureQueue
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.ConcurrentHashMap

/**
 * Pictures the agent serves (bots' avatars, project pictures), read once
 * over the tunnel and kept by path and ThumbHash: in memory, so a row
 * scrolled back into view draws at once, and in [directory], so the next
 * start and an offline home draw them without asking. A changed picture
 * comes with a new ThumbHash and is read again. What isn't kept is read in
 * its turn ([queue]), by where the reader draws it
 * ([com.slopus.happy.media.PicturePlace]).
 */
class AgentPictures(
    private val connectionId: String,
    /** Where the pictures are kept on disk, one file each; null keeps them in memory only. */
    private val directory: File? = null,
    private val queue: PictureQueue = PictureQueue(),
    /** Reads what may not be a picture ([file]); null reads it as one. */
    private val fetchFile: (suspend (path: String) -> ByteArray)? = null,
    private val fetch: suspend (path: String) -> ByteArray,
) {
    private val kept = ConcurrentHashMap<String, ByteArray>()

    /** What [path] at [thumbhash] is kept under, here and in the image loader's memory cache. */
    fun key(path: String, thumbhash: String?) = "agent/$connectionId$path#${thumbhash.orEmpty()}"

    fun kept(path: String, thumbhash: String?): ByteArray? = kept[key(path, thumbhash)]

    /** What this phone keeps of [path] at [thumbhash], in memory or on disk; nothing is asked of the server. */
    suspend fun held(path: String, thumbhash: String?): ByteArray? = held(key(path, thumbhash))

    suspend fun read(path: String, thumbhash: String?): ByteArray {
        val key = key(path, thumbhash)
        return held(key) ?: queue.read(key) { kept[key] ?: keep(key, fetch(path)) }
    }

    /** A recording served beside the pictures (a plugin guide's), kept as they are but read at once: it may take minutes. */
    suspend fun file(path: String, thumbhash: String?): ByteArray {
        val key = key(path, thumbhash)
        return held(key) ?: keep(key, (fetchFile ?: fetch)(path))
    }

    private fun file(key: String): File? = directory?.let { File(it, "picture-${digest(key)}.bin") }

    private suspend fun held(key: String): ByteArray? {
        kept[key]?.let { return it }
        val file = file(key) ?: return null
        return withContext(Dispatchers.IO) { readFile(file) }?.also { kept[key] = it }
    }

    private suspend fun keep(key: String, bytes: ByteArray): ByteArray {
        kept[key] = bytes
        file(key)?.let { withContext(Dispatchers.IO) { writeFile(it, bytes) } }
        return bytes
    }

    private fun readFile(file: File): ByteArray? {
        DiskThread.check()
        return try {
            file.takeIf { it.exists() }?.readBytes()
        } catch (_: Exception) {
            null
        }
    }

    private fun writeFile(file: File, bytes: ByteArray) {
        DiskThread.check()
        try {
            file.parentFile?.mkdirs()
            val temp = File(file.path + ".tmp")
            temp.writeBytes(bytes)
            if (!temp.renameTo(file)) temp.delete()
        } catch (_: Exception) {
            // Read over the tunnel again next time.
        }
    }

    private fun digest(key: String): String =
        MessageDigest.getInstance("SHA-256").digest(key.toByteArray()).take(16).joinToString("") { "%02x".format(it) }
}
