package com.slopus.happy.stickers

import android.util.LruCache
import com.slopus.happy.data.DiskThread
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.io.File

/**
 * Stickers' bytes by digest, which never change: read once, kept in memory
 * while there is room and in [directory] (at most [DISK_LIMIT], the oldest
 * used gone first), so the picker opens on its pictures and a sticker just
 * sent is drawn from what was picked. [fetch] reads a path of the server;
 * at most [AT_ONCE] at a time, so a picker flung through hundreds never
 * crowds out the chat's own requests.
 */
class StickerImages(private val directory: File?, private val fetch: suspend (path: String) -> ByteArray) {
    private val memory = object : LruCache<String, ByteArray>(MEMORY_LIMIT) {
        override fun sizeOf(key: String, value: ByteArray) = value.size
    }
    private val requests = Semaphore(AT_ONCE)
    @Volatile private var trimmed = false

    /** [digest]'s bytes, read from here or [path] on the server. Throws where they can't be had. */
    suspend fun read(digest: String, path: String = StickerImage.path(digest)): ByteArray =
        held(digest) ?: requests.withPermit { held(digest) ?: fetch(path).also { keep(digest, it) } }

    /** [digest]'s bytes where the phone has them; null else. */
    suspend fun held(digest: String): ByteArray? {
        memory.get(digest)?.let { return it }
        val file = file(digest) ?: return null
        return withContext(Dispatchers.IO) { load(file) }?.also { memory.put(digest, it) }
    }

    /** Keeps bytes read another way (a message's own attachment). */
    suspend fun keep(digest: String, bytes: ByteArray) {
        memory.put(digest, bytes)
        val file = file(digest) ?: return
        withContext(Dispatchers.IO) { store(file, bytes) }
    }

    /** A digest is a file's name only when it is one: the server's word is never a path. */
    private fun file(digest: String): File? = directory?.takeIf { safe.matches(digest) }?.let { File(it, "$digest.webp") }

    private fun load(file: File): ByteArray? {
        DiskThread.check()
        return try {
            file.takeIf { it.exists() }?.readBytes()?.also { file.setLastModified(System.currentTimeMillis()) }
        } catch (_: Exception) {
            null
        }
    }

    private fun store(file: File, bytes: ByteArray) {
        DiskThread.check()
        try {
            val folder = file.parentFile ?: return
            folder.mkdirs()
            trim(folder)
            val temp = File(folder, "${file.name}.${java.util.UUID.randomUUID()}.tmp")
            temp.writeBytes(bytes)
            if (!temp.renameTo(file)) temp.delete()
        } catch (_: Exception) {
            // Read from the server again next time.
        }
    }

    /** Once a run: past the limit, what was used longest ago goes. */
    private fun trim(folder: File) {
        if (trimmed) return
        trimmed = true
        var kept = 0L
        folder.listFiles().orEmpty().sortedByDescending { it.lastModified() }.forEach { file ->
            kept += file.length()
            if (kept > DISK_LIMIT || file.name.endsWith(".tmp")) file.delete()
        }
    }

    private companion object {
        const val MEMORY_LIMIT = 16 * 1024 * 1024
        const val DISK_LIMIT = 64L * 1024 * 1024
        const val AT_ONCE = 6
        val safe = Regex("[A-Za-z0-9_-]{8,128}")
    }
}
