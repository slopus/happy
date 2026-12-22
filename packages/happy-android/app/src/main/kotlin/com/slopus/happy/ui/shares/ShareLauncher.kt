package com.slopus.happy.ui.shares

import android.content.Context
import android.content.Intent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.shares.ShareItem
import com.slopus.happy.shares.ShareRefusal

/**
 * What "Share…" shares: a Space or an automaton, under the [title] the sheet names it by; [link]
 * is what its link names (a Space's own; an automaton's agent where it is known).
 */
@Immutable
data class ShareTarget(
    val item: ShareItem,
    val title: String,
    val link: com.slopus.happy.agent.HappyLink? = (item as? ShareItem.Space)?.let { com.slopus.happy.agent.HappyLink.Space(it.id) },
)

/** Opens the stack's share sheet ([LocalShareSheet]) on a Space or an automaton. */
class ShareLauncher internal constructor(private val sheet: ShareSheet?) {
    fun open(target: ShareTarget) {
        val link = target.link ?: return
        sheet?.open(Shareable(link, target.title, item = target.item))
    }
}

/**
 * Share… for a Space or an automaton on [session]'s server: the one share sheet ([ShareSheet]),
 * whose Send to people also posts `POST /v0/shares`, so the people picked get access.
 */
@Composable
@Suppress("UNUSED_PARAMETER")
fun rememberShareLauncher(session: AgentSession): ShareLauncher {
    val sheet = LocalShareSheet.current
    return remember(sheet) { ShareLauncher(sheet) }
}

/** Hands [link] to the Android sharesheet, [title] as its subject where there is one. */
fun shareLinkSheet(context: Context, link: String, title: String? = null) {
    val send = Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, link)
    title?.lineSequence()?.firstOrNull()?.trim()?.takeIf { it.isNotEmpty() }?.let { send.putExtra(Intent.EXTRA_SUBJECT, it) }
    try {
        context.startActivity(Intent.createChooser(send, null).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    } catch (_: android.content.ActivityNotFoundException) {
    }
}

internal fun refusalText(reason: ShareRefusal): Int = when (reason) {
    ShareRefusal.Forbidden -> R.string.shares_error_forbidden
    ShareRefusal.NotVisible -> R.string.shares_error_not_visible
    ShareRefusal.BadUsers -> R.string.shares_error_bad_users
    ShareRefusal.TooMany -> R.string.shares_error_too_many
    ShareRefusal.Failed -> R.string.shares_error_failed
}
