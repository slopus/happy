package com.slopus.happy.ui.browser

import android.content.ActivityNotFoundException
import android.content.Context
import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import com.slopus.happy.ui.call.activity
import com.slopus.happy.ui.connect.DeepLinks

/**
 * A sign-in page the app closes itself once it knows the sign-in is done,
 * as iOS dismisses its Safari page: a Custom Tab started for a result in
 * the app's own task (no new task), so [close] can finish it with
 * `finishActivity` while it still has the screen. A page's own
 * `window.close()` can't close a Custom Tab, and the app may not bring
 * itself forward from the background. Only one is open at a time.
 */
internal object SignInTab {
    private const val REQUEST = 0x5162

    /**
     * [url] in a tab [close] can close: true. False when it went elsewhere
     * instead (an invite's own screen, the outside browser, or nowhere),
     * where there is nothing to close.
     */
    fun open(context: Context, url: String, dark: Boolean): Boolean {
        if (DeepLinks.offerCloudInvite(url)) return false
        val activity = context.activity() ?: run {
            openCustomTab(context, url, dark)
            return false
        }
        val intent = CustomTabsIntent.Builder().setShowTitle(true)
            .setColorScheme(if (dark) CustomTabsIntent.COLOR_SCHEME_DARK else CustomTabsIntent.COLOR_SCHEME_LIGHT)
            .build().intent.setData(Uri.parse(url))
        return try {
            @Suppress("DEPRECATION") // The Activity Result API keeps its request codes to itself, and finishActivity needs one.
            activity.startActivityForResult(intent, REQUEST)
            true
        } catch (_: ActivityNotFoundException) {
            openOutside(context, url)
            false
        } catch (_: SecurityException) {
            false
        }
    }

    /** Closes the tab [open] opened, if it is still there; nothing otherwise. */
    fun close(context: Context) {
        context.activity()?.finishActivity(REQUEST)
    }
}
