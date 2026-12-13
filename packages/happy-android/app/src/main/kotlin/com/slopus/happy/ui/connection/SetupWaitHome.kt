package com.slopus.happy.ui.connection

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.connection.LinkState
import com.slopus.happy.ui.components.GlassBarLayout
import com.slopus.happy.ui.components.GlassSpec
import com.slopus.happy.ui.components.HomeCardSpec
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.PageProgressIndicator
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonDisplay
import com.slopus.happy.ui.components.StatePage
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.layout.LocalWindowLayout
import com.slopus.happy.ui.layout.contentMaxWidth
import com.slopus.happy.ui.tablet.LocalMainPanel
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.delay

object SetupWaitTags {
    /** "Continue setup on your computer". */
    const val WAITING = "agentSetup.waiting"
    /** Before the computer has said anything of its setup. */
    const val CONNECTING = "agentSetup.connecting"
    const val SPINNER = "agentSetup.spinner"
    const val OPEN = "agentSetup.open"
}

object SetupWaitSpec {
    /** Open anyway comes to the connecting page only once it has been up this long: a computer that answers never shows it. */
    const val OPEN_AFTER_MILLIS = 4_000L
}

/**
 * Home for a computer paired just now that says its own setup isn't done
 * ([com.slopus.happy.connection.AgentConnection.awaitsSetup]), in the form
 * of the other homes that stand in for it ([AgentSignedOutHome],
 * [AgentRestrictedHome]): the account menu to go elsewhere, the computer's
 * name giving way to the link's status as home's does ([BarTitle]), and
 * "Continue setup on your computer" (iOS's words) with Open anyway under
 * it, for a computer that never says it is done. Until the computer has
 * said anything ([waiting] false) it only says it is connecting, and Open
 * anyway comes after [SetupWaitSpec.OPEN_AFTER_MILLIS]. A Happy Cloud
 * server a computer was just signed in to from this phone waits the same
 * way ([cloud]; [com.slopus.happy.agent.AgentSession.awaitComputerSetup]),
 * its way out "Continue on this phone" (iOS's): the phone's own
 * onboarding, for setup abandoned on the computer. Nothing here ends
 * the wait but that button: [onCheck] asks again while the page is resumed
 * and at once on each resume, as a waitlist does ([PollWhileShown]), and
 * home takes this page's place when the answer changes.
 */
@Composable
fun AgentSetupWaitHome(
    name: String,
    link: LinkState,
    waiting: Boolean,
    accounts: AccountMenu,
    onSwitchAccount: (String) -> Unit,
    onAdd: () -> Unit,
    onCheck: suspend () -> Unit,
    onOpen: () -> Unit,
    cloud: Boolean = false,
) {
    PollWhileShown { onCheck() }
    val ground = HappyTheme.colors.surface
    val open = stringResource(if (cloud) R.string.pairing_setup_here else R.string.pairing_setup_open)
    GlassBarLayout(
        modifier = Modifier.fillMaxSize().background(ground),
        ground = ground,
        feathered = false,
        bar = {
            AgentTopBar(
                tag = AgentHomeTags.BAR,
                container = ground,
                navigationIcon = { AgentHomeLeading(LocalMainPanel.current?.drawer == true, accounts, onSwitchAccount, onAdd) },
                title = { BarTitle(name, link, AgentHomeTags.TITLE, AgentHomeTags.STATUS) },
                inset = HomeCardSpec.inset,
            )
        },
    ) { top ->
        if (waiting) {
            StatePage(
                tag = SetupWaitTags.WAITING,
                icon = Ionicon.DesktopOutline,
                title = stringResource(R.string.pairing_setup_title),
                body = stringResource(R.string.pairing_setup_body),
                secondary = listOf(open to onOpen),
                modifier = Modifier.padding(top = top - GlassSpec.feather),
            )
        } else {
            var late by remember { mutableStateOf(false) }
            LaunchedEffect(Unit) {
                delay(SetupWaitSpec.OPEN_AFTER_MILLIS)
                late = true
            }
            // StatePage's column, with a spinner where its picture is.
            Box(Modifier.fillMaxSize().padding(top = top - GlassSpec.feather), contentAlignment = Alignment.TopCenter) {
                Column(
                    modifier = Modifier
                        .contentMaxWidth(LocalWindowLayout.current)
                        .fillMaxWidth()
                        .padding(horizontal = 32.dp, vertical = 56.dp)
                        .testTag(SetupWaitTags.CONNECTING),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Box(Modifier.size(64.dp), contentAlignment = Alignment.Center) {
                        PageProgressIndicator(Modifier.size(24.dp).testTag(SetupWaitTags.SPINNER), color = HappyTheme.colors.textSecondary, strokeWidth = 2.dp)
                    }
                    Spacer(Modifier.size(8.dp))
                    Text(
                        stringResource(R.string.pairing_connecting, name),
                        style = happyTextStyle(fontSize = 15, lineHeight = 21),
                        color = HappyTheme.colors.textSecondary,
                        textAlign = TextAlign.Center,
                    )
                    if (late) {
                        Spacer(Modifier.size(16.dp))
                        RoundButton(title = open, onClick = onOpen, display = RoundButtonDisplay.Inverted, modifier = Modifier.testTag(SetupWaitTags.OPEN))
                    }
                }
            }
        }
    }
}
