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
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import androidx.navigation.NavGraphBuilder
import androidx.navigation.NavHostController
import androidx.navigation.toRoute
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.ClusterCredit
import com.slopus.happy.agent.CreditTopUp
import com.slopus.happy.agent.CreditTopUp.Step
import com.slopus.happy.agent.PaymentsSource
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.analytics.ConfigAction
import com.slopus.happy.analytics.Control
import com.slopus.happy.analytics.OverlayShown
import com.slopus.happy.analytics.Screen
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.ui.browser.StripePage
import com.slopus.happy.ui.connection.BarTextControl
import com.slopus.happy.ui.connection.CloudBar
import com.slopus.happy.ui.connection.GetHelpMenu
import com.slopus.happy.ui.connection.LocalHeaderOver
import com.slopus.happy.ui.connection.LocalOnboardingHeader
import com.slopus.happy.ui.connection.Spinner
import com.slopus.happy.ui.page
import com.slopus.happy.ui.start.GrainGradient
import com.slopus.happy.ui.start.StartSpec
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.filter
import kotlinx.serialization.Serializable

/**
 * Add credit from a conversation whose turn failed because the team's Happy
 * credits ran out ([CreditTopUp]): onboarding's own steps ([CardStep],
 * [CreditStep]) and Stripe's pages, with no onboarding gate behind them.
 * Settings › Billing stays read-only and never opens it.
 */
@Serializable data class TopUpRoute(val connectionId: String)

object TopUpTags {
    const val PAGE = "topUp"
    const val LOADING = "topUp.loading"
}

/** What the server takes for one top-up, in minor units. */
private val TAKEN = 500L..100_000L

/** While a payment waits to be confirmed, how often the server is asked; it reads Stripe at most six times a minute. */
private const val PENDING_MILLIS = 10_000L

fun NavGraphBuilder.topUpRoutes(graph: AppGraph, nav: NavHostController) {
    page<TopUpRoute> { entry ->
        val connectionId = entry.toRoute<TopUpRoute>().connectionId
        val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return@page
        val topUp = rememberSaveable(connectionId, saver = Saver({ ArrayList(it.saved()) }, { CreditTopUp(ClusterCredit(session.client), it, session::creditAdded) })) {
            CreditTopUp(ClusterCredit(session.client), onAdded = session::creditAdded)
        }
        // Onboarding's amounts: the server's own where its gate names them.
        val offered = session.onboarding?.flow?.value?.onboarding?.gates?.firstNotNullOfOrNull { it.kind as? OnboardingGate.Kind.Payment }
        var left by remember { mutableStateOf(false) }
        TopUpPage(session.client, topUp, session.events, offered) {
            if (!left) {
                left = true
                nav.popBackStack()
            }
        }
    }
}

/** The page on [topUp]: the card where one is offered first, then the top-up, and back to the conversation ([leave]) once the server has the payment. */
@Composable
internal fun TopUpPage(client: AgentClient, topUp: CreditTopUp, events: Flow<AgentEvent>, offered: OnboardingGate.Kind.Payment?, leave: () -> Unit) {
    val state by topUp.state.collectAsStateWithLifecycle()
    LaunchedEffect(topUp) {
        topUp.load()
        // Brought back after its process died under Stripe's page: what was opened may be paid.
        quietly { topUp.check() }
    }
    LaunchedEffect(topUp, events) {
        events.filter { it.type == PaymentsSource.EVENT }.collect {
            quietly { if (topUp.state.value.step == Step.Card) topUp.checkCard() else topUp.check(event = true) }
        }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(topUp, state.pending, lifecycle) {
        if (state.pending) lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                delay(PENDING_MILLIS)
                quietly { topUp.check(event = true) }
            }
        }
    }
    val ink = if (HappyTheme.colors.dark) StartSpec.darkText else StartSpec.lightText
    val bar = remember { OnboardingBarActions() }
    val step = state.step
    Box(Modifier.fillMaxSize().testTag(TopUpTags.PAGE)) {
        CompositionLocalProvider(
            LocalOnboardingHeader provides { _ -> },
            LocalHeaderOver provides false,
            LocalOnboardingBarSlot provides OnboardingBarSlot(bar, step.name),
        ) {
            when (step) {
                Step.Loading -> Box(Modifier.fillMaxSize().testTag(TopUpTags.LOADING), contentAlignment = Alignment.Center) {
                    GrainGradient(palette = if (HappyTheme.colors.dark) StartSpec.darkPalette else StartSpec.lightPalette, modifier = Modifier.fillMaxSize())
                    Spinner()
                }
                Step.Failed -> Notice(
                    R.raw.state_owl, stringResource(R.string.cloud_onboarding_credit_title),
                    com.slopus.happy.ui.connection.networkProblem(R.string.cloud_onboarding_couldnt_check),
                    primary = stringResource(R.string.cloud_onboarding_try_again) to topUp::load,
                    primaryControl = Control.Retry,
                )
                Step.Refused -> Notice(R.raw.state_owl, stringResource(R.string.cloud_onboarding_credit_title), stringResource(R.string.credits_spent_member), primary = null)
                Step.Card -> {
                    OverlayShown(Screen.PaymentMethodAdd)
                    val checkout = rememberCheckout(topUp) {
                        Checkout(ConfigAction.PaymentMethodAdd, sync = {}, check = topUp::checkCard) { if (topUp.cardAdded) Checkout.Status.Done else Checkout.Status.Open }
                    }
                    CardStep(
                        stepActions(skip = topUp::skipCard, card = rememberCardHost(client, checkout, true to state.promotion, Control.BillingAddPaymentMethod)),
                        gateId = CARD,
                    )
                }
                Step.Credit -> {
                    val checkout = rememberCheckout(topUp) {
                        Checkout(ConfigAction.CreditPurchase, sync = {}, check = { topUp.check(said = StripePage.ended == StripePage.Ended.Done) }) {
                            val now = topUp.state.value
                            if (now.paid) Checkout.Status.Done else if (now.pending) Checkout.Status.Pending else Checkout.Status.Open
                        }
                    }
                    val amounts = offered?.takeIf { it.currency == state.currency }?.amounts?.filter { it in TAKEN }?.ifEmpty { null } ?: OnboardingGate.Kind.Payment.STANDARD
                    CreditStep(
                        OnboardingGate.Kind.Payment(amounts, state.currency),
                        stepActions(
                            done = state.paid,
                            leave = leave,
                            credit = rememberCreditHost(
                                checkout, true to state.promotion, topUp::start, Control.BillingBuyCredit,
                                body = when {
                                    state.pending -> stringResource(R.string.credits_pending)
                                    state.ended -> stringResource(R.string.credits_payment_ended)
                                    else -> state.bonus?.let { stringResource(R.string.credits_bonus, it.short()) }
                                },
                                pending = state.pending,
                            ),
                        ),
                        gateId = CREDIT,
                    )
                }
            }
        }
        Box(Modifier.windowInsetsPadding(WindowInsets.systemBars.union(WindowInsets.displayCutout).only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))) {
            CloudBar(ink, onBack = { Analytics.control(Control.Back); leave() }) {
                val skip = bar.action(step.name)
                if (skip != null) BarTextControl(skip, ink) else GetHelpMenu(ink)
            }
        }
    }
}

/** The steps' names here: no gate's, so their Skip is no gate's either. */
private const val CARD = "topUp.card"
private const val CREDIT = "topUp.credit"

private fun stepActions(done: Boolean = false, leave: () -> Unit = {}, skip: (() -> Unit)? = null, card: CardHost? = null, credit: CreditHost? = null) = OnboardingActions(
    skip = { skip?.invoke() },
    check = {},
    saveName = {},
    savePhoto = {},
    web = null,
    done = done,
    skippable = skip != null,
    leave = leave,
    card = card,
    credit = credit,
)

/** [ask], which nobody is waiting on: a failure is asked again by the next event, or the person. */
private suspend fun quietly(ask: suspend () -> Unit) {
    try {
        ask()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
    }
}
