package com.slopus.happy.feedback

import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.IOException
import java.util.UUID

/** Why the last send didn't store the report; its text is kept. */
sealed interface FeedbackFailure {
    /** No answer came. */
    data object Unreachable : FeedbackFailure
    /** The intake takes no more for now. */
    data class Busy(val minutes: Int) : FeedbackFailure
    data object TooLong : FeedbackFailure
    /** Any other answer. */
    data object Refused : FeedbackFailure
}

enum class FeedbackPhase { Writing, Sending, Sent }

/** The report as its form shows it. */
data class FeedbackState(
    val appVersion: String?,
    val os: String?,
    val text: String = "",
    val phase: FeedbackPhase = FeedbackPhase.Writing,
    private val failed: FeedbackFailure? = null,
    private val attempt: FeedbackAttempt? = null,
) {
    private val trimmed = FeedbackLimits.text(text)
    private val same = attempt != null && attempt.report.text == trimmed

    /** Set while the text is the one that failed to send; an edit takes it away. */
    val failure: FeedbackFailure? get() = failed.takeIf { same }
    val tooLong: Boolean = FeedbackLimits.tooLong(trimmed)
    val sendable: Boolean get() = phase == FeedbackPhase.Writing && trimmed.isNotEmpty() && !tooLong

    /** What went along with this same text when it was first sent, and goes again; null for a report not sent yet. */
    val context: FeedbackContext? get() = attempt?.context.takeIf { same }
}

/**
 * The one report being written to the Happy team, for the whole app (desktop's
 * `feedbackStore`): closing its sheet, opening it from another place and the
 * process going lose nothing. A send goes on without the sheet.
 *
 * The last report sent without being stored is kept whole: the same text
 * sent again is that report, id and all, so one whose answer was lost isn't
 * stored twice. Another text is another report with an id of its own; under
 * the old one the intake would take it for the first and drop it. Nothing is
 * sent again by itself: the person presses Send.
 */
class FeedbackStore(
    appVersion: String?,
    os: String?,
    private val post: FeedbackPost,
    private val drafts: FeedbackDrafts,
    private val scope: CoroutineScope,
    private val io: CoroutineDispatcher = Dispatchers.IO,
    private val newId: () -> String = { UUID.randomUUID().toString().lowercase() },
) {
    private val lock = Any()
    private val writing = Mutex()
    private var text: String
    private var phase = FeedbackPhase.Writing
    private var failure: FeedbackFailure? = null
    private var attempt: FeedbackAttempt?
    private var keeping: Job? = null
    private val about = FeedbackState(FeedbackLimits.version(appVersion), FeedbackLimits.version(os))

    init {
        val draft = drafts.load()
        text = draft?.text.orEmpty()
        attempt = draft?.attempt
    }

    private val current = MutableStateFlow(snapshot())
    val state: StateFlow<FeedbackState> = current.asStateFlow()

    private fun snapshot() = about.copy(text = text, phase = phase, failed = failure, attempt = attempt)

    /** Changes the text; refused while it is being sent. */
    fun edit(next: String) {
        synchronized(lock) {
            if (phase != FeedbackPhase.Writing || next == text) return
            text = next
            current.value = snapshot()
            keeping?.cancel()
            keeping = scope.launch {
                delay(KEEP_MILLIS)
                keep()
            }
        }
    }

    /** Sends what is written, with where the person is now; nothing when it can't be sent. */
    fun send(from: FeedbackContext) {
        synchronized(lock) {
            if (!current.value.sendable) return
            val trimmed = FeedbackLimits.text(text)
            val sending = attempt?.takeIf { it.report.text == trimmed } ?: from.checked().let { context ->
                FeedbackAttempt(
                    FeedbackReport(
                        id = newId(),
                        text = trimmed,
                        appVersion = about.appVersion,
                        os = about.os,
                        agentVersion = context.agentVersion,
                        sentFrom = context.place?.let { FeedbackReport.SentFrom(it.serverName, it.serverId, it.link) },
                    ),
                    context,
                )
            }
            attempt = sending
            phase = FeedbackPhase.Sending
            failure = null
            current.value = snapshot()
            keeping?.cancel()
            scope.launch {
                // Its id is on the phone before the intake can have it.
                keep()
                val failed = try {
                    failureOf(post.post(sending.report))
                } catch (_: IOException) {
                    FeedbackFailure.Unreachable
                }
                synchronized(lock) {
                    failure = failed
                    if (failed == null) {
                        phase = FeedbackPhase.Sent
                        text = ""
                        attempt = null
                    } else phase = FeedbackPhase.Writing
                    current.value = snapshot()
                }
                keep()
            }
        }
    }

    /** After a report was sent, makes room for another. */
    fun restart() {
        synchronized(lock) {
            if (phase != FeedbackPhase.Sent) return
            phase = FeedbackPhase.Writing
            current.value = snapshot()
        }
    }

    /** Forgets what is written, with the last account signed out. One on its way still goes. */
    suspend fun clear() {
        synchronized(lock) {
            if (phase == FeedbackPhase.Sending) return
            keeping?.cancel()
            text = ""
            attempt = null
            failure = null
            current.value = snapshot()
        }
        keep()
    }

    /** Writes the draft as it is when its turn comes, so the last one written is the newest. */
    private suspend fun keep() = writing.withLock {
        val draft = synchronized(lock) { if (text.isBlank()) null else FeedbackDraft(text, attempt) }
        withContext(io) { drafts.save(draft) }
    }

    private fun failureOf(answer: FeedbackAnswer): FeedbackFailure? = when (answer.status) {
        in 200..299 -> null
        413 -> FeedbackFailure.TooLong
        429 -> FeedbackFailure.Busy(minutes(answer.retryAfterSeconds ?: 60))
        else -> FeedbackFailure.Refused
    }

    private fun minutes(seconds: Long): Int = ((seconds.coerceIn(0, MAX_WAIT_SECONDS) + 59) / 60).coerceAtLeast(1).toInt()

    companion object {
        /** From the last key typed to its write. */
        private const val KEEP_MILLIS = 300L
        private const val MAX_WAIT_SECONDS = 24 * 3600L
    }
}
