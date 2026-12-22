package com.slopus.happy.ui.gates

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.systemBars
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.ConfigAction
import com.slopus.happy.analytics.Control
import com.slopus.happy.analytics.configuring
import com.slopus.happy.agent.CardSetup
import com.slopus.happy.agent.PaymentsSource
import com.slopus.happy.agent.Promotion
import com.slopus.happy.onboarding.OnboardingApi
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.onboarding.playStoreUrl
import com.slopus.happy.ui.connection.CloudBar
import com.slopus.happy.ui.connection.CloudProfileScreen
import com.slopus.happy.ui.connection.GetHelpMenu
import com.slopus.happy.ui.connection.LocalHeaderOver
import com.slopus.happy.ui.connection.LocalOnboardingHeader
import com.slopus.happy.ui.connection.rememberPersonSeed
import com.slopus.happy.ui.page
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable

/**
 * One of a new server's gates, opened from its onboarding chat's card ([com.slopus.happy.ui.connection.CloudSetupSteps]):
 * the walk's own screen for it, as it works outside the chat (Kirill, 2026-12-19: every card approvable from the phone,
 * as on Desktop). Its name alone for the profile; Add a card and Add credit, Stripe's pages in the browser. It goes
 * back to the chat once the server says the gate is done, or with back.
 */
@Serializable data class ChatGateRoute(val connectionId: String, val gateId: String)

object ChatGateTags {
    fun page(gateId: String) = "chatGate.$gateId"
}

fun NavGraphBuilder.chatGateRoutes(graph: AppGraph, nav: NavHostController) {
    page<ChatGateRoute> { entry -> ChatGatePage(graph, nav, entry.toRoute<ChatGateRoute>()) }
}

@Composable
private fun ChatGatePage(graph: AppGraph, nav: NavHostController, route: ChatGateRoute) {
    val connectionId = route.connectionId
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val driver = session.onboarding ?: return
    // The chat's server isn't the open one: its link runs while this page shows, as while the chat does.
    LifecycleResumeEffect(connectionId) {
        graph.agentSessions.chatShown(connectionId)
        onPauseOrDispose { graph.agentSessions.chatHidden(connectionId) }
    }
    val answered by driver.answered.collectAsStateWithLifecycle()
    val flow by driver.flow.collectAsStateWithLifecycle()
    val onboarding = answered ?: flow.onboarding
    LaunchedEffect(driver) { runCatching { driver.check() } }
    val gate = onboarding?.gate(route.gateId)
    // Done, as the server says: back to the chat, whose card shows what it came to.
    var left by remember { mutableStateOf(false) }
    val leave = {
        if (!left) {
            left = true
            nav.popBackStack()
        }
    }
    LaunchedEffect(gate?.status) { if (gate?.status == OnboardingGate.Status.Done) leave() }
    // A payment event can finish the gate while the browser is still on top.
    val client = session.client
    LaunchedEffect(session) {
        session.events.filter { it.type == PaymentsSource.EVENT }.collect {
            runCatching { CardSetup.sync(client) }
            runCatching { driver.check() }
        }
    }
    val paying = gate?.payment == true
    val bonus by produceState<Pair<Boolean, Promotion?>>(false to null, connectionId, paying) {
        if (paying) value = true to Promotion.read(client, Promotion.CARD_BONUS)
    }
    val scope = rememberCoroutineScope()
    val actions = OnboardingActions(
        skip = { id ->
            val binding = driver.answered.value?.desktopHandoff?.sessionBinding
            OnboardingApi.skip(session.onboardingClient(graph.agentConnections.grant(connectionId)), id, binding)
            runCatching { driver.check() }
            leave()
        },
        check = driver::check,
        saveName = { name ->
            configuring(ConfigAction.ProfileSave) { session.profile.rename(name) }
            driver.check()
        },
        savePhoto = {},
        web = null,
        leave = leave,
        card = gate?.takeIf { it.kind == OnboardingGate.Kind.PaymentMethod }?.let { rememberCardHost(session, driver, it.id, bonus) },
        credit = gate?.takeIf { it.kind is OnboardingGate.Kind.Payment }?.let { rememberCreditHost(session, driver, it.id, bonus) },
        notifications = gate?.takeIf { it.kind is OnboardingGate.Kind.Notifications }?.let { rememberNotificationsHost(graph, connectionId, onboarding?.playStoreUrl) },
    )
    val ink = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText
    Box(Modifier.fillMaxSize().testTag(ChatGateTags.page(route.gateId))) {
        CompositionLocalProvider(LocalOnboardingHeader provides { _ -> }, LocalHeaderOver provides false) {
            when (val kind = gate?.kind) {
                OnboardingGate.Kind.Profile -> {
                    val profile by session.profile.state.collectAsStateWithLifecycle()
                    var saving by remember { mutableStateOf(false) }
                    var failed by remember { mutableStateOf(false) }
                    CloudProfileScreen(
                        server = graph.cloudOnboardingMarks.name(session.server) ?: session.server.orEmpty(),
                        seed = rememberPersonSeed(graph, connectionId),
                        suggested = profile.name.ifEmpty { null },
                        photo = null,
                        saving = saving,
                        failed = failed,
                        onChoosePhoto = {},
                        onSubmit = { typed ->
                            saving = true
                            failed = false
                            scope.launch {
                                try {
                                    actions.saveName(typed.trim())
                                    leave()
                                } catch (e: CancellationException) {
                                    throw e
                                } catch (_: Exception) {
                                    failed = true
                                } finally {
                                    saving = false
                                }
                            }
                        },
                        onBack = null,
                        saveControl = Control.GateProfileSave,
                        withPhoto = false,
                    )
                }
                OnboardingGate.Kind.PaymentMethod -> CardStep(actions, gate.id)
                is OnboardingGate.Kind.Payment -> CreditStep(kind, actions, gate.id)
                is OnboardingGate.Kind.Notifications -> NotificationsStep(actions, gate.id)
                else -> Unit
            }
        }
        Box(Modifier.windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
            CloudBar(ink, onBack = { Analytics.control(Control.Back); leave() }) { GetHelpMenu(ink) }
        }
    }
}
