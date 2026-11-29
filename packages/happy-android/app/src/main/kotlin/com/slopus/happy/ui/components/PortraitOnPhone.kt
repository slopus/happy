package com.slopus.happy.ui.components

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import androidx.compose.runtime.Composable
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.compose.LifecycleStartEffect
import java.util.WeakHashMap

/**
 * Holds a phone upright while the screen calling it is on screen (started),
 * as iOS's `portraitOnPhone`: Happy Cloud's choice, sign-in, servers and
 * onboarding, and the scanner. A tablet (smallest width 600 and up) still
 * turns. Screens over one another share the hold, and the last to go gives
 * the activity back the orientation it had.
 */
@Composable
fun PortraitOnPhone() {
    val context = LocalContext.current
    val phone = isPhone(LocalConfiguration.current)
    LifecycleStartEffect(context, phone) {
        val activity = context.activity()?.takeIf { phone }
        activity?.let(PortraitHold::take)
        onStopOrDispose { activity?.let(PortraitHold::give) }
    }
}

/** A phone, not a tablet, whichever way it is turned. */
fun isPhone(configuration: Configuration): Boolean = configuration.smallestScreenWidthDp < 600

/** The holds on each activity, and the orientation it had before the first. */
internal object PortraitHold {
    private class Hold(var count: Int, val before: Int)

    private val holds = WeakHashMap<Activity, Hold>()

    fun take(activity: Activity) {
        val hold = holds.getOrPut(activity) { Hold(0, activity.requestedOrientation) }
        if (hold.count++ == 0) activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
    }

    fun give(activity: Activity) {
        val hold = holds[activity] ?: return
        if (--hold.count > 0) return
        holds.remove(activity)
        activity.requestedOrientation = hold.before
    }
}

private tailrec fun Context.activity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.activity()
    else -> null
}
