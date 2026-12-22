package com.slopus.happy.share

import android.content.ContentResolver
import android.graphics.BitmapFactory
import android.media.MediaMetadataRetriever
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import com.slopus.happy.attachments.AttachmentPreview
import com.slopus.happy.attachments.MAX_IMAGES_PER_MESSAGE
import com.slopus.happy.attachments.StagingProblem
import com.slopus.happy.attachments.safeAttachmentName
import com.slopus.happy.messaging.MESSAGING_FILE_LIMIT
import com.slopus.happy.messaging.MESSAGING_PHOTO_LIMIT
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.UUID

/**
 * A share as Happy holds it: its [text], [files] of the app's own to attach,
 * what could not be taken ([problems]), and how many were past the most any
 * chat takes ([leftOut]).
 */
internal data class SharedContent(
    val text: String = "",
    val files: List<AttachmentPreview> = emptyList(),
    val problems: List<StagingProblem> = emptyList(),
    val leftOut: Int = 0,
) {
    val isEmpty: Boolean get() = text.isEmpty() && files.isEmpty()
}

/**
 * Copies what a share names into [directory], the app's private cache, one
 * folder each, while the sharing app's grant lasts. Never on the main thread.
 * The most a file may be is held to as its bytes come, whatever size it
 * claimed; its name is made safe; and what it is, is what its bytes say: a
 * picture that decodes, a recording with a picture in it, or else a file.
 */
internal class SharedReader(
    private val resolver: ContentResolver,
    private val directory: File,
    private val addresses: SharedAddresses,
    private val fileLimit: Long = MESSAGING_FILE_LIMIT,
    private val photoLimit: Long = MESSAGING_PHOTO_LIMIT,
    private val isVideo: (File) -> Boolean = ::hasVideo,
) {
    private class TooLarge(val photo: Boolean) : Exception()

    suspend fun read(request: ShareRequest): SharedContent {
        val files = ArrayList<AttachmentPreview>()
        val problems = ArrayList<StagingProblem>()
        for ((index, uri) in request.uris.take(MAX_ITEMS).withIndex()) {
            var name = sharedName(uri.lastPathSegment)
            val folder = File(directory, "$index")
            try {
                if (!addresses.mayRead(uri)) throw IOException("Not readable")
                val (said, size, declared) = describe(uri)
                name = sharedName(said ?: uri.lastPathSegment)
                if (size > fileLimit) throw TooLarge(photo = false)
                folder.mkdirs()
                val copy = File(folder, COPY)
                copy(uri, copy)
                val type = typeOf(copy, declared, name)
                val photo = type.startsWith("image/")
                if (photo && copy.length() > photoLimit) throw TooLarge(photo = true)
                name = withExtension(name, type)
                val file = File(folder, name)
                if (!copy.renameTo(file)) throw IOException("Not kept")
                files += AttachmentPreview(UUID.randomUUID().toString(), Uri.fromFile(file).toString(), 0, 0, type, file.length(), name)
            } catch (e: CancellationException) {
                throw e
            } catch (e: TooLarge) {
                folder.deleteRecursively()
                problems += StagingProblem.TooLarge(name, e.photo)
            } catch (_: Exception) {
                // The provider is another app's: whatever it throws, this one couldn't be read. Nothing of it is logged.
                folder.deleteRecursively()
                problems += StagingProblem.Unreadable(name)
            }
        }
        return SharedContent(request.text, files, problems, (request.uris.size - MAX_ITEMS).coerceAtLeast(0))
    }

    /** What the provider says of [uri]: its name, size (0 unknown) and type. */
    private fun describe(uri: Uri): Triple<String?, Long, String?> {
        var name: String? = null
        var size = 0L
        try {
            resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { row ->
                if (row.moveToFirst()) {
                    row.getColumnIndex(OpenableColumns.DISPLAY_NAME).takeIf { it >= 0 }?.let { name = row.getString(it) }
                    row.getColumnIndex(OpenableColumns.SIZE).takeIf { it >= 0 && !row.isNull(it) }?.let { size = row.getLong(it) }
                }
            }
        } catch (_: Exception) {
            // A provider that answers no question may still give the bytes.
        }
        return Triple(name?.ifBlank { null }, size, try { resolver.getType(uri) } catch (_: Exception) { null })
    }

    private suspend fun copy(uri: Uri, to: File) {
        val coroutine = currentCoroutineContext()
        val input: InputStream = resolver.openInputStream(uri) ?: throw IOException("Not readable")
        var total = 0L
        input.use {
            to.outputStream().use { output ->
                val buffer = ByteArray(256 * 1024)
                while (true) {
                    coroutine.ensureActive()
                    val count = input.read(buffer)
                    if (count < 0) break
                    total += count
                    if (total > fileLimit) throw TooLarge(photo = false)
                    output.write(buffer, 0, count)
                }
            }
        }
        if (total == 0L) throw IOException("Empty")
    }

    private fun typeOf(file: File, declared: String?, name: String): String {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.path, bounds)
        if (bounds.outWidth > 0 && bounds.outHeight > 0) return bounds.outMimeType ?: "image/jpeg"
        val said = declared?.lowercase()?.takeIf { MIME.matches(it) }
        val container = file.inputStream().use { input -> ByteArray(12).also { input.read(it) } }.let(::containerOf)
        if ((container != null || said?.startsWith("video/") == true) && isVideo(file)) {
            return said?.takeIf { it.startsWith("video/") } ?: container ?: "video/mp4"
        }
        // Neither a picture nor a recording, whatever it was called: a file.
        fun file(type: String?) = type?.takeUnless { it.startsWith("image/") || it.startsWith("video/") || it == OCTETS }
        val extension = name.substringAfterLast('.', "").lowercase()
        return file(said) ?: file(OWN_TYPES.entries.firstOrNull { it.value == extension }?.key ?: MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension)) ?: OCTETS
    }

    private fun withExtension(name: String, type: String): String {
        if ('.' in name.dropLast(1)) return name
        val extension = OWN_TYPES[type] ?: MimeTypeMap.getSingleton().getExtensionFromMimeType(type) ?: return name
        return "$name.$extension"
    }

    companion object {
        /** The most any chat takes in one message: an agent's composer. A channel's own is applied where one is chosen. */
        const val MAX_ITEMS = MAX_IMAGES_PER_MESSAGE
        private const val COPY = "copy"
        private val TURNS = (('\u202A'..'\u202E') + ('\u2066'..'\u2069') + '\u200E' + '\u200F').toSet()
        private const val OCTETS = "application/octet-stream"
        private val MIME = Regex("[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+")

        /** What the system's own table may not know: contacts and wallet passes. */
        private val OWN_TYPES = mapOf("text/x-vcard" to "vcf", "text/vcard" to "vcf", "application/vnd.apple.pkpass" to "pkpass")

        private fun containerOf(head: ByteArray): String? = when {
            String(head, 4, 4, Charsets.ISO_8859_1) == "ftyp" -> "video/mp4"
            head[0] == 0x1A.toByte() && head[1] == 0x45.toByte() && head[2] == 0xDF.toByte() && head[3] == 0xA3.toByte() -> "video/webm"
            else -> null
        }

        /** [safeAttachmentName], without the marks that turn a name's reading order round (`exe.gpj` for `jpg.exe`). */
        fun sharedName(name: String?): String = safeAttachmentName(name.orEmpty().filterNot { it in TURNS })
    }
}

private fun hasVideo(file: File): Boolean {
    val reader = MediaMetadataRetriever()
    return try {
        reader.setDataSource(file.absolutePath)
        reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_VIDEO) == "yes"
    } catch (_: RuntimeException) {
        false
    } finally {
        reader.release()
    }
}

/** A share read, beside its files: what a picker still up when the process died is shown again from. */
@Serializable
internal data class KeptShare(val text: String, val files: List<Item>, val problems: List<Problem>, val leftOut: Int) {
    @Serializable data class Item(val folder: String, val name: String, val type: String)
    @Serializable data class Problem(val name: String, val tooLarge: Boolean, val photo: Boolean)

    fun content(directory: File): SharedContent = SharedContent(
        text,
        files.mapNotNull { kept ->
            val file = File(File(directory, kept.folder), kept.name)
            if (file.isFile) AttachmentPreview(UUID.randomUUID().toString(), Uri.fromFile(file).toString(), 0, 0, kept.type, file.length(), kept.name) else null
        },
        problems.map { if (it.tooLarge) StagingProblem.TooLarge(it.name, it.photo) else StagingProblem.Unreadable(it.name) },
        leftOut,
    )

    companion object {
        private const val NAME = "share.json"

        fun write(directory: File, content: SharedContent) {
            val kept = KeptShare(
                content.text,
                content.files.map { shared -> File(Uri.parse(shared.uri).path!!).let { Item(it.parentFile!!.name, it.name, shared.mimeType) } },
                content.problems.map { Problem(it.name, it is StagingProblem.TooLarge, (it as? StagingProblem.TooLarge)?.photo == true) },
                content.leftOut,
            )
            directory.mkdirs()
            File(directory, NAME).writeText(Json.encodeToString(serializer(), kept))
        }

        fun forget(directory: File) {
            File(directory, NAME).delete()
        }

        fun read(directory: File): KeptShare? = try {
            Json.decodeFromString(serializer(), File(directory, NAME).readText())
        } catch (_: Exception) {
            null
        }
    }
}
