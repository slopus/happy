package com.slopus.happy.ui.connection

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.connection.LinkState
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.Color
import com.slopus.happy.ui.components.LocalBarOnGlass
import com.slopus.happy.ui.start.HeroStep
import com.slopus.happy.ui.start.HeroTitle
import com.slopus.happy.ui.start.StartGallerySpec
import com.slopus.happy.ui.start.heroText
import com.slopus.happy.ui.components.HomeCardSpec
import com.slopus.happy.ui.components.PageProgressIndicator
import com.slopus.happy.ui.components.RoundButton
import com.slopus.happy.ui.components.RoundButtonDisplay
import com.slopus.happy.ui.components.RoundButtonSize
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.tablet.LocalMainPanel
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
 * ([com.slopus.happy.connection.AgentConnection.awaitsSetup]), in "Open
 * Happy on your computer"'s frame ([HeroStep]): the same still TV and title
 * where they stood there and on the pairing, with home's bar over it, clear,
 * for the account menu to go elsewhere and the computer's name giving way to
 * the link's status ([BarTitle]). "Continue setup on your computer" (iOS's
 * words) has Open anyway where Scan QR code was, for a computer that never
 * says it is done. Until the computer has said anything ([waiting] false) it
 * only says it is connecting, and Open anyway comes after
 * [SetupWaitSpec.OPEN_AFTER_MILLIS]. A Happy Cloud server whose AI step was
 * handed to the computer waits the same way ([cloud];
 * [com.slopus.happy.agent.AgentSession.awaitComputerSetup]), saying to open
 * Happy Cloud there with the same account and server; its way out
 * "Continue on this phone" (iOS's): the phone's own onboarding, where it
 * was left, for setup abandoned on the computer. Nothing here ends the wait but that button:
 * [onCheck] asks again while the page is resumed and at once on each
 * resume, as a waitlist does ([PollWhileShown]), and home takes this page's
 * place when the answer changes.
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
    companion: Boolean = false,
) {
    PollWhileShown { onCheck() }
    val open = stringResource(if (cloud) R.string.pairing_setup_here else R.string.pairing_setup_open)
    var late by remember { mutableStateOf(false) }
    LaunchedEffect(waiting) {
        if (waiting) return@LaunchedEffect
        delay(SetupWaitSpec.OPEN_AFTER_MILLIS)
        late = true
    }
    Box(Modifier.fillMaxSize()) {
        // "Open Happy on your computer"'s frame: the still TV and the title where they stood there and on the pairing.
        HeroStep(
            contentModifier = Modifier.testTag(if (waiting) SetupWaitTags.WAITING else SetupWaitTags.CONNECTING),
            words = {
                if (waiting) {
                    SetupWaitWords(cloud)
                } else {
                    // Before the computer has said anything: only that it is connecting, a spinner where the words will be.
                    PageProgressIndicator(Modifier.size(24.dp).testTag(SetupWaitTags.SPINNER), color = heroText(secondary = true), strokeWidth = 2.dp)
                    Spacer(Modifier.size(16.dp))
                    Text(
                        stringResource(R.string.pairing_connecting, name),
                        style = StartGallerySpec.body,
                        color = heroText(secondary = true),
                        textAlign = TextAlign.Center,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            },
            actions = {
                // Where Scan QR code was; the connecting page has it only once the wait is a long one.
                if (!companion && (waiting || late)) {
                    RoundButton(title = open, onClick = onOpen, display = RoundButtonDisplay.Inverted, modifier = Modifier.testTag(SetupWaitTags.OPEN))
                } else {
                    Spacer(Modifier.height(RoundButtonSize.Large.height))
                }
            },
        )
        // Home's bar, clear over the gradient: the account menu to go elsewhere, the name giving way to the link's status.
        CompositionLocalProvider(LocalBarOnGlass provides true) {
            AgentTopBar(
                tag = AgentHomeTags.BAR,
                container = Color.Transparent,
                navigationIcon = { AgentHomeLeading(LocalMainPanel.current?.drawer == true, accounts, onSwitchAccount, onAdd) },
                title = { BarTitle(name, link, AgentHomeTags.TITLE, AgentHomeTags.STATUS) },
                inset = HomeCardSpec.inset,
            )
        }
    }
}

@Composable
private fun SetupWaitWords(cloud: Boolean) {
    HeroTitle(stringResource(R.string.pairing_setup_title))
    Text(
        // Happy Cloud: which Happy on the computer, signed in as whom, so it is the same server's setup.
        stringResource(if (cloud) R.string.cloud_setup_wait_body else R.string.pairing_setup_body),
        style = StartGallerySpec.body,
        color = heroText(secondary = true),
        textAlign = TextAlign.Center,
        modifier = Modifier.fillMaxWidth(),
    )
}

/** The same wait during Cloud sign-in. The chat read reports presence and follows the computer. */
@Composable
internal fun CompanionWait(onBack: (() -> Unit)?) {
    Box(Modifier.fillMaxSize()) {
        HeroStep(contentModifier = Modifier.testTag(SetupWaitTags.WAITING), words = { SetupWaitWords(true) }, actions = {})
        CloudStepBar(ink = heroText(), onBack = onBack, end = null)
    }
}
