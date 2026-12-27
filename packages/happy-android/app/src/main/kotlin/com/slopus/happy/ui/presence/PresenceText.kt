package com.slopus.happy.ui.presence

import android.content.Context
import android.text.format.DateFormat
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.compose.currentStateAsState
import androidx.lifecycle.repeatOnLifecycle
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.presence.LastSeen
import com.slopus.happy.presence.PersonNow
import com.slopus.happy.presence.Presence
import com.slopus.happy.text.plural
import com.slopus.happy.ui.conversation.LocalNow
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Date
import java.util.Locale

/**
 * [userId] as they are now, read and followed while the page is resumed and
 * only what the server has ([ConversationFeatures]' `presence`, `userStatus`);
 * null while nothing is known, and where the server has neither.
 */
@Composable
internal fun rememberPersonNow(session: AgentSession, userId: String?): PersonNow? {
    val features by session.client.conversationFeatures.collectAsStateWithLifecycle()
    val served = features.presence || features.userStatus
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    if (served && userId != null) LaunchedEffect(session, userId, lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { session.peopleNow.follow(userId) }
    }
    val people by session.peopleNow.people.collectAsStateWithLifecycle()
    if (!served) return null
    return people[userId]?.let { it.copy(presence = it.presence.takeIf { features.presence }, status = it.status.takeIf { features.userStatus }) }
}

/**
 * "online", else "last seen 5 minutes ago" on the reader's clock and in their
 * language; null for someone never seen or with no presence. It is said again
 * as it changes (the next minute, midnight) and on coming back, never on a tick.
 */
@Composable
internal fun presenceWords(presence: Presence?): String? {
    if (presence == null) return null
    if (presence.online) return stringResource(R.string.status_online)
    val at = presence.lastSeenAt ?: return null
    val clock = LocalNow.current
    val resumed by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val now by produceState(clock(), at, clock, resumed.isAtLeast(Lifecycle.State.RESUMED)) {
        while (true) {
            value = clock()
            delay((LastSeen.nextChange(at, value) - value).coerceAtLeast(1))
        }
    }
    return lastSeenWords(LocalContext.current, LocalConfiguration.current.locales[0], at, now)
}

/** "last seen at 3:42 PM" and the rest of [LastSeen], in [context]'s language and the phone's 12 or 24 hours. */
internal fun lastSeenWords(context: Context, locale: Locale, at: Long, now: Long, zone: ZoneId = ZoneId.systemDefault()): String {
    val resources = context.resources
    fun time() = DateFormat.getTimeFormat(context).apply { timeZone = java.util.TimeZone.getTimeZone(zone) }.format(Date(at))
    return when (val seen = LastSeen.of(at, now, zone)) {
        LastSeen.JustNow -> resources.getString(R.string.presence_last_seen_just_now)
        is LastSeen.Minutes -> resources.plural(R.plurals.presence_last_seen_minutes, seen.count, seen.count)
        LastSeen.Today -> resources.getString(R.string.presence_last_seen_today, time())
        LastSeen.Yesterday -> resources.getString(R.string.presence_last_seen_yesterday, time())
        is LastSeen.Date -> {
            val pattern = DateFormat.getBestDateTimePattern(locale, if (seen.thisYear) "MMMd" else "yMMMd")
            resources.getString(R.string.presence_last_seen_date, Instant.ofEpochMilli(at).atZone(zone).format(DateTimeFormatter.ofPattern(pattern, locale)))
        }
    }
}
