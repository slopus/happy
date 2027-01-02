package com.slopus.happy.ui.connection

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextOverflow
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import com.slopus.happy.R
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.ui.components.GlassBarLayout
import com.slopus.happy.ui.components.GlassSpec
import com.slopus.happy.ui.components.HomeCardSpec
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.tablet.LocalMainPanel
import com.slopus.happy.ui.onboarding.GetHelpAlert
import com.slopus.happy.ui.start.StartMenuItems
import com.slopus.happy.ui.start.StartMore
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.delay

object ServerAccessTags {
    const val WAITLISTED = "serverAccess.waitlisted"
    const val BANNED = "serverAccess.banned"
    const val MORE = "serverAccess.more"
}

object ServerAccessSpec {
    /** How often a waitlist asks again while it is shown (`GET /v0/server/access`). */
    const val POLL_MILLIS = 5_000L
}

/**
 * A Happy Cloud server that won't let its member in, while signing in
 * ([com.slopus.happy.connection.ServerSignInState.Restricted]): on its
 * waitlist, asked again ([PollWhileShown]) and in without a tap once it
 * lets them, or banned. Back to the servers; Get help in the ⋮.
 */
@Composable
internal fun CloudAccessScreen(access: ServerAccess, onCheck: () -> Unit, onBack: () -> Unit) {
    if (access == ServerAccess.Waitlisted) PollWhileShown { onCheck() }
    var help by remember { mutableStateOf(false) }
    val waitlisted = access != ServerAccess.Banned
    Box(Modifier.fillMaxSize().testTag(if (waitlisted) ServerAccessTags.WAITLISTED else ServerAccessTags.BANNED)) {
        CloudFrame(
            template = StepTemplate.Status,
            title = stringResource(if (waitlisted) R.string.cloud_waitlist_title else R.string.cloud_banned_title),
            body = stringResource(if (waitlisted) R.string.cloud_waitlist_body else R.string.cloud_banned_body),
            art = if (waitlisted) R.raw.state_snail else R.raw.state_closed_lock,
            secondary = CloudAction(stringResource(R.string.cloud_back_to_servers), onBack, control = com.slopus.happy.analytics.Control.Back),
            menu = listOfNotNull(feedbackAction(), CloudAction(stringResource(R.string.onboarding_get_help), { help = true }, icon = Ionicon.HelpCircleOutline, control = com.slopus.happy.analytics.Control.Help)),
            onBack = onBack,
        )
    }
    if (help) GetHelpAlert(onDismiss = { help = false })
}

/**
 * Home for a Happy Cloud server that refused its member for its state
 * ([com.slopus.happy.connection.AgentConnection.access]): the account
 * menu to go elsewhere, the server's name, Get help in the ⋮, and what
 * the server said. Still signed in: a waitlist is asked again
 * ([PollWhileShown], [onCheck]) and home comes back once it lets them in.
 */
@Composable
fun AgentRestrictedHome(
    name: String,
    access: ServerAccess,
    accounts: AccountMenu,
    onSwitchAccount: (String) -> Unit,
    onAdd: () -> Unit,
    onCheck: () -> Unit,
) {
    if (access == ServerAccess.Waitlisted) PollWhileShown { onCheck() }
    val ground = HappyTheme.colors.surface
    val waitlisted = access != ServerAccess.Banned
    GlassBarLayout(
        modifier = Modifier.fillMaxSize().background(ground),
        ground = ground,
        feathered = false,
        bar = {
            AgentTopBar(
                tag = AgentHomeTags.BAR,
                container = ground,
                navigationIcon = { AgentHomeLeading(LocalMainPanel.current?.drawer == true, accounts, onSwitchAccount, onAdd) },
                title = { Text(name, maxLines = 1, overflow = TextOverflow.Ellipsis, modifier = Modifier.testTag(AgentHomeTags.TITLE)) },
                actions = { StartMore(HappyTheme.colors.text, StartMenuItems(), Modifier.testTag(ServerAccessTags.MORE)) },
                inset = HomeCardSpec.inset,
            )
        },
    ) { top ->
        StatePage(
            tag = if (waitlisted) ServerAccessTags.WAITLISTED else ServerAccessTags.BANNED,
            art = if (waitlisted) StateArt.Tickets else null,
            icon = if (waitlisted) null else Ionicon.LockClosedOutline,
            title = stringResource(if (waitlisted) R.string.cloud_waitlist_title else R.string.cloud_banned_title),
            body = stringResource(if (waitlisted) R.string.cloud_waitlist_body else R.string.cloud_banned_body),
            modifier = Modifier.padding(top = top - GlassSpec.feather),
        )
    }
}

/**
 * [check] every [ServerAccessSpec.POLL_MILLIS] while the screen is
 * resumed, at once when first shown and on each resume. One request at a
 * time; leaving the screen cancels its polling.
 */
@Composable
internal fun PollWhileShown(check: suspend () -> Unit) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val latest by rememberUpdatedState(check)
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                latest()
                delay(ServerAccessSpec.POLL_MILLIS)
            }
        }
    }
}
