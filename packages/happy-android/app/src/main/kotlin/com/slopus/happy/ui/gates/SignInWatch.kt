package com.slopus.happy.ui.gates

import android.content.Context
import com.slopus.happy.R
import com.slopus.happy.agent.LoopbackService
import com.slopus.happy.plugins.InstallationStatus
import com.slopus.happy.plugins.PluginsSource
import com.slopus.happy.plugins.PluginsState
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withTimeoutOrNull

/**
 * A plugin's sign-in in a tab ([com.slopus.happy.ui.browser.SignInTab]),
 * watched until its installation is active, then the tab closed, as iOS
 * dismisses its page. With the tab over it the app is in the background,
 * where its live events stop, so the plugins are read every [POLL_MS]
 * instead, and [LoopbackService] holds the app up so Android doesn't
 * freeze it meanwhile. One sign-in at a time; [stop] when the app is back.
 */
internal class SignInWatch {
    private var job: Job? = null
    private var context: Context? = null

    /** Watches [installationId] in [plugins]; [done] once it is active. Starts its hold now, before the tab opens. */
    fun start(context: Context, scope: CoroutineScope, plugins: PluginsSource, installationId: String, name: String, done: () -> Unit) {
        stop()
        val app = context.applicationContext
        LoopbackService.hold(app, context.getString(R.string.cloud_plugin_sign_in_notification, name))
        this.context = app
        job = scope.launch {
            withTimeoutOrNull(WATCH_MS) {
                coroutineScope {
                    val poll = launch {
                        while (true) {
                            delay(POLL_MS)
                            plugins.refresh()
                        }
                    }
                    plugins.state.first { state ->
                        (state as? PluginsState.Loaded)?.snapshot?.installations
                            ?.any { it.id == installationId && it.status == InstallationStatus.Active } == true
                    }
                    poll.cancel()
                    done()
                }
            }
            stop()
        }
    }

    fun stop() {
        job?.cancel()
        job = null
        context?.let(LoopbackService::release)
        context = null
    }

    private companion object {
        const val POLL_MS = 2_000L
        /** Long past the hold's few minutes: the reads go on whenever the app runs, and stop when it is back. */
        const val WATCH_MS = 10 * 60_000L
    }
}
