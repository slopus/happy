package com.slopus.happy.ui.components

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.browser.BrowserLink
import com.slopus.happy.connection.NoReturns
import com.slopus.happy.connection.linkReturned
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

object ConnectionWaitTags {
    const val WORDS = "connection.wait.words"
}

object ConnectionWaitSpec {
    /** A blip shorter than this is only loading; a phone with no network says so sooner. */
    const val GRACE_MILLIS = 3_000L
    const val OFFLINE_GRACE_MILLIS = 1_000L
    /** The words' middle under the spinner's: its 20 half, 16 between, half a line. */
    val words = 46.dp
}

/** Counts the times the way to the computer came back, for [com.slopus.happy.connection.untilAnswered] under an artifact's screen. */
val LocalLinkReturns = compositionLocalOf<StateFlow<Int>> { NoReturns }

/** [LocalLinkReturns]' count, following [link]. */
@Composable
fun rememberLinkReturns(link: BrowserLink?): StateFlow<Int> {
    val returns = remember { MutableStateFlow(0) }
    val before = remember { arrayOf(link) }
    LaunchedEffect(link) {
        if (linkReturned(before[0], link)) returns.value++
        before[0] = link
    }
    return returns
}

/**
 * Something is being read, however long the connection takes: the ordinary
 * loader ([LoadingIndicator]), and once it has been [waiting] on the
 * connection past a blip, what for under it: "Waiting for network…" while
 * the phone has none, else "Connecting…". No error and nothing to tap: it
 * goes on by itself.
 */
@Composable
fun ConnectionWait(waiting: Boolean, offline: Boolean, modifier: Modifier = Modifier) {
    var said by remember(waiting) { mutableStateOf(false) }
    LaunchedEffect(waiting, offline) {
        if (!waiting) return@LaunchedEffect
        delay(if (offline) ConnectionWaitSpec.OFFLINE_GRACE_MILLIS else ConnectionWaitSpec.GRACE_MILLIS)
        said = true
    }
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        LoadingIndicator()
        if (said) {
            Text(
                stringResource(if (offline) R.string.browser_waiting_for_network else R.string.voice_status_bar_connecting),
                style = happyTextStyle(fontSize = 15, lineHeight = 20),
                color = HappyTheme.colors.textSecondary,
                textAlign = TextAlign.Center,
                modifier = Modifier
                    .offset(y = ConnectionWaitSpec.words)
                    .padding(horizontal = 32.dp)
                    .testTag(ConnectionWaitTags.WORDS)
                    .semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
    }
}
