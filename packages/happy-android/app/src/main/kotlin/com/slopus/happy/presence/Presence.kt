package com.slopus.happy.presence

import androidx.compose.runtime.Immutable
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import java.time.Instant
import java.time.ZoneId
import java.time.temporal.ChronoUnit

/**
 * Whether a person is in the app, on any device and any screen, and when
 * they last were ([lastSeenAt], epoch ms; null: never seen). It is theirs,
 * not a conversation's: who views a chat is [com.slopus.happy.viewers.Viewer].
 */
@Immutable
data class Presence(val online: Boolean, val lastSeenAt: Long? = null) {
    companion object {
        fun parse(value: JsonElement?): Presence? {
            val o = value.obj ?: return null
            return Presence(o["online"].bool ?: return null, o["lastSeenAt"].long)
        }
    }
}

/** What a person says they are up to: one [emoji], a line of [text], or both. */
@Immutable
@Serializable
data class UserStatus(val emoji: String? = null, val text: String = "", val updatedAt: Long = 0) {
    /** Emoji and words on one line. */
    val line: String get() = listOfNotNull(emoji, text.ifEmpty { null }).joinToString(" ")

    companion object {
        /** The longest [text] the server takes, in characters. */
        const val MAX_TEXT = 100

        /** One with neither an emoji nor words is none. */
        fun parse(value: JsonElement?): UserStatus? {
            val o = value.obj ?: return null
            return UserStatus(o["emoji"].str?.takeIf(String::isNotBlank), o["text"].str.orEmpty().trim(), o["updatedAt"].long ?: 0)
                .takeIf { it.line.isNotEmpty() }
        }

        /** What is typed as the field keeps it: one line of at most [MAX_TEXT] characters, an emoji of two halves never cut in half. */
        fun typed(text: String): String {
            val line = text.replace(Regex("[\\r\\n]+"), " ")
            return if (line.codePointCount(0, line.length) <= MAX_TEXT) line else line.substring(0, line.offsetByCodePoints(0, MAX_TEXT))
        }
    }
}

/** A person as they are now; [presence] is null for whoever has none (someone outside the server's members, an older server). */
@Immutable
data class PersonNow(val presence: Presence? = null, val status: UserStatus? = null) {
    companion object {
        fun parse(value: JsonElement?): PersonNow = PersonNow(Presence.parse(value.obj?.get("presence")), UserStatus.parse(value.obj?.get("status")))
    }
}

/** How a last-seen time reads now, and when that changes. */
sealed interface LastSeen {
    data object JustNow : LastSeen
    data class Minutes(val count: Int) : LastSeen
    data object Today : LastSeen
    data object Yesterday : LastSeen
    /** [thisYear] false, the year is said too. */
    data class Date(val thisYear: Boolean) : LastSeen

    companion object {
        private const val MINUTE = 60_000L
        private const val HOUR = 60 * MINUTE

        /** Under a minute just now (a clock ahead of ours too), under an hour in minutes, then by the reader's own days. */
        fun of(at: Long, now: Long, zone: ZoneId = ZoneId.systemDefault()): LastSeen {
            val gone = now - at
            if (gone < MINUTE) return JustNow
            if (gone < HOUR) return Minutes((gone / MINUTE).toInt())
            val then = Instant.ofEpochMilli(at).atZone(zone).toLocalDate()
            val today = Instant.ofEpochMilli(now).atZone(zone).toLocalDate()
            return when (then) {
                today -> Today
                today.minusDays(1) -> Yesterday
                else -> Date(then.year == today.year)
            }
        }

        /** When [of] next reads differently: the next minute in the first hour, else the reader's next midnight. */
        fun nextChange(at: Long, now: Long, zone: ZoneId = ZoneId.systemDefault()): Long {
            val gone = now - at
            if (gone < MINUTE) return at + MINUTE
            if (gone < HOUR) return at + (gone / MINUTE + 1) * MINUTE
            return Instant.ofEpochMilli(now).atZone(zone).toLocalDate().plus(1, ChronoUnit.DAYS).atStartOfDay(zone).toInstant().toEpochMilli()
        }
    }
}
