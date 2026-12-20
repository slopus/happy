package com.slopus.happy.ui.conversation

import android.text.format.DateFormat
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import com.slopus.happy.R
import com.slopus.happy.conversation.AccountUsage
import com.slopus.happy.ui.theme.HappyTheme
import java.text.SimpleDateFormat
import java.util.Calendar
import java.util.Date

object ContextMeterTags {
    /** The usage ring before the model's name. */
    const val RING = "conversation.modes.ring"
}

/** Desktop's colours over `theme.css`: the ring's own voice with room, warning as little is left, error when almost nothing is. */
private object MeterInk {
    fun ink(dark: Boolean) = if (dark) Color(0xFFCAC4D0) else Color(0xFF49454F)
    fun compact(dark: Boolean) = if (dark) Color(0xFFFFAB00) else Color(0xFFFF9500)
    fun critical(dark: Boolean) = if (dark) Color(0xFFFF453A) else Color(0xFFFF3B30)
    fun usageTrack(dark: Boolean) = if (dark) Color(0xFF48484A) else Color(0xFFC0C0C0)
}

/**
 * Desktop's UsageRing: how much of a usage window is left, read like a
 * battery. The arc runs clockwise from twelve and drains as the window is
 * spent: quiet with room, orange when little is left, red when almost
 * nothing is or the account is blocked, its track then tinted, all red once
 * nothing is left.
 */
@Composable
internal fun UsageRing(left: Int, tone: AccountUsage.Tone, modifier: Modifier = Modifier, diameter: Dp = UsageRingSpec.size, tagged: Boolean = true) {
    val dark = HappyTheme.colors.dark
    val arc = when (tone) {
        AccountUsage.Tone.Ample -> MeterInk.ink(dark)
        AccountUsage.Tone.Low -> MeterInk.compact(dark)
        AccountUsage.Tone.Critical -> MeterInk.critical(dark)
    }
    val critical = MeterInk.critical(dark)
    val track = when {
        tone != AccountUsage.Tone.Critical -> MeterInk.usageTrack(dark)
        left <= 0 -> critical
        else -> critical.copy(alpha = 0.4f)
    }
    Canvas(modifier.size(diameter).then(if (tagged) Modifier.testTag(ContextMeterTags.RING) else Modifier)) {
        val stroke = UsageRingSpec.stroke.toPx()
        val inset = stroke / 2
        val ring = Size(size.width - stroke, size.height - stroke)
        drawArc(track, 0f, 360f, false, Offset(inset, inset), ring, style = Stroke(stroke))
        val share = left.coerceIn(0, 100) / 100f
        if (share > 0f) drawArc(arc, -90f, 360f * share, false, Offset(inset, inset), ring, style = Stroke(stroke, cap = if (left < 100) StrokeCap.Round else StrokeCap.Butt))
    }
}

/** The model chip's ring (desktop's `composer-model-control__warning`): 12 before the name, 6 apart. */
object UsageRingSpec {
    val size = 12.dp
    val gap = 6.dp
    val stroke = 2.dp
}

/** `usageWarning`'s words: "Weekly limit · 12% left · Resets Fri 4:10 PM", or "Session limit reached · Resets 3:05 PM". */
@Composable
internal fun usageWarningText(warning: AccountUsage.Warning, now: Long = System.currentTimeMillis()): String {
    val name = stringResource(if (warning.window.kind == AccountUsage.Window.Kind.Week) R.string.conversation_usage_week_limit else R.string.conversation_usage_session_limit)
    val head = if (warning.window.blocking) stringResource(R.string.conversation_usage_reached, name) else stringResource(R.string.conversation_usage_left, name, warning.left)
    val resets = warning.window.resetsAt?.let { " · " + stringResource(R.string.agent_input_usage_popup_resets, dayTime(it, now)) }.orEmpty()
    return head + resets
}

/** `localDayTime`: today's time alone; any other day leads with its weekday. */
@Composable
internal fun dayTime(ms: Long, now: Long): String {
    val context = LocalContext.current
    val locale = LocalConfiguration.current.locales[0]
    val time = DateFormat.getBestDateTimePattern(locale, if (DateFormat.is24HourFormat(context)) "Hm" else "hma")
    val sameDay = Calendar.getInstance().run {
        timeInMillis = ms
        val day = get(Calendar.YEAR) * 400 + get(Calendar.DAY_OF_YEAR)
        timeInMillis = now
        day == get(Calendar.YEAR) * 400 + get(Calendar.DAY_OF_YEAR)
    }
    val pattern = if (sameDay) time else "EEE " + time
    return SimpleDateFormat(pattern, locale).format(Date(ms))
}
