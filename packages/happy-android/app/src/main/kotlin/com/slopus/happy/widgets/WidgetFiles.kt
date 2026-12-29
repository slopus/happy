package com.slopus.happy.widgets

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.data.WriteSeal
import com.slopus.happy.media.PictureQueue
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/**
 * The files of one server's widgets, pictures and web pages, kept in
 * [directory] by their digest (the SHA-256 of their bytes): whichever widget,
 * position or version names a digest, it is asked for once and never checked
 * again. Past [limit] bytes the least recently shown go first.
 */
class WidgetFiles(
    /** Null keeps none on disk. */
    private val directory: File?,
    private val seal: WriteSeal,
    private val queue: PictureQueue,
    /** The bytes at a path of the server. */
    private val ask: suspend (path: String) -> ByteArray,
    /** Reads the server's widgets again: another file is where they said this one was. */
    private val reread: () -> Unit,
    private val limit: Long = LIMIT,
    private val log: (String, Throwable?) -> Unit = { message, e -> android.util.Log.w("Widgets", message, e) },
) {
    /** The file with [digest], from disk or else at [path], which names the digest too; null where it can't be had now. */
    suspend fun read(path: String, digest: String): ByteArray? {
        val name = WidgetTexts.hash(digest) ?: return null
        kept(name)?.let { return it }
        return try {
            queue.read("widget-file/$name") {
                // Another read of it may have ended since.
                kept(name) ?: ask(path).also { bytes ->
                    if (WidgetTexts.hashOf(bytes) != name) throw IOException("its bytes have another digest")
                    keep(name, bytes)
                }
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            log("Couldn't read a widget's file", e)
            if (e is AgentApiException && e.status == 404) reread()
            null
        }
    }

    private suspend fun kept(name: String): ByteArray? {
        val file = directory?.resolve(name) ?: return null
        return withContext(Dispatchers.IO) {
            runCatching { file.readBytes() }.getOrNull()?.also { seal.write { file.setLastModified(System.currentTimeMillis()) } }
        }
    }

    private suspend fun keep(name: String, bytes: ByteArray) = withContext(Dispatchers.IO) {
        val directory = directory ?: return@withContext
        try {
            seal.write {
                directory.mkdirs()
                val temp = directory.resolve("$name.tmp")
                temp.writeBytes(bytes)
                if (!temp.renameTo(directory.resolve(name))) temp.delete()
                var held = bytes.size.toLong()
                for (file in directory.listFiles().orEmpty().filter { it.name != name }.sortedByDescending { it.lastModified() }) {
                    held += file.length()
                    if (held > limit) file.delete()
                }
            }
        } catch (e: IOException) {
            log("Couldn't keep a widget's file", e)
        }
    }

    companion object {
        /** A widget holds at most 12 MiB. */
        const val LIMIT = 128L * 1024 * 1024
    }
}
