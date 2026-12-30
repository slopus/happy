package com.slopus.happy.ui.connection

import android.icu.text.MeasureFormat
import android.icu.text.NumberFormat
import android.icu.util.Measure
import android.icu.util.MeasureUnit
import android.text.format.DateFormat
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.currentStateAsState
import com.slopus.happy.R
import com.slopus.happy.agent.AccountDevice
import com.slopus.happy.location.PersonEnvironment
import com.slopus.happy.location.PersonLocation
import com.slopus.happy.ui.components.Ionicon
import com.slopus.happy.ui.components.Item
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.settings.SettingsTile
import com.slopus.happy.ui.settings.SettingsTiles
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Date
import java.util.Locale
import java.util.TimeZone

/** One known thing about where and when a person is. */
internal data class EnvironmentRow(val tag: String, val icon: Ionicon, val title: Int, val value: String)

/**
 * What [environment] knows, as the profile lists it: their local time with
 * its zone, their language, the device they were last on and when, where
 * they are with how that is known, and, on [own] profile alone, the
 * coordinates. A thing not known has no row.
 */
@Composable
internal fun environmentRows(environment: PersonEnvironment, own: Boolean): List<EnvironmentRow> {
    val context = LocalContext.current
    val resources = LocalResources.current
    val locale = LocalConfiguration.current.locales[0]
    val now = rememberMinute()
    val time = environment.timeZone?.let { id -> runCatching { ZoneId.of(id) }.getOrNull() }?.let { zone ->
        val at = Instant.ofEpochMilli(now)
        val clock = DateFormat.getTimeFormat(context).apply { timeZone = TimeZone.getTimeZone(zone) }.format(Date(now))
        // Another day there than here is said too.
        val there = at.atZone(zone)
        val day = if (there.toLocalDate() == at.atZone(ZoneId.systemDefault()).toLocalDate()) null else there.format(DateTimeFormatter.ofPattern("EEE", locale))
        val name = TimeZone.getTimeZone(zone).let { it.getDisplayName(it.inDaylightTime(Date(now)), TimeZone.LONG, locale) }
        listOfNotNull(listOfNotNull(day, clock).joinToString(" "), name).joinToString(" · ")
    }
    val language = environment.languages.firstOrNull()?.let { tag -> Locale.forLanguageTag(tag).getDisplayName(locale).replaceFirstChar { it.titlecase(locale) }.ifEmpty { null } }
    val kind = when (environment.deviceKind) {
        null -> null
        "phone" -> R.string.devices_kind_phone
        "tablet" -> R.string.devices_kind_tablet
        "desktop" -> R.string.devices_kind_computer
        "web" -> R.string.devices_kind_browser
        else -> R.string.devices_unknown
    }
    // Kept to the minute, unlike an account's devices.
    val active = environment.lastActiveAt?.let { lastUsed(resources, it, now, precision = 2 * 60_000L) }
    val location = environment.location
    return listOfNotNull(
        time?.let { EnvironmentRow(MemberProfileTags.LOCAL_TIME, Ionicon.TimeOutline, R.string.location_row_time, it) },
        language?.let { EnvironmentRow(MemberProfileTags.LANGUAGE, Ionicon.LanguageOutline, R.string.settings_language_title, it) },
        listOfNotNull(kind?.let { stringResource(it) }, active).joinToString(" · ").ifEmpty { null }
            ?.let { EnvironmentRow(MemberProfileTags.DEVICE, Ionicon.PhonePortraitOutline, R.string.location_row_device, it) },
        location?.let { locationWords(it, locale) }?.let { EnvironmentRow(MemberProfileTags.LOCATION, Ionicon.LocationOutline, R.string.location_title, it) },
        location?.takeIf { own }?.let(::coordinates)?.let { EnvironmentRow(MemberProfileTags.COORDINATES, Ionicon.PinOutline, R.string.location_row_coordinates, it) },
    )
}

/** "Berlin, Germany (estimated from network)", "Within 2.1 km (from device)"; null where neither a place nor a radius is known. */
@Composable
private fun locationWords(location: PersonLocation, locale: Locale): String? {
    val place = placeName(location, locale)
    val within = location.accuracyMeters?.takeIf { location.fromDevice }?.let { stringResource(R.string.location_within, distance(it, locale)) }
    val words = listOfNotNull(place, within).joinToString(" · ").ifEmpty { return null }
    return stringResource(if (location.fromDevice) R.string.location_from_device else R.string.location_from_network, words)
}

/** The city, else the region, and the country in the reader's language. */
internal fun placeName(location: PersonLocation, locale: Locale): String? {
    val country = location.country?.let { code -> runCatching { Locale.Builder().setRegion(code).build().getDisplayCountry(locale) }.getOrNull() ?: code }
    return listOfNotNull(location.city ?: location.region, country).distinct().joinToString(", ").ifEmpty { null }
}

/** Whole metres under a kilometre, then kilometres, to a tenth under ten. */
internal fun distance(meters: Double, locale: Locale): String {
    val kilometers = meters >= 1_000
    val value = if (kilometers) meters / 1_000 else meters
    val number = NumberFormat.getInstance(locale).apply { maximumFractionDigits = if (kilometers && value < 10) 1 else 0 }
    return MeasureFormat.getInstance(locale, MeasureFormat.FormatWidth.SHORT, number).format(Measure(value, if (kilometers) MeasureUnit.KILOMETER else MeasureUnit.METER))
}

/** Latitude, longitude: to about a kilometre, or a metre where the fix is that good. */
internal fun coordinates(location: PersonLocation): String? {
    val latitude = location.latitude ?: return null
    val longitude = location.longitude ?: return null
    return String.format(Locale.ROOT, if (location.exact) "%.5f, %.5f" else "%.2f, %.2f", latitude, longitude)
}

/** The time now, told again as each minute turns while the page is in front. */
@Composable
private fun rememberMinute(): Long {
    val clock = LocalNow.current
    val state by LocalLifecycleOwner.current.lifecycle.currentStateAsState()
    val now by produceState(clock(), clock, state.isAtLeast(Lifecycle.State.RESUMED)) {
        while (true) {
            value = clock()
            delay(60_000 - value % 60_000)
        }
    }
    return now
}

@Composable
internal fun EnvironmentItem(row: EnvironmentRow) = Item(
    title = stringResource(row.title),
    subtitle = row.value,
    subtitleLines = 0,
    icon = { SettingsTile(row.icon, SettingsTiles.gray) },
    showChevron = false,
    modifier = Modifier.testTag(row.tag),
)
