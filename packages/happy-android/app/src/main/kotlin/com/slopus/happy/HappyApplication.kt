package com.slopus.happy

import android.app.Application
import com.slopus.happy.agent.StartupLink
import com.slopus.happy.analytics.Analytics
import com.slopus.happy.data.DiskThread
import com.slopus.happy.diagnostics.traced
import com.slopus.happy.push.PushServices
import com.slopus.happy.ui.components.StateArt
import com.slopus.happy.ui.components.StateCompositions
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Deferred
import kotlin.concurrent.thread

class HappyApplication : Application() {
    /** The open agent connection's tunnel, started in [onCreate] when the process starts for the window. */
    private val startupLink = StartupLink()

    /** Built on first use. The main thread never asks for it: it waits for [graphReady]. */
    val graph: AppGraph by lazy {
        traced("AppGraph") {
            AppGraph(
                context = this,
                clientId = "android/${BuildConfig.VERSION_NAME}",
                defaultServerUrl = BuildConfig.DEFAULT_SERVER_URL,
                // Before the graph starts analytics, which would leave its own mark.
                welcome = WelcomeAssignment.kept(noBackupFilesDir, isNewInstall = !Analytics.hasStored(this)),
                startup = startupLink,
            ).also { PushServices.unregisterOnLogout(this, it) }
        }
    }

    /**
     * The graph, built off the main thread the first time the window asks:
     * it reads the account registry, the credentials and the preferences
     * from disk.
     */
    val graphReady: Deferred<AppGraph> by lazy {
        val built = CompletableDeferred<AppGraph>()
        thread(name = "app-graph") {
            try {
                built.complete(graph)
                // Every chat kept current while the app is away (ChatSyncJob); asked for once, then the system keeps it.
                com.slopus.happy.agent.ChatSyncJob.schedule(this)
                // Home's rows from disk while the window composes (research/cold-start.md).
                traced("warmHome") { graph.warmHome() }
                // What the first screens would otherwise read on the main thread: the push preferences, the glass switch.
                traced("PushServices") { PushServices.get(this) }
                com.slopus.happy.ui.components.glassBlurEnabled(this)
                // New work's robot and magic wand, there in its first frame.
                traced("StateCompositions") { StateCompositions.preload(this, listOf(StateArt.Action, StateArt.Ready, StateArt.Private)) }
                // A document's and a todo list's mark in home's rows, animated from their first frame.
                traced("ContentMarks") { for (raw in listOf(R.raw.state_checkmark, R.raw.state_memo)) StateCompositions.get(this, raw) }
            } catch (e: Throwable) {
                built.completeExceptionally(e)
            }
        }
        built
    }

    override fun onCreate() {
        super.onCreate()
        if (BuildConfig.DEBUG) DiskThread.watch()
        // Connecting needs neither the graph nor the window: it runs beside them (StartupLink).
        if (StartupLink.forWindow(this)) startupLink.start(this)
    }

    private val terminated = mutableListOf<() -> Unit>()

    /** [action] when the application ends: never on a phone, after each test under Robolectric. */
    fun whenTerminated(action: () -> Unit) = synchronized(terminated) { terminated += action }

    override fun onTerminate() {
        synchronized(terminated) { terminated.toList().also { terminated.clear() } }.forEach { it() }
        super.onTerminate()
    }
}
