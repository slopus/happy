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
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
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
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentSession
import com.slopus.happy.agent.BillingBusy
import com.slopus.happy.agent.BillingProblem
import com.slopus.happy.agent.BillingState
import com.slopus.happy.agent.ClusterPayments
import com.slopus.happy.agent.LedgerEntry
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.PaymentMethod
import com.slopus.happy.agent.PaymentsAccount
import com.slopus.happy.agent.PaymentsSource
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.ui.browser.openCustomTab
import com.slopus.happy.ui.components.Alert
import com.slopus.happy.ui.components.AlertButton
import com.slopus.happy.ui.components.HappyAlert
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.Prompt
import com.slopus.happy.ui.components.PromptInputType
import com.slopus.happy.ui.components.PromptModal
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.happyTextStyle
import kotlinx.serialization.Serializable
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** A Happy Cluster server's Billing: its prepaid credit, the card it may keep, its monthly cap and ledger. */
@Serializable data class AgentBillingRoute(val connectionId: String)

object AgentBillingTags {
    const val ROW = "agentSettings.billing"
    const val LOADING = "billing.loading"
    const val FAILED = "billing.failed"
    const val REFUSED = "billing.refused"
    const val TEST_MODE = "billing.testMode"
    const val UNAVAILABLE = "billing.unavailable"
    const val BALANCE = "billing.balance"
    const val PENDING = "billing.pending"
    fun preset(minor: Long) = "billing.preset.$minor"
    const val OTHER_AMOUNT = "billing.otherAmount"
    const val METHOD = "billing.method"
    const val SETUP = "billing.setup"
    const val PORTAL = "billing.portal"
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

/** The page's actions; Stripe's pages open from the page itself, not from these. */
class BillingActions(
    val onBack: () -> Unit = {},
    val onRetry: () -> Unit = {},
    /** Buys this many minor units of credit. */
    val onTopUp: (Long) -> Unit = {},
    /** Asks for another amount. */
    val onOtherAmount: () -> Unit = {},
    val onSetup: () -> Unit = {},
    val onPortal: () -> Unit = {},
    /** Asks for the cap. */
    val onCap: () -> Unit = {},
    val onMore: () -> Unit = {},
)

/** One page's view of the connection's payments, for as long as the page is on the stack. */
internal class BillingHolder(session: AgentSession) : ViewModel() {
    val source = PaymentsSource(ClusterPayments(session.client), session.events, viewModelScope)
}

@Composable
internal fun AgentBillingPage(graph: AppGraph, nav: NavHostController, connectionId: String) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) } ?: return
    val source = viewModel { BillingHolder(session) }.source
    val state by source.state.collectAsStateWithLifecycle()
    val busy by source.busy.collectAsStateWithLifecycle()
    val problem by source.problem.collectAsStateWithLifecycle()
    val users by session.team.users.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val dark = HappyTheme.colors.dark
    val open: (String) -> Unit = { url -> openCustomTab(context, url, dark) }
    // Back from Stripe (any later resume while the page is open), the server reads Stripe again; the first read is the source's own.
    var resumed by remember { mutableStateOf(false) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) {
        if (resumed) source.sync()
        resumed = true
    }
    var asking by rememberSaveable { mutableStateOf<String?>(null) }
    AgentBillingScreen(
        state = state,
        busy = busy,
        names = users,
        actions = BillingActions(
            onBack = { nav.popBackStack() },
            onRetry = source::refresh,
            onTopUp = { source.topUp(it, open) },
            onOtherAmount = { asking = ASK_AMOUNT },
            onSetup = { source.setup(open) },
            onPortal = { source.portal(open) },
            onCap = { asking = ASK_CAP },
            onMore = source::more,
        ),
    )
    val account = (state as? BillingState.Ready)?.account
    if (account != null && asking == ASK_AMOUNT) {
        PromptModal(
            Prompt(
                title = stringResource(R.string.billing_add_credit),
                message = topUpBounds(account.currency),
                placeholder = Money.symbol(account.currency),
                confirmText = stringResource(R.string.billing_add_credit),
                inputType = PromptInputType.Decimal,
                allowBlank = false,
            ) { typed -> if (typed != null) source.topUp(Money.parse(typed, account.currency), open) },
            onDismiss = { asking = null },
        )
    }
    if (account != null && asking == ASK_CAP) {
        PromptModal(
            Prompt(
                title = stringResource(R.string.billing_cap),
                message = stringResource(R.string.billing_cap_footer),
                placeholder = stringResource(R.string.billing_no_cap),
                defaultValue = account.cap?.limit?.let(::plainAmount).orEmpty(),
                confirmText = stringResource(R.string.common_save),
                inputType = PromptInputType.Decimal,
            ) { typed -> if (typed != null) source.saveCap(typed) },
            onDismiss = { asking = null },
        )
    }
    problem?.let { BillingProblemAlert(it, account?.currency ?: "usd", source::dismissProblem) }
}

private const val ASK_AMOUNT = "amount"
private const val ASK_CAP = "cap"

/** A cap as it is typed back: "200", "12.5", in the major unit with no symbol or grouping. */
internal fun plainAmount(money: Money): String =
    java.math.BigDecimal.valueOf(money.minor, money.exponent).stripTrailingZeros().toPlainString()

@Composable
private fun topUpBounds(currency: String): String = stringResource(
    R.string.billing_amount_bounds,
    Money(PaymentsSource.TOP_UP_MIN, currency).text(whole = true),
    Money(PaymentsSource.TOP_UP_MAX, currency).text(whole = true),
)

@Composable
private fun BillingProblemAlert(problem: BillingProblem, currency: String, onDismiss: () -> Unit) {
    val message = when (problem) {
        BillingProblem.Unavailable -> stringResource(R.string.billing_problem_unavailable)
        BillingProblem.Forbidden -> stringResource(R.string.problem_forbidden)
        BillingProblem.BadAmount -> stringResource(R.string.billing_problem_amount) + " " + topUpBounds(currency)
        is BillingProblem.Failed -> problem.said ?: stringResource(R.string.cloud_failed)
    }
    HappyAlert(
        Alert(title = stringResource(R.string.billing_problem_title), message = message, buttons = listOf(AlertButton(stringResource(R.string.common_ok)))),
        onDismiss = onDismiss,
    )
}

/**
 * Settings › Billing, desktop's Payments (HappyAgentPaymentsSettings) in
 * Settings' cards. Stripe hosts every page that takes a card or money; this
 * page only says where things stand and sends the reader there.
 *
 * - Test mode, where Stripe is in it: one row saying so, at the top.
 * - Credit: the balance (its value as the detail), what is available and
 *   held under it, and what Stripe hasn't reported yet with a spinner.
 * - Add credit: desktop's presets ($10, $25, $50, $100) and Other amount,
 *   each straight to Stripe Checkout. A card on file is never needed.
 * - Payment method: the card (brand, last four, expiry) or "Nothing on file
 *   yet", Add card or Replace card (optional), and Billing history, Stripe's
 *   portal, once there is a card, a payment or a ledger line.
 * - Monthly spending cap: one row with the cap (or No cap) and this month's
 *   spending; with a cap, its meter under it ([BillingSpec]).
 * - Activity: the ledger newest first, each its kind (a charge its memo),
 *   who and when, and its signed amount over the balance after; Show older.
 *
 * A server that takes no payments now ([PaymentsAccount.enabled] false)
 * shows the balance, cap and activity read-only and says why.
 */
@Composable
fun AgentBillingScreen(
    state: BillingState,
    busy: BillingBusy?,
    actions: BillingActions,
    names: Map<String, TeamUser> = emptyMap(),
    locale: Locale = Locale.getDefault(),
) {
    AgentPage(stringResource(R.string.billing_title), actions.onBack) {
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
            is BillingState.Ready -> BillingReady(state, busy, actions, names, locale)
        }
    }
}

@Composable
private fun BillingReady(state: BillingState.Ready, busy: BillingBusy?, actions: BillingActions, names: Map<String, TeamUser>, locale: Locale) {
    val account = state.account
    val enabled = account.enabled
    val idle = busy == null
    if (account.testMode || !enabled) {
        ItemGroup {
            if (account.testMode) {
                Item(
                    title = stringResource(R.string.billing_test_mode),
                    titleLines = 0,
                    icon = { SettingsTile(Ionicon.FlaskOutline, SettingsTiles.orange) },
                    modifier = Modifier.testTag(AgentBillingTags.TEST_MODE),
                )
            }
            if (!enabled) {
                Item(
                    title = stringResource(R.string.billing_unavailable),
                    titleLines = 0,
                    icon = { SettingsTile(Ionicon.InformationCircleOutline, SettingsTiles.gray) },
                    modifier = Modifier.testTag(AgentBillingTags.UNAVAILABLE),
                )
            }
        }
    }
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
    if (enabled) {
        ItemGroup(title = stringResource(R.string.billing_add_credit), footer = stringResource(R.string.billing_add_credit_footer)) {
            for (major in PaymentsSource.PRESETS) {
                val minor = major * pow10(account.currency)
                Item(
                    title = Money(minor, account.currency).text(locale, whole = true),
                    onClick = { actions.onTopUp(minor) },
                    enabled = idle,
                    showChevron = false,
                    titleColor = HappyTheme.colors.textLink,
                    modifier = Modifier.testTag(AgentBillingTags.preset(minor)),
                )
            }
            Item(
                title = stringResource(R.string.billing_other_amount),
                onClick = actions.onOtherAmount,
                enabled = idle,
                loading = busy == BillingBusy.TopUp,
                showChevron = false,
                titleColor = HappyTheme.colors.textLink,
                modifier = Modifier.testTag(AgentBillingTags.OTHER_AMOUNT),
            )
        }
        val method = account.paymentMethod
        // Stripe's portal opens for any team, but before a card, a payment or a ledger line it has nothing to show.
        val portal = method != null || state.ledger.isNotEmpty() || account.pending.minor > 0
        ItemGroup(
            title = stringResource(R.string.billing_payment_method),
            footer = stringResource(if (method != null) R.string.billing_method_footer else R.string.billing_method_footer_none),
        ) {
            Item(
                title = method?.let { methodTitle(it) } ?: stringResource(R.string.billing_nothing_on_file),
                subtitle = method?.let { methodExpiry(it) },
                icon = { SettingsTile(Ionicon.CardOutline, SettingsTiles.blue) },
                modifier = Modifier.testTag(AgentBillingTags.METHOD),
            )
            Item(
                title = stringResource(if (method != null) R.string.billing_replace_card else R.string.billing_add_card),
                onClick = actions.onSetup,
                enabled = idle,
                loading = busy == BillingBusy.Setup,
                showChevron = false,
                titleColor = HappyTheme.colors.textLink,
                modifier = Modifier.testTag(AgentBillingTags.SETUP),
            )
            if (portal) {
                Item(
                    title = stringResource(R.string.billing_history),
                    subtitle = stringResource(R.string.billing_history_detail),
                    onClick = actions.onPortal,
                    enabled = idle,
                    loading = busy == BillingBusy.Portal,
                    rightElement = { com.slopus.happy.ui.components.Icon(Ionicon.OpenOutline, 18.dp, HappyTheme.colors.grouped.chevron) },
                    modifier = Modifier.testTag(AgentBillingTags.PORTAL),
                )
            }
        }
    }
    ItemGroup(title = stringResource(R.string.billing_cap), footer = if (enabled) stringResource(R.string.billing_cap_footer) else null) {
        val cap = account.cap
        val spent = account.spentThisPeriod.text(locale)
        Item(
            title = stringResource(R.string.billing_cap_row),
            detail = cap?.limit?.text(locale) ?: stringResource(R.string.billing_no_cap),
            subtitle = if (cap != null) stringResource(R.string.billing_cap_spent, spent, cap.limit.text(locale)) else stringResource(R.string.billing_spent, spent),
            onClick = if (enabled) actions.onCap else null,
            enabled = idle || busy == BillingBusy.Cap,
            loading = busy == BillingBusy.Cap,
            modifier = Modifier.testTag(AgentBillingTags.CAP),
        )
        if (cap != null) CapMeter((account.spentThisPeriod.minor + account.held.minor).toFloat() / cap.limit.minor.coerceAtLeast(1))
    }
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
                showChevron = false,
                titleColor = HappyTheme.colors.textLink,
                modifier = Modifier.testTag(AgentBillingTags.MORE),
            )
        }
    }
}

private fun pow10(currency: String): Long {
    var unit = 1L
    repeat(Money.exponentOf(currency)) { unit *= 10 }
    return unit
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

/** "Visa ending 4242", "Link", "Card". */
@Composable
private fun methodTitle(method: PaymentMethod): String {
    if (method.link) return stringResource(R.string.billing_link)
    val brand = method.brand?.replaceFirstChar { it.titlecase(Locale.getDefault()) } ?: stringResource(R.string.billing_card)
    return method.last4?.let { stringResource(R.string.billing_card_ending, brand, it) } ?: brand
}

/** "Expires 04/30"; null without both. */
@Composable
private fun methodExpiry(method: PaymentMethod): String? {
    val month = method.expMonth ?: return null
    val year = method.expYear ?: return null
    return stringResource(R.string.billing_card_expires, "%02d/%02d".format(month, year % 100))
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
