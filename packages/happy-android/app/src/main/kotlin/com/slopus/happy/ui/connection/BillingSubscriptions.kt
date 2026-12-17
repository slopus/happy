package com.slopus.happy.ui.connection

import android.text.format.DateFormat
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.compositeOver
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.slopus.happy.R
import com.slopus.happy.agent.BillingState
import com.slopus.happy.agent.Money
import com.slopus.happy.agent.ServerSubscription
import com.slopus.happy.agent.ServerSubscription.Action
import com.slopus.happy.agent.ServerSubscription.Kind
import com.slopus.happy.agent.ServerSubscription.Status
import com.slopus.happy.agent.SubscriptionChange
import com.slopus.happy.agent.SubscriptionFeedback
import com.slopus.happy.agent.SubscriptionList
import com.slopus.happy.ui.components.DialogWindowMotion
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.components.LocalPageActive
import com.slopus.happy.ui.components.TrackOverlay
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import com.slopus.happy.ui.theme.HappyTheme
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** Fixed names only. A number, inbox or resource id never becomes a test tag. */
internal object SubscriptionTags {
    const val ROW = "billing.subscription"
    const val IDENTITY = "billing.identity"
    const val REFRESH = "billing.refresh"
    const val CONFIRM = "billing.confirm"
    const val DISMISS = "billing.dismiss"
    const val FEEDBACK = "billing.feedback"
    fun action(action: Action) = "billing.action.${action.name}"
}

/** Settings cards and 32 dp service tiles. Each full-width row is a single TalkBack stop, with no line caps. */
@Composable
internal fun SubscriptionGroups(state: BillingState.Ready, actions: BillingActions, locale: Locale) {
    when (val list = state.subscriptions) {
        SubscriptionList.Unsupported -> Unit
        SubscriptionList.Failed -> SubscriptionFailure(state, actions)
        is SubscriptionList.Available -> {
            val rows = list.rows
            if (rows.isEmpty()) {
                ItemGroup(title = stringResource(R.string.billing_subscriptions)) {
                    Item(title = stringResource(R.string.billing_sub_empty), titleLines = 0)
                }
                return
            }
            val (ended, live) = rows.partition { it.status == Status.Ended }
            val (attention, regular) = live.partition { it.inGrace || it.status == Status.NeedsConsent || it.status == Status.Unknown }
            SubscriptionGroup(R.string.billing_sub_attention, attention, actions, locale)
            SubscriptionGroup(R.string.billing_subscriptions, regular, actions, locale)
            SubscriptionGroup(R.string.billing_sub_expired, ended, actions, locale)
        }
    }
}

@Composable
private fun SubscriptionGroup(title: Int, rows: List<ServerSubscription>, actions: BillingActions, locale: Locale) {
    if (rows.isEmpty()) return
    val format = remember(locale) { SimpleDateFormat(DateFormat.getBestDateTimePattern(locale, "yMMMd"), locale) }
    ItemGroup(title = stringResource(title)) {
        for (row in rows) {
            val price = row.price ?: row.authorizedPrice?.takeIf { row.status == Status.Ended }
            val issue = if (row.status == Status.Grace) row.reasonText()?.let { stringResource(it) } else null
            val summary = listOfNotNull(issue ?: row.statusText(), price?.let { row.priceText(it, locale) }).joinToString(" · ")
            Item(
                title = row.label,
                subtitle = listOfNotNull(stringResource(row.service()), summary, row.dateLine(locale, format)).joinToString("\n"),
                titleLines = 0, subtitleLines = 0,
                icon = { ServiceTile(row.kind) },
                onClick = { actions.onSubscription(row.id) },
                modifier = Modifier.testTag(SubscriptionTags.ROW),
            )
        }
    }
}

@Composable
private fun ServiceTile(kind: Kind) = when (kind) {
    Kind.Phone -> SettingsTile(Ionicon.PhonePortraitOutline, SettingsTiles.green)
    Kind.Mail -> SettingsTile(Ionicon.MailOutline, SettingsTiles.blue)
    Kind.Unknown -> SettingsTile(Ionicon.CardOutline, SettingsTiles.gray)
}

private fun ServerSubscription.service() = when (kind) {
    Kind.Phone -> R.string.billing_sub_phone
    Kind.Mail -> R.string.billing_sub_mail
    Kind.Unknown -> R.string.billing_subscription
}

@Composable
private fun ServerSubscription.statusText() = stringResource(when (status) {
    Status.Active -> R.string.settings_account_status_active
    Status.NonRenewing -> R.string.billing_sub_ending
    Status.NeedsConsent -> R.string.billing_sub_consent
    Status.Grace -> R.string.billing_sub_grace
    Status.Ended -> R.string.billing_sub_expired
    Status.Unknown -> R.string.home_info_unknown
})

@Composable
private fun ServerSubscription.priceText(money: Money, locale: Locale): String {
    val amount = remember(money, locale) { money.text(locale) }
    return if (monthly) stringResource(R.string.billing_sub_monthly, amount) else amount
}

@Composable
private fun date(time: Long, locale: Locale): String {
    val skeleton = if (time % 60_000L == 0L) "yMMMdjmmz" else "yMMMdjmmsz"
    val format = remember(locale, skeleton) { SimpleDateFormat(DateFormat.getBestDateTimePattern(locale, skeleton), locale) }
    return format.format(Date(time))
}

/** Ended is the actual loss, independently of the last paid day and the grace period. */
@Composable
private fun ServerSubscription.dateLine(locale: Locale, compact: SimpleDateFormat? = null): String? {
    val (label, time) = when {
        status == Status.Ended -> R.string.billing_sub_ended to endedAt
        inGrace -> R.string.billing_sub_until to graceEndsAt
        status == Status.NonRenewing -> R.string.billing_sub_end to paidThrough
        status == Status.Active && autoRenew -> R.string.billing_sub_next to (nextAttemptAt ?: paidThrough)
        else -> R.string.billing_sub_paid to paidThrough
    }
    return time?.let { stringResource(label, compact?.format(Date(it)) ?: date(it, locale)) }
}

private fun ServerSubscription.reasonText() = when (reason) {
    "insufficient_credit" -> R.string.billing_sub_credit
    "spending_cap" -> R.string.billing_sub_cap
    "price_changed" -> R.string.billing_sub_price_changed
    "unavailable", "missing" -> R.string.billing_sub_unavailable
    "released" -> R.string.billing_sub_released
    "canceled" -> R.string.billing_sub_canceled
    "expired" -> R.string.billing_sub_expired
    else -> null
}

/** Same 16 dp inset as Billing. Keep time, recovery information and controls in separate wrapping rows. */
@Composable
internal fun SubscriptionDetail(state: BillingState.Ready, id: String, actions: BillingActions, locale: Locale) {
    if (state.subscriptions == SubscriptionList.Failed) return SubscriptionFailure(state, actions)
    val row = state.subscription(id)
    if (row == null) {
        ItemGroup {
            Item(title = stringResource(R.string.billing_sub_unavailable), titleLines = 0)
            RefreshSubscriptions(state, actions)
        }
        return
    }
    val prior = row.authorizedPrice?.takeIf { it != row.price }?.let { stringResource(R.string.billing_sub_previous, row.priceText(it, locale)) }
    val price = row.price?.let { row.priceText(it, locale) }
    val renewal = if (row.status == Status.Ended) null else stringResource(if (row.autoRenew) R.string.billing_sub_on else R.string.billing_sub_off)
    val details = listOfNotNull(
        prior?.takeIf { price != null },
        row.dateLine(locale),
        if (row.inGrace) row.nextAttemptAt?.let { stringResource(R.string.billing_sub_attempt, date(it, locale)) } else null,
        if (row.inGrace || row.status == Status.Ended) row.paidThrough?.let { stringResource(R.string.billing_sub_paid, date(it, locale)) } else null,
    )
    ItemGroup(title = stringResource(row.service())) {
        Item(
            title = row.label, titleLines = 0,
            subtitle = listOfNotNull(row.statusText(), renewal).joinToString(" · "), subtitleLines = 0,
            icon = { ServiceTile(row.kind) }, modifier = Modifier.testTag(SubscriptionTags.IDENTITY),
        )
        Item(
            title = price ?: prior ?: stringResource(R.string.settings_account_not_available), titleLines = 0,
            subtitle = details.joinToString("\n").ifEmpty { null }, subtitleLines = 0,
        )
    }
    val reason = row.reasonText()?.let { stringResource(it) }
    if (reason != null || row.notice != null) {
        ItemGroup {
            Item(
                title = reason ?: row.notice.orEmpty(), titleLines = 0,
                subtitle = row.notice?.takeIf { reason != null }, subtitleLines = 0,
                icon = if (row.inGrace || row.status == Status.NeedsConsent) ({ SettingsTile(Ionicon.AlertCircleOutline, SettingsTiles.orange) }) else null,
            )
            if (row.inGrace) {
                val account = state.account
                val cap = account.cap?.let { stringResource(R.string.billing_cap_spent, account.spentThisPeriod.text(locale), it.limit.text(locale)) }
                Item(title = stringResource(R.string.billing_available, account.available.text(locale)), titleLines = 0, subtitle = cap, subtitleLines = 0)
            }
        }
    }
    SubscriptionControls(row, state, actions, locale)
}

@Composable
private fun SubscriptionFailure(state: BillingState.Ready, actions: BillingActions) {
    ItemGroup(title = stringResource(R.string.billing_subscriptions)) {
        Item(title = stringResource(R.string.billing_sub_failed), titleLines = 0)
        RefreshSubscriptions(state, actions)
    }
}

/** Keep the Settings accent at text contrast on a light card, including destructive confirmations. */
@Composable
private fun actionColor(destructive: Boolean = false): Color {
    val colors = HappyTheme.colors
    val tint = if (destructive) colors.textDestructive else colors.textLink
    return if (colors.dark) tint else colors.text.copy(alpha = 0.36f).compositeOver(tint)
}

@Composable
private fun RefreshSubscriptions(state: BillingState.Ready, actions: BillingActions) {
    Item(
        title = stringResource(R.string.billing_sub_refresh), titleColor = actionColor(), titleLines = 0,
        onClick = actions.onRetry, showChevron = false, enabled = !state.busy, loading = state.refreshing && state.pending == null,
        modifier = Modifier.testTag(SubscriptionTags.REFRESH),
    )
}

private fun ServerSubscription.actionLabel(action: Action) = when (action) {
    Action.Enable -> when {
        status == Status.NeedsConsent -> R.string.billing_sub_approve
        authorizedPrice != null -> R.string.billing_sub_resume
        else -> R.string.billing_sub_enable
    }
    Action.Cancel -> if (inGrace) R.string.billing_sub_end_now else R.string.billing_sub_cancel
    Action.Retry -> R.string.billing_sub_retry
}

/** Changes use explicit buttons, never an optimistic switch. Drop a quote on pause or any row change. */
@Composable
private fun SubscriptionControls(row: ServerSubscription, state: BillingState.Ready, actions: BillingActions, locale: Locale) {
    var confirming by remember(row) { mutableStateOf<Action?>(null) }
    LifecycleEventEffect(Lifecycle.Event.ON_PAUSE) { confirming = null }
    val feedback = state.feedback?.takeIf { it.id == row.id }?.result
    ItemGroup {
        if (feedback != null) {
            val message = when (feedback) {
                SubscriptionFeedback.Result.Changed -> R.string.billing_sub_stale
                SubscriptionFeedback.Result.Failed -> R.string.billing_sub_uncertain
                SubscriptionFeedback.Result.RetryRequested -> R.string.billing_sub_queued
            }
            Item(
                title = stringResource(message), titleLines = 0,
                modifier = Modifier.testTag(SubscriptionTags.FEEDBACK).semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        for (action in listOf(Action.Enable, Action.Retry, Action.Cancel)) {
            if (!row.allows(action)) continue
            val destructive = action == Action.Cancel
            val pending = state.pending?.let { it.subscription.id == row.id && it.action == action } == true
            Item(
                title = stringResource(row.actionLabel(action)), titleLines = 0,
                titleColor = actionColor(destructive),
                onClick = { confirming = action }, enabled = !state.busy, loading = pending, showChevron = false,
                modifier = Modifier.testTag(SubscriptionTags.action(action)),
            )
        }
        RefreshSubscriptions(state, actions)
    }
    confirming?.let { action ->
        SubscriptionConfirmation(
            row, action, locale, enabled = !state.busy,
            onDismiss = { confirming = null },
            onConfirm = {
                confirming = null
                actions.onChange(SubscriptionChange(row, action))
            },
        )
    }
}

/** Material alert with a scrollable body and separately measured actions for larger fonts and long translations. */
@Composable
private fun SubscriptionConfirmation(
    row: ServerSubscription,
    action: Action,
    locale: Locale,
    enabled: Boolean,
    onDismiss: () -> Unit,
    onConfirm: () -> Unit,
) {
    TrackOverlay(true, onDismiss)
    if (!LocalPageActive.current) return
    val destructive = action == Action.Cancel
    AlertDialog(
        onDismissRequest = onDismiss,
        text = {
            DialogWindowMotion()
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(row.label, style = MaterialTheme.typography.titleLarge)
                when (action) {
                    Action.Enable -> {
                        Text(stringResource(R.string.billing_sub_terms, requireNotNull(row.price).text(locale)))
                        if (row.inGrace) Text(stringResource(R.string.billing_sub_charge_now))
                        else Text(stringResource(R.string.billing_sub_next, date(requireNotNull(row.paidThrough), locale)))
                    }
                    Action.Cancel -> {
                        if (row.inGrace) Text(stringResource(R.string.billing_sub_immediate), color = actionColor(destructive = true))
                        else Text(stringResource(R.string.billing_sub_cancel_at, date(requireNotNull(row.paidThrough), locale)))
                        Text(stringResource(if (row.kind == Kind.Phone) R.string.billing_sub_lose_phone else R.string.billing_sub_lose_mail))
                    }
                    Action.Retry -> Text(stringResource(R.string.billing_sub_retry_terms, requireNotNull(row.price).text(locale)))
                }
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss, modifier = Modifier.testTag(SubscriptionTags.DISMISS)) {
                Text(stringResource(R.string.common_back))
            }
        },
        confirmButton = {
            TextButton(
                onClick = onConfirm, enabled = enabled, modifier = Modifier.testTag(SubscriptionTags.CONFIRM),
                colors = if (destructive) ButtonDefaults.textButtonColors(contentColor = actionColor(destructive = true))
                else ButtonDefaults.textButtonColors(),
            ) { Text(stringResource(row.actionLabel(action))) }
        },
    )
}
