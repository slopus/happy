package com.slopus.happy.conversation

import com.slopus.happy.data.DiskThread
import com.slopus.happy.data.WriteSeal
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import java.io.File
import java.io.IOException
import java.util.Base64
import java.util.UUID

/**
 * An ordinary Cloud message, in send order. Task creation and send are both idempotent under
 * these ids. Never put commands, answers, approvals, credentials or arbitrary API calls here.
 * Mode and skill are frozen before the first POST, even when they had to be resolved online.
 */
@Serializable
internal data class CloudSend(
    val agentId: String,
    val id: String,
    val text: String,
    val sentAt: Long,
    val task: NewTask? = null,
    val choice: WorkChoice = WorkChoice(),
    val draftTask: Boolean = false,
    val voice: Boolean = false,
    val mode: Mode? = null,
    val toolRequest: ToolRequest? = null,
    val skill: String? = null,
    val files: List<Part> = emptyList(),
    val failed: Boolean = false,
    /** What it answered or forwarded was refused for good and is off it: it waits for the person, and holds up nothing after it. */
    val refused: Boolean = false,
    /** The channel message that goes with it ([com.slopus.happy.messaging.PendingForward]), as the phone keeps one. */
    val forward: JsonObject? = null,
    /** The message of its conversation it answers ([RepliedMessage]), as the phone keeps one. */
    val replyTo: JsonObject? = null,
    /** To an automaton, which needs no [mode]: known when it was written, whatever the app knows when it goes. */
    val automaton: Boolean = false,
    /** It is this sticker, as it was when picked: sent by its ID, drawn from the rest until the server's copy comes. */
    val sticker: com.slopus.happy.stickers.Sticker? = null,
) {
    /** Only generated relative names are read from the account directory. */
    @Serializable
    data class Part(val key: String, val name: String, val mimeType: String, val size: Long, val picture: Boolean)
}

/**
 * One account's journal in noBackupFilesDir beside its catalog. Ordered array, no wall-clock
 * ordering. The only commit point is replacing the manifest. Bytes are copied and synced first,
 * outside the lock, so a large video in one chat cannot hold up another. A crash on either side
 * of a commit leaves at most unreferenced copies, swept on the next open.
 */
class CloudOutbox internal constructor(
    private val directory: File,
    /** Closed with the connection, whose messages are deleted then: nothing is written after it. */
    private val seal: WriteSeal = WriteSeal(),
) {
    @Serializable
    private data class Journal(
        val sends: List<CloudSend> = emptyList(),
        // A clear the server might not have seen. Keep only its timestamp, never the old draft.
        val clears: Map<String, Long> = emptyMap(),
    )

    private val manifest = File(directory, "pending.json")
    private val lock = Mutex()
    private var loaded = false
    private val journal = MutableStateFlow(Journal())
    private val queued = MutableStateFlow<List<CloudSend>>(emptyList())
    internal val pending = queued.asStateFlow()
    private val json = Json { ignoreUnknownKeys = true }

    internal suspend fun load() = withContext(Dispatchers.IO) {
        lock.withLock {
            if (loaded) return@withLock
            DiskThread.check()
            // A read error must never let an empty journal overwrite a real one.
            val state = if (manifest.exists()) json.decodeFromString(Journal.serializer(), manifest.readText()) else Journal()
            val keep = state.sends.flatMap { it.files }.mapTo(hashSetOf()) { it.key }
            directory.listFiles()?.forEach { if (it.name.endsWith(".part") && it.name !in keep) it.delete() }
            publish(state)
            loaded = true
        }
    }

    private fun publish(state: Journal) {
        journal.value = state
        queued.value = state.sends
    }

    internal fun clearThrough(agentId: String) = journal.value.clears[agentId] ?: 0L

    /** Called only after [load]. The caller never publishes or clears the draft on a failed write. */
    private suspend fun update(change: (Journal) -> Journal) = withContext(Dispatchers.IO) {
        lock.withLock {
            DiskThread.check()
            check(loaded)
            val next = change(journal.value)
            if (next == journal.value) return@withLock
            seal.write {
                directory.mkdirs()
                val tmp = File(directory, "pending.tmp")
                try {
                    tmp.outputStream().use {
                        it.write(json.encodeToString(Journal.serializer(), next).toByteArray())
                        it.fd.sync()
                    }
                    if (!tmp.renameTo(manifest)) throw IOException("Cannot save pending messages")
                    publish(next)
                } finally { tmp.delete() }
            } ?: throw IOException("The connection closed")
        }
    }

    internal suspend fun enqueue(
        message: CloudSend,
        clear: Long?,
        pictures: List<OutgoingFile>,
        images: List<Block.Image>,
        files: List<OutgoingFile>,
    ): CloudSend = withContext(Dispatchers.IO) {
        load()
        val staged = mutableListOf<CloudSend.Part>()
        try {
            directory.mkdirs()
            suspend fun stage(file: OutgoingFile?, image: Block.Image?) {
                val copy = File(directory, "${UUID.randomUUID()}.part")
                val bytes = if (file == null) Base64.getDecoder().decode(requireNotNull(image).data) else null
                // Picker metadata can omit the size. Check the copy against the actual source.
                val size = file?.file?.length() ?: requireNotNull(bytes).size.toLong()
                staged += CloudSend.Part(copy.name, file?.name ?: "image.jpg", file?.mimeType ?: requireNotNull(image).mimeType, size, image != null)
                val context = currentCoroutineContext()
                copy.outputStream().use { output ->
                    if (file == null) output.write(requireNotNull(bytes))
                    else file.file.inputStream().use { input ->
                        val buffer = ByteArray(128 * 1024)
                        while (true) {
                            context.ensureActive()
                            val count = input.read(buffer)
                            if (count < 0) break
                            output.write(buffer, 0, count)
                        }
                    }
                    output.fd.sync()
                }
                if (copy.length() != size) throw IOException("Attachment changed while saving")
            }
            images.forEachIndexed { index, image -> stage(pictures.getOrNull(index), image) }
            files.forEach { stage(it, null) }
            val saved = message.copy(files = staged.toList())
            update { current ->
                check(current.sends.none { it.id == message.id && it.agentId == message.agentId })
                val clears = if (clear == null) current.clears else current.clears + (message.agentId to clear)
                Journal(current.sends + saved, clears)
            }
            saved
        } finally {
            // Cancellation after rename must not delete the bytes of a committed send.
            if (journal.value.sends.none { it.agentId == message.agentId && it.id == message.id && it.files == staged }) {
                staged.forEach { File(directory, it.key).delete() }
            }
        }
    }

    internal fun attachment(part: CloudSend.Part): OutgoingFile {
        require(part.key.matches(Regex("[a-f0-9-]{36}\\.part")))
        return OutgoingFile(File(directory, part.key), part.name, part.mimeType, part.size, path = "")
    }

    internal suspend fun revise(message: CloudSend) = update { current ->
        current.copy(sends = current.sends.map { if (it.agentId == message.agentId && it.id == message.id) message else it })
    }

    internal suspend fun draftSaved(agentId: String, at: Long) = update { current ->
        if ((current.clears[agentId] ?: Long.MAX_VALUE) > at) current else current.copy(clears = current.clears - agentId)
    }

    internal suspend fun remove(agentId: String, id: String) {
        var removed: CloudSend? = null
        update { current ->
            removed = current.sends.firstOrNull { it.agentId == agentId && it.id == id }
            current.copy(sends = current.sends.filterNot { it === removed })
        }
        withContext(Dispatchers.IO) { removed?.files?.forEach { attachment(it).file.delete() } }
    }
}
