package com.slopus.happy.ui.connection

import com.slopus.happy.text.list
import android.content.res.Resources
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import androidx.navigation.NavHostController
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AccountDevice
import com.slopus.happy.agent.AccountDevicesRead
import com.slopus.happy.agent.AccountDevicesSource
import com.slopus.happy.text.plural
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.components.ItemGroup
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import com.slopus.happy.ui.theme.HappyTheme
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable

/** Settings › Devices on a Happy Cloud server: everywhere the person's Happy account is signed in. */
@Serializable data class AccountDevicesRoute(val connectionId: String)

object AccountDevicesTags {
    const val ROW = "agentSettings.devices"
    const val LOADING = "devices.loading"
    const val FAILED = "devices.failed"
    const val EMPTY = "devices.empty"
    fun device(id: String) = "devices.device.$id"
}

/** What the page shows: nothing read yet, a read that said why there is no list, or the list. */
sealed interface AccountDevicesState {
    data object Loading : AccountDevicesState
    data class Read(val read: AccountDevicesRead) : AccountDevicesState
}

/** Read now and every [REFRESH_MILLIS] while the page is showing; a failed read keeps a list read before. */
@Composable
internal fun AccountDevicesPage(graph: AppGraph, nav: NavHostController, connectionId: String) {
    val session = remember(connectionId) { graph.agentSessions.session(connectionId) }
    val source = remember(session) { session?.client?.let(::AccountDevicesSource) }
    AccountDevicesPolled(source, onBack = { nav.popBackStack() })
}

@Composable
internal fun AccountDevicesPolled(source: AccountDevicesSource?, onBack: () -> Unit) {
    var state by remember { mutableStateOf<AccountDevicesState>(AccountDevicesState.Loading) }
    var now by remember { mutableLongStateOf(System.currentTimeMillis()) }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    LaunchedEffect(source, lifecycle) {
        if (source == null) {
            state = AccountDevicesState.Read(AccountDevicesRead.Failed)
            return@LaunchedEffect
        }
        lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) {
            while (true) {
                val read = source.read()
                val before = (state as? AccountDevicesState.Read)?.read as? AccountDevicesRead.Loaded
                state = AccountDevicesState.Read(if (read == AccountDevicesRead.Failed && before != null) before else read)
                now = System.currentTimeMillis()
                delay(REFRESH_MILLIS)
            }
        }
    }
    AccountDevicesScreen(state, now, onBack)
}

private const val REFRESH_MILLIS = 30_000L

/**
 * Settings › Devices, desktop's: one card of every device signed in to the
 * person's Happy account, the most recently used first, as the server
 * orders them. Each row is the settings row: a 30 tile of the device's
 * kind (phone, tablet, laptop, globe; a key when unknown), its name, a
 * line of model, platform and version, Happy's version and the servers
 * it's on (or Account), and on the right "This device" in green or when it
 * last used the account, which the server keeps to 15 minutes, so anything
 * newer is "Active now". Read-only: nothing is signed out from here. A
 * server that can't list them says so in place of the card.
 */
@Composable
fun AccountDevicesScreen(state: AccountDevicesState, now: Long, onBack: () -> Unit) {
    val colors = HappyTheme.colors
    AgentPage(stringResource(R.string.devices_title), onBack = onBack) {
        when (state) {
            AccountDevicesState.Loading -> ItemGroup(Modifier.testTag(AccountDevicesTags.LOADING)) {
                Item(stringResource(R.string.common_loading), loading = true, showChevron = false)
            }
            is AccountDevicesState.Read -> when (val read = state.read) {
                is AccountDevicesRead.Loaded ->
                    if (read.devices.isEmpty()) {
                        ItemGroup(Modifier.testTag(AccountDevicesTags.EMPTY)) {
                            Item(stringResource(R.string.devices_empty), titleColor = colors.textSecondary, showChevron = false)
                        }
                    } else {
                        ItemGroup(footer = stringResource(R.string.devices_footer)) {
                            val resources = LocalResources.current
                            for (device in read.devices) {
                                Item(
                                    device.title(resources),
                                    modifier = Modifier.testTag(AccountDevicesTags.device(device.id)),
                                    subtitle = device.subtitle(resources),
                                    detail = if (device.current) stringResource(R.string.push_this_device) else lastUsed(resources, device.lastUsedAt, now),
                                    detailColor = if (device.current) colors.success else Color.Unspecified,
                                    icon = { SettingsTile(device.icon, SettingsTiles.gray) },
                                    showChevron = false,
                                )
                            }
                        }
                    }
                else -> ItemGroup(Modifier.testTag(AccountDevicesTags.FAILED)) {
                    val words = when (read) {
                        AccountDevicesRead.Unavailable -> R.string.devices_unavailable
                        AccountDevicesRead.Unsupported -> R.string.devices_unsupported
                        else -> R.string.devices_failed
                    }
                    Item(stringResource(words), titleLines = 0, showChevron = false)
                }
            }
        }
    }
}

/** Name, else model, else what kind it is, else "Unknown device". */
fun AccountDevice.title(resources: Resources): String = name ?: model ?: kind?.let {
    resources.getString(
        when (it) {
            AccountDevice.Kind.Phone -> R.string.devices_kind_phone
            AccountDevice.Kind.Tablet -> R.string.devices_kind_tablet
            AccountDevice.Kind.Desktop -> R.string.devices_kind_computer
            AccountDevice.Kind.Web -> R.string.devices_kind_browser
        },
    )
} ?: resources.getString(R.string.devices_unknown)

/** "Mac16,1 · macOS 15.2 · Happy 1.4.0 · acme, beta": what of it there is. */
fun AccountDevice.subtitle(resources: Resources): String? {
    val system = listOfNotNull(platform?.let { AccountDevice.platformName(it) ?: it }, osVersion).joinToString(" ").ifEmpty { null }
    val where = resources.list(servers).ifEmpty { if (account) resources.getString(R.string.devices_account) else null }
    return listOfNotNull(
        model?.takeIf { name != null && it != name },
        system,
        appVersion?.let { resources.getString(R.string.devices_app_version, it) },
        where,
    ).joinToString(" · ").ifEmpty { null }
}

val AccountDevice.icon: Ionicon
    get() = when (kind) {
        AccountDevice.Kind.Phone -> Ionicon.PhonePortraitOutline
        AccountDevice.Kind.Tablet -> Ionicon.TabletPortraitOutline
        AccountDevice.Kind.Desktop -> Ionicon.LaptopOutline
        AccountDevice.Kind.Web -> Ionicon.GlobeOutline
        null -> Ionicon.KeyOutline
    }

/** Active now inside [precision], the server's 15 minutes for account devices, then minutes, hours, Yesterday, days within a week, then a short date. */
fun lastUsed(resources: Resources, at: Long, now: Long, precision: Long = AccountDevice.PRECISION_MILLIS): String {
    val minutes = (now - at) / 60_000
    val hours = minutes / 60
    val days = hours / 24
    return when {
        now - at < precision -> resources.getString(R.string.status_active_now)
        minutes < 60 -> resources.getString(R.string.conversation_usage_minutes_ago, minutes.toInt())
        hours < 24 -> resources.getString(R.string.devices_hours_ago, hours.toInt())
        days < 2 -> resources.getString(R.string.session_history_yesterday)
        days < 7 -> resources.plural(R.plurals.session_history_days_ago, days.toInt(), days.toInt())
        else -> {
            val locale = java.util.Locale.getDefault()
            java.text.SimpleDateFormat(android.text.format.DateFormat.getBestDateTimePattern(locale, "MMMd"), locale).format(java.util.Date(at))
        }
    }
}
