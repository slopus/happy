package com.slopus.happy.ui.connection

import android.text.format.DateFormat
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewModelScope
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.BillingAccess
import com.slopus.happy.agent.BillingState
import com.slopus.happy.agent.Permission
import com.slopus.happy.agent.ClusterPayments
import com.slopus.happy.agent.LedgerEntry
import com.slopus.happy.agent.PaymentsSource
import com.slopus.happy.agent.SubscriptionChange
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.ui.SettingsRoute
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** A server’s credit, subscriptions and ledger. Only an existing service’s renewal can be changed. */
@Serializable data class AgentBillingRoute(val connectionId: String)

/** Only opaque keys travel on the stack. Identity, price and consent are never saved in it. */
@Serializable internal data class BillingSubscriptionRoute(val connectionId: String, val subscriptionId: String)

/**
 * Gen UI's `billing`: [connectionId]'s Billing, as Settings offers it, once
 * `GET /v0/payments` answers (at once where it answered before). Where it is
 * refused (no `payments.manage`, or no payments on the server) Settings opens
 * instead, as a settings link to a page the connection lacks (`servers` off
 * Happy Cloud), and nothing says why. An agent that can't be reached opens
 * Billing, which says so itself.
 */
fun NavHostController.openBilling(graph: AppGraph, connectionId: String, scope: CoroutineScope) {
    val session = graph.agentSessions.session(connectionId) ?: return
    if (graph.openAgentId.value != connectionId) return
    if (!session.permissions.value.allows(Permission.PAYMENTS_MANAGE)) return navigate(SettingsRoute())
    if (session.billingAvailable.value) return navigate(AgentBillingRoute(connectionId))
    scope.launch {
        val readable = ClusterPayments.readable(session.client)
        if (graph.openAgentId.value != connectionId) return@launch
        if (readable == false || !session.permissions.value.allows(Permission.PAYMENTS_MANAGE)) navigate(SettingsRoute())
        else navigate(AgentBillingRoute(connectionId))
    }
}

object AgentBillingTags {
    const val ROW = "agentSettings.billing"
    const val LOADING = "billing.loading"
    const val FAILED = "billing.failed"
    const val REFUSED = "billing.refused"
    const val BALANCE = "billing.balance"
    const val PENDING = "billing.pending"
    const val CAP = "billing.cap"
    const val METER = "billing.meter"
    const val METER_FILL = "billing.meterFill"
    const val NOTHING_YET = "billing.nothingYet"
    fun entry(id: String) = "billing.entry.$id"
    const val MORE = "billing.more"
}

/**
 * The page's own parts, on top of [ItemGroup]'s rows: the cap's meter (6
 * high, 3 round, 16 in from the card's sides and 12 under the Cap row, the
 * link colour on the selected surface, the warning colour once full), and a
 * ledger row's amount over its balance after (15/20 medium over 13/18).
 */
object BillingSpec {
    val meterHeight = 6.dp
    val meterRadius = 3.dp
    val meterInset = 16.dp
    val meterBottom = 12.dp
    val amount = happyTextStyle(fontSize = 15, lineHeight = 20, weight = FontWeight.Medium)
    val balanceAfter = happyTextStyle(fontSize = 13, lineHeight = 18)
}

class BillingActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    /** The next older page of the ledger. */
    val onMore: () -> Unit = {},
    val onSubscription: (String) -> Unit = {},
    val onChange: (SubscriptionChange) -> Unit = {},
)

/** One page's view of the connection's payments, for as long as the page is on the stack. */
internal class BillingHolder(graph: AppGraph, session: AgentSession) : ViewModel() {
    val source = PaymentsSource(
        ClusterPayments(session.client), session.events, viewModelScope,
        BillingAccess(session.connectionId, graph.openAgentId, session.permissions),
    )
}

@Composable
internal fun AgentBillingPage(graph: AppGraph, nav: NavHostController, owner: NavBackStackEntry, connectionId: String, subscriptionId: String? = null) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val source = viewModel(owner) { BillingHolder(graph, session) }.source
    val state by source.state.collectAsStateWithLifecycle()
    val users by session.team.users.collectAsStateWithLifecycle()
    // A popped detail can recompose the list from scratch while the holder stays alive.
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (source.state.value != BillingState.Loading) source.refresh()
    }
    AgentBillingScreen(
        state = state,
        names = users,
        subscriptionId = subscriptionId,
        actions = BillingActions(
            onBack = { nav.popBackStack() },
            onRetry = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.Retry); source.refresh() },
            onMore = { com.slopus.happy.analytics.Analytics.control(com.slopus.happy.analytics.Control.More); source.more() },
            onSubscription = { id ->
                if (graph.openAgentId.value == connectionId) nav.navigate(BillingSubscriptionRoute(connectionId, id)) { launchSingleTop = true }
            },
            onChange = source::change,
        ),
    )
}

/**
 * Settings › Billing. The phone buys no credit and edits no card or cap.
 * Server subscriptions renew only from credit the team already has.
 *
 * - Credit: the balance (its value as the detail), what is available and
 *   held under it, and what Stripe hasn't reported yet with a spinner.
 * - Monthly spending cap: one row with the cap (or No cap) and this month's
 *   spending; with a cap, its meter under it ([BillingSpec]).
 * - Activity: the ledger newest first, each its kind (a charge its memo),
 *   who and when, and its signed amount over the balance after; Show older.
 */
@Composable
fun AgentBillingScreen(
    state: BillingState,
    actions: BillingActions,
    names: Map<String, TeamUser> = emptyMap(),
    locale: Locale = Locale.getDefault(),
    subscriptionId: String? = null,
) {
    val title = if (subscriptionId == null) R.string.billing_title else R.string.billing_subscription
    AgentPage(stringResource(title), actions.onBack) {
        when (state) {
            BillingState.Loading -> ItemGroup {
                Item(title = stringResource(R.string.billing_reading), loading = true, showChevron = false, modifier = Modifier.testTag(AgentBillingTags.LOADING))
            }
            BillingState.Failed -> ItemGroup {
                Item(
                    title = stringResource(R.string.cloud_failed),
                    subtitle = stringResource(R.string.team_server_try_again),
                    onClick = actions.onRetry,
                    showChevron = false,
                    modifier = Modifier.testTag(AgentBillingTags.FAILED),
                )
            }
            BillingState.Refused -> ItemGroup {
                Item(title = stringResource(R.string.billing_refused), titleLines = 0, modifier = Modifier.testTag(AgentBillingTags.REFUSED))
            }
            is BillingState.Ready -> if (subscriptionId == null) BillingReady(state, actions, names, locale)
            else SubscriptionDetail(state, subscriptionId, actions, locale)
        }
    }
}

@Composable
private fun BillingReady(state: BillingState.Ready, actions: BillingActions, names: Map<String, TeamUser>, locale: Locale) {
    val account = state.account
    ItemGroup(title = stringResource(R.string.billing_credit)) {
        val held = account.held.minor
        Item(
            title = stringResource(R.string.billing_balance),
            detail = account.balance.text(locale),
            subtitle = when {
                account.balance.minor == 0L && held == 0L -> stringResource(R.string.billing_no_credit)
                held > 0 -> stringResource(R.string.billing_available_held, account.available.text(locale), account.held.text(locale))
                else -> stringResource(R.string.billing_available, account.available.text(locale))
            },
            icon = { SettingsTile(Ionicon.CardOutline, SettingsTiles.green) },
            modifier = Modifier.testTag(AgentBillingTags.BALANCE),
        )
        if (account.pending.minor > 0) {
            Item(
                title = stringResource(R.string.billing_pending, account.pending.text(locale)),
                loading = true,
                showChevron = false,
                modifier = Modifier.testTag(AgentBillingTags.PENDING),
            )
        }
    }
    ItemGroup(title = stringResource(R.string.billing_cap)) {
        val cap = account.cap
        val spent = account.spentThisPeriod.text(locale)
        Item(
            title = stringResource(R.string.billing_cap_row),
            detail = cap?.limit?.text(locale) ?: stringResource(R.string.billing_no_cap),
            subtitle = if (cap != null) stringResource(R.string.billing_cap_spent, spent, cap.limit.text(locale)) else stringResource(R.string.billing_spent, spent),
            modifier = Modifier.testTag(AgentBillingTags.CAP),
        )
        if (cap != null) CapMeter((account.spentThisPeriod.minor + account.held.minor).toFloat() / cap.limit.minor.coerceAtLeast(1))
    }
    SubscriptionGroups(state, actions, locale)
    ItemGroup(title = stringResource(R.string.billing_activity)) {
        if (state.ledger.isEmpty()) {
            Item(
                title = stringResource(R.string.billing_nothing_yet),
                subtitle = stringResource(R.string.billing_nothing_yet_detail),
                modifier = Modifier.testTag(AgentBillingTags.NOTHING_YET),
            )
        }
        for (entry in state.ledger) LedgerRow(entry, names, locale)
        if (state.nextCursor != null) {
            Item(
                title = stringResource(R.string.billing_show_older),
                onClick = actions.onMore,
                loading = state.loadingMore,
                enabled = !state.busy,
                showChevron = false,
                titleColor = HappyTheme.colors.textLink,
                modifier = Modifier.testTag(AgentBillingTags.MORE),
            )
        }
    }
}

/** How much of the cap is spent and held, [used] from 0 to past 1. */
@Composable
private fun CapMeter(used: Float) {
    val colors = HappyTheme.colors
    val shape = RoundedCornerShape(BillingSpec.meterRadius)
    Box(
        Modifier
            .testTag(AgentBillingTags.METER)
            .fillMaxWidth()
            .padding(start = BillingSpec.meterInset, end = BillingSpec.meterInset, bottom = BillingSpec.meterBottom)
            .height(BillingSpec.meterHeight)
            .clip(shape)
            .background(colors.surfaceSelected),
    ) {
        Box(
            Modifier
                .testTag(AgentBillingTags.METER_FILL)
                .fillMaxWidth(used.coerceIn(0f, 1f))
                .fillMaxHeight()
                .background(if (used >= 1f) colors.warningCritical else colors.textLink),
        )
    }
}

@Composable
private fun LedgerRow(entry: LedgerEntry, names: Map<String, TeamUser>, locale: Locale) {
    val title = when (entry.kind) {
        LedgerEntry.Kind.Charge -> entry.memo.takeIf(String::isNotBlank) ?: stringResource(R.string.billing_entry_charge)
        LedgerEntry.Kind.TopUp -> stringResource(R.string.billing_entry_top_up)
        LedgerEntry.Kind.Refund -> stringResource(R.string.billing_entry_refund)
        LedgerEntry.Kind.Adjustment -> stringResource(R.string.billing_entry_adjustment)
        null -> stringResource(R.string.billing_entry_other)
    }
    val who = entry.actor?.let { actor ->
        when (actor.kind) {
            LedgerEntry.ActorKind.Stripe -> stringResource(R.string.billing_actor_stripe)
            LedgerEntry.ActorKind.Operator -> stringResource(R.string.billing_actor_operator)
            LedgerEntry.ActorKind.Agent -> stringResource(R.string.billing_actor_agent)
            LedgerEntry.ActorKind.User -> actor.id?.let { names[it]?.name?.takeIf(String::isNotBlank) } ?: stringResource(R.string.billing_actor_member)
        }
    }
    val pattern = remember(locale) { DateFormat.getBestDateTimePattern(locale, "MMMdjmm") }
    val whenText = remember(pattern, entry.createdAt) { SimpleDateFormat(pattern, locale).format(Date(entry.createdAt)) }
    val colors = HappyTheme.colors
    Item(
        title = title,
        subtitle = if (who != null) "$who · $whenText" else whenText,
        subtitleLines = 1,
        rightElement = {
            Column(horizontalAlignment = Alignment.End) {
                Text(entry.amount.signed(locale), style = BillingSpec.amount, color = if (entry.amount.minor < 0) colors.text else colors.success, maxLines = 1)
                Text(stringResource(R.string.billing_balance_after, entry.balanceAfter.text(locale)), style = BillingSpec.balanceAfter, color = colors.textSecondary, maxLines = 1)
            }
        },
        modifier = Modifier.testTag(AgentBillingTags.entry(entry.id)),
    )
}
