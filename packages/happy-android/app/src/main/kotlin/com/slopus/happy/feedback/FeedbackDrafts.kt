package com.slopus.happy.feedback

import android.util.AtomicFile
import android.util.Log
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import java.io.File
import java.io.IOException

/** The report last sent without being stored, as far as this phone knows, and what went along with it. */
@Serializable
data class FeedbackAttempt(val report: FeedbackReport, val context: FeedbackContext)

/** What is written and not sent yet. */
@Serializable
data class FeedbackDraft(val text: String, val attempt: FeedbackAttempt? = null)

/** Where the one draft is kept. Read and written off the main thread. */
interface FeedbackDrafts {
    fun load(): FeedbackDraft?

    /** Keeps [draft]; null when there is nothing to keep. */
    fun save(draft: FeedbackDraft?)
}

/**
 * The draft in a file of its own, out of backups: it outlives the sheet and
 * the process, and with it the id of a report whose answer never came, so
 * sending that again can't store it twice.
 */
class FeedbackDraftFile(private val file: File) : FeedbackDrafts {
    override fun load(): FeedbackDraft? = try {
        if (file.exists()) json.decodeFromString(FeedbackDraft.serializer(), AtomicFile(file).readFully().decodeToString()) else null
    } catch (e: IOException) {
        dropped("read", e)
    } catch (e: SerializationException) {
        dropped("read", e)
    } catch (e: IllegalArgumentException) {
        dropped("read", e)
    }

    override fun save(draft: FeedbackDraft?) {
        val atomic = AtomicFile(file)
        if (draft == null) return atomic.delete()
        try {
            val out = atomic.startWrite()
            try {
                out.write(json.encodeToString(FeedbackDraft.serializer(), draft).toByteArray())
                atomic.finishWrite(out)
            } catch (e: IOException) {
                atomic.failWrite(out)
                throw e
            }
        } catch (e: IOException) {
            dropped("kept", e)
        }
    }

    /** Only what went wrong: a message may quote the draft. */
    private fun dropped(what: String, e: Exception): FeedbackDraft? {
        Log.w("FeedbackDrafts", "Not $what: ${e.javaClass.simpleName}")
        return null
    }

    companion object {
        private val json = Json { ignoreUnknownKeys = true }

        fun of(noBackupDir: File) = FeedbackDraftFile(File(noBackupDir, "feedback-draft"))
    }
}
