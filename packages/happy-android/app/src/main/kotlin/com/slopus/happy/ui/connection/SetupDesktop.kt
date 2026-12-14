package com.slopus.happy.ui.connection

import androidx.activity.compose.BackHandler
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.res.stringResource
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.ui.start.CloudDesktopRoute
import kotlinx.serialization.Serializable

/** Setup Desktop for the Happy Cloud server of connection [connectionId], over its home. */
@Serializable data class SetupDesktopRoute(val connectionId: String)

object SetupDesktopTags {
    const val PAIR = "setupDesktop.pair"
    const val SKIP = "setupDesktop.skip"
}

/**
 * The last step of a Happy Cloud server's onboarding walked on this phone
 * ([com.slopus.happy.onboarding.CloudOnboardingMarks.desktopOffers]),
 * after every step the server asks for: the same server on the computer
 * too. Pair my computer opens the Happy Cloud guide ([CloudDesktopRoute]),
 * whose scan signs the computer in once the four emoji match, which
 * answers this for good. Skip for now, and Back, answer it too and show
 * the server, which is open under it already: never offered again on this
 * phone, and never a step that holds the person.
 */
@Composable
internal fun SetupDesktopEntry(graph: AppGraph, nav: NavHostController, route: SetupDesktopRoute) {
    val connection = remember(route.connectionId) { graph.agentConnections.accounts.value.firstOrNull { it.id == route.connectionId } }
    val server = connection?.server
    val skip = {
        server?.let(graph.cloudOnboardingMarks::desktopSettled)
        nav.popBackStack()
        Unit
    }
    BackHandler(onBack = skip)
    SetupDesktopScreen(
        server = server?.let(com.slopus.happy.connection.HappyCloud::handle) ?: connection?.name.orEmpty(),
        onPair = { nav.navigate(CloudDesktopRoute(route.connectionId)) },
        onSkip = skip,
    )
}

/**
 * Setup Desktop in the Happy Cloud frame, pinned and raised as the
 * onboarding steps: the TV, "Setup Desktop", "Your server @name is
 * ready. Use it on your computer too." with the server in bold, Pair my
 * computer, and Skip for now under it. No back: Skip for now is the way
 * on, and system back does the same.
 */
@Composable
internal fun SetupDesktopScreen(server: String, onPair: () -> Unit, onSkip: () -> Unit) {
    val words = stringResource(R.string.setup_desktop_body, server)
    val body = remember(words, server) {
        buildAnnotatedString {
            append(words)
            val at = words.indexOf(server)
            if (at >= 0 && server.isNotEmpty()) addStyle(SpanStyle(fontWeight = FontWeight.SemiBold), at, at + server.length)
        }
    }
    CloudFrame(
        title = stringResource(R.string.setup_desktop_title),
        richBody = body,
        onBack = null,
        art = R.raw.state_tv,
        primary = CloudAction(stringResource(R.string.start_computer_action), onPair, tag = SetupDesktopTags.PAIR),
        secondary = CloudAction(stringResource(R.string.cloud_onboarding_skip), onSkip, tag = SetupDesktopTags.SKIP),
        pinActions = true,
        raised = true,
    )
}
