package com.slopus.happy.conversation

/**
 * What the phone knows about one message against its stream: happy-agent-client's
 * `reduceMessageStream` and `messageStreamRereadDue` (0.0.188), ported exactly, on this app's
 * [Message]. API.md, `message.delta` and `message.partial`, has the rules; `proofs/` in this
 * package models this file and proves them, and `MessageStreamVectorsTest` replays its traces here.
 *
 * Each delta names the `seq` range it carries and each whole copy the `seq` of the last delta it
 * holds, so acceptance never guesses from text: a delta past the next `seq` is a gap, which keeps
 * the text, holds the delta, and waits for a whole copy; that copy then releases every held delta
 * after it.
 */
sealed interface MessageStream {
    /** The copy shown, if any. */
    val message: Message?

    /**
     * Still streaming. [applied] is the `seq` of the last delta the copy holds: 0 for a message just
     * created, null when the copy came without one (history, a `message.updated` without `seq`, a
     * daemon that doesn't number its deltas); then deltas apply by offset alone. [dirtySince] is when
     * a delta first failed to apply, null while the copy is clean; [buffered] the deltas that came
     * since, oldest first, waiting for a whole copy.
     */
    data class Live(
        override val message: Message?,
        val applied: Int?,
        val dirtySince: Long? = null,
        val buffered: List<MessageDelta> = emptyList(),
    ) : MessageStream

    /** Its run finished: deltas and partials are older than the final copy and change nothing. */
    data class Settled(override val message: Message?, val dirty: Boolean) : MessageStream

    /** `message.deleted` removed it; only its next `message.created` brings it back. */
    data object Deleted : MessageStream {
        override val message: Message? get() = null
    }

    /** One event, as the stream delivers it, that a message's stream follows. */
    sealed interface Event {
        data class Created(val message: Message) : Event
        /** Also how a message read from history applies: a whole copy without [seq]. */
        data class Updated(val message: Message, val seq: Int?) : Event
        data class Partial(val message: Message, val seq: Int) : Event
        data class Delta(val delta: MessageDelta) : Event
        data object Deleted : Event
        /** Given to every message of the finished run, and for a terminal run read from history. */
        data object RunFinished : Event
    }

    companion object {
        /** How long a dirty message waits for a whole copy before history is read instead; partials come at most every 5 s. */
        const val PARTIAL_GRACE_MS = 7_000L

        /** At most this many deltas wait for the whole copy that lets them apply; older ones drop. */
        const val BUFFER_LIMIT = 512

        private val UNKNOWN = Live(message = null, applied = null)

        /** [stream] after [event]; [now] dates a gap for [rereadDue]. */
        fun reduce(stream: MessageStream?, event: Event, now: Long): MessageStream {
            val current = stream ?: UNKNOWN
            return when (event) {
                // A replayed creation never wipes a copy that has grown since.
                is Event.Created -> if (stream != null && stream !is Deleted) stream else Live(event.message, applied = 0)
                Event.Deleted -> Deleted
                Event.RunFinished -> if (current is Live) Settled(current.message, dirty = current.dirtySince != null) else current
                is Event.Updated -> when (current) {
                    Deleted -> current
                    is Settled -> Settled(event.message, dirty = false)
                    is Live -> withWholeCopy(current, event.message, event.seq, now)
                }
                is Event.Partial -> {
                    if (current !is Live) return current
                    val applied = current.applied
                    val accepted = applied == null || event.seq > applied || (current.dirtySince != null && event.seq >= applied)
                    if (accepted) withWholeCopy(current, event.message, event.seq, now) else current
                }
                is Event.Delta -> if (current is Live) withDelta(current, event.delta, now) else current
            }
        }

        /** Whether [stream] has waited out [graceMs] for a whole copy and must be read from history. */
        fun rereadDue(stream: MessageStream?, now: Long, graceMs: Long = PARTIAL_GRACE_MS): Boolean = when (stream) {
            is Settled -> stream.dirty
            is Live -> stream.dirtySince != null && now - stream.dirtySince >= graceMs
            else -> false
        }

        private fun withWholeCopy(stream: Live, message: Message, seq: Int?, now: Long): Live {
            var next = Live(message, applied = seq)
            for (delta in stream.buffered) next = withDelta(next, delta, now)
            return next
        }

        private fun withDelta(stream: Live, delta: MessageDelta, now: Long): Live {
            val applied = stream.applied
            val last = delta.seq
            if (applied != null && last != null) {
                // A duplicate holds nothing the copy lacks.
                if (last <= applied) return stream
                // Only a delta starting at or before the next seq continues the copy.
                if ((delta.firstSeq ?: last) > applied + 1) return withGap(stream, delta, now)
            }
            // An exact continuation appends at its offset; an overlapping range appends its suffix
            // past the copy's end, when that is what its offset and text say.
            val grown = delta.applyTo(stream.message) ?: return withGap(stream, delta, now)
            // A copy that had stopped fitting mends here; what waited behind it may now apply too.
            var released = Live(grown, applied = last)
            for (held in stream.buffered) released = withDelta(released, held, now)
            return released
        }

        private fun withGap(stream: Live, delta: MessageDelta, now: Long): Live =
            stream.copy(buffered = (stream.buffered + delta).takeLast(BUFFER_LIMIT), dirtySince = stream.dirtySince ?: now)
    }
}

/**
 * `message.delta`: [append] goes onto block [blockIndex] of [messageId] at UTF-16 [offset], the
 * block's length before it. [seq] is its number within the message; one merged from several carries
 * the last one's, and the first one's as [firstSeq]. Both are absent from older daemons.
 */
data class MessageDelta(
    val messageId: String,
    val blockIndex: Int,
    val offset: Int,
    val append: String,
    val seq: Int? = null,
    val firstSeq: Int? = null,
) {
    /**
     * happy-agent-client's `applyMessageDelta`: [message] grown by this delta, the same message
     * when its text is already there, and null where it cannot be laid on (no message, another
     * message, no text block there, an offset past the end, or text that disagrees), so the copy
     * waits for a whole one.
     */
    fun applyTo(message: Message?): Message? {
        if (message == null || message.id != messageId || blockIndex < 0 || offset < 0) return null
        val block = message.content.getOrNull(blockIndex)
        val text = when (block) {
            is Block.Text -> block.text
            is Block.Reasoning -> block.text
            else -> return null
        }
        if (text.length < offset) return null
        val added = if (text.length == offset) {
            append
        } else {
            val overlap = text.length - offset
            if (overlap >= append.length) return if (text.regionMatches(offset, append, 0, append.length)) message else null
            if (!append.startsWith(text.substring(offset))) return null
            append.substring(overlap)
        }
        val content = message.content.toMutableList()
        content[blockIndex] = if (block is Block.Reasoning) Block.Reasoning(text + added) else Block.Text(text + added)
        return message.copy(content = content)
    }
}
