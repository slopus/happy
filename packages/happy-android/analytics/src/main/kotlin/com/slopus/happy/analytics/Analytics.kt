package com.slopus.happy.analytics

import android.app.ActivityManager
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.util.Log
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import okhttp3.OkHttpClient
import java.io.File
import java.util.UUID
import kotlin.coroutines.CoroutineContext

/**
 * The facade the app calls, and all it calls: [start] once, then [record],
 * [errorShown] and [failureShown] with the typed events. Only a build that
 * sends ([AnalyticsTarget.of]) ever starts a client: never a test or a
 * build without a PostHog key, and a debug build only toward a local
 * capture endpoint. Until then, without one, and while analytics isn't
 * allowed, every call does nothing.
 */
object Analytics {
    @Volatile private var client: AnalyticsClient? = null
    private val offs = java.util.concurrent.CopyOnWriteArrayList<() -> Unit>()

    /**
     * Keeps and sends this build's events toward [target] from now on,
     * only while [switch] is on and [accountsOptedOut] is false: null until
     * the app has read every signed-in account's opt-out, which records
     * nothing meanwhile. [agent] (the account on screen, and its agent) and
     * [configuration] are read as each event is made; [links] and [network] feed `agent_connection_lost` while
     * analytics is on. [flags] is told each answer for this install's
     * PostHog flags, each ask that failed, and whenever analytics goes off.
     * [launch] is what this start found before analytics began (an
     * `rn_import_failed`): kept, as a crash from before is, only if this
     * launch's first answer is to send.
     */
    fun start(
        context: Context,
        target: AnalyticsTarget,
        switch: AnalyticsSwitch,
        accountsOptedOut: Flow<Boolean?>,
        scope: CoroutineScope,
        http: OkHttpClient,
        foreground: StateFlow<Boolean>,
        agent: () -> AnalyticsAgent,
        configuration: () -> AnalyticsEvent.AppOpened.Configuration,
        links: Flow<ConnectionIncidents.Link?>,
        network: Flow<Boolean>,
        flags: (FlagsNews) -> Unit,
        launch: List<AnalyticsEvent> = emptyList(),
    ) {
        val manager = context.getSystemService(ActivityManager::class.java)
        val signatures = CrashSignatures(File(context.noBackupFilesDir, CrashSignatures.FILE)).also { it.install() }
        val consent = combine(switch.on, accountsOptedOut) { on, out -> if (!on) false else out?.not() }
            .stateIn(scope, SharingStarted.Eagerly, null)
        val client = AnalyticsClient(
            scope = scope,
            prefs = switch.prefs,
            posthog = PostHog(http, target.apiKey, target.host),
            consent = consent,
            foreground = foreground,
            device = AnalyticsDevice.of(context, target),
            agent = agent,
            configuration = configuration,
            links = links,
            network = network,
            crash = {
                val kept = signatures.take()
                manager?.let { AppExits.last(it, context.packageName, kept) }
            },
            mark = { version ->
                manager?.let { AppExits.mark(it, version) }
                // Only where the system keeps exit records to tell it with.
                signatures.arm(version != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
            },
            flags = flags.takeIf { target.asksFlags },
            launch = launch,
            off = { offs.forEach { it() } },
        )
        this.client = client
        switch.onOff = client::revoke
        switch.onOn = client::allow
        client.start()
        scope.launch(Dispatchers.IO) { Retired.delete(context, switch.prefs) }
    }

    /**
     * [event], of [account]: the account the action happened in (a
     * conversation's, a sign-in's), or null for the one on screen.
     */
    fun record(event: AnalyticsEvent, account: AnalyticsAccount? = null) {
        client?.record(event, account)
    }

    /**
     * A screen that came to the top ([AnalyticsEvent.ScreenViewed]): the
     * app tells each arrival once; the same screen again within
     * [ScreenRepeats.WINDOW_MILLIS] is dropped here. [gate]: the setup step
     * the signup chat opened it for, which its controls and configuration
     * changes then carry (the screen itself never does).
     */
    fun screenViewed(event: AnalyticsEvent.ScreenViewed, account: AnalyticsAccount? = null, gate: OnboardingGateId? = null) {
        client?.screenViewed(event, account, gate)
    }

    /**
     * A page came to the top that no place names ([Place.Other]): the next
     * arrival's `previous_screen`, and no control is recorded on it.
     */
    fun elsewhere() {
        client?.elsewhere()
    }

    /**
     * A sheet or dialog [screen] opened over the place on top: its
     * `screen_viewed` now, and as [Overlay.closed] says it closed, the place
     * under it arrived at again (unless something else came over it meanwhile).
     * [gate]: as [screenViewed]'s.
     */
    fun overlay(screen: Screen, account: AnalyticsAccount? = null, gate: OnboardingGateId? = null): Overlay =
        client?.overlay(screen, account, gate) ?: Overlay.None

    /** Whether an earlier launch left anything of analytics on this phone. Read before [start], which leaves something. */
    fun hasStored(context: Context): Boolean = try {
        context.getSharedPreferences(AnalyticsSwitch.PREFS_NAME, Context.MODE_PRIVATE).all.isNotEmpty() ||
            File(context.noBackupFilesDir, "analytics").exists()
    } catch (_: Exception) {
        true
    }

    /**
     * The person used [control] on the place on top (`control_used`), when
     * it is a tracked one; its gate and getting-in surface come with it.
     * Back, close or a swipe down on a step or gate itself is also
     * `onboarding_left`; on a sheet over one, or on a setup step's card in
     * the signup chat ([step]), it isn't: the person is still there. Nor on
     * a page over it that no place names ([leaves] false).
     */
    fun control(control: Control, target: Place? = null, isOn: Boolean? = null, providerKind: ProviderKind? = null, step: ChatStep? = null, leaves: Boolean = true) {
        client?.control(control, target, isOn, providerKind, step, leaves)
    }

    /** [control] leading to [target]: [Control.Open] with its target. */
    fun open(target: Screen) = control(Control.Open, Place.of(target))

    /** The step or gate on top was left without going forward: signed out of, or another account opened. */
    fun left(how: LeftHow) {
        client?.left(how)
    }

    /**
     * A configuration change began on the place on top (`config_started`);
     * its [ConfigAttempt] says how it ended, once. [gate]: the setup step it
     * is for, where the place isn't that gate (the signup chat's cards).
     */
    fun config(action: ConfigAction, providerKind: ProviderKind? = null, gate: OnboardingGateId? = null): ConfigAttempt =
        client?.config(action, providerKind, gate) ?: ConfigAttempt.None

    /**
     * Analytics is off from this moment, before the setting that turned it
     * off is written down or read back: nothing under way records or sends,
     * and what it had is deleted. It stays off until that setting is read as
     * off, or [allow]. The device switch calls it itself; the app calls it as
     * an account's opt-out is turned on.
     */
    fun revoke() {
        client?.revoke()
    }

    /**
     * The person is turning analytics back on (an account's opt-out off):
     * a [revoke] no longer holds it off. False while the last install id
     * can't be deleted: then the setting must not be turned on, so a
     * restart can't bring that id back.
     */
    suspend fun allow(): Boolean = client?.allow() ?: true

    /**
     * For something that lasts, such as a call: its event goes only if
     * analytics was on as it began and stayed on until the event.
     */
    fun span(): AnalyticsSpan = client?.span() ?: AnalyticsSpan(null, null)

    /**
     * The generation analytics is on in now, or null while it is off (or
     * not yet settled): what the app keeps across events for analytics
     * alone is kept only under the generation it began in.
     */
    fun generation(): Long? = client?.live()

    /** [forget] is called each time analytics goes off, so what the app kept for it alone is dropped at once. */
    fun whenOff(forget: () -> Unit) {
        offs += forget
    }

    /** An error a person saw; at most once per (area, code) every ten minutes. */
    fun errorShown(area: ErrorArea, code: ErrorCode) {
        client?.errorShown(area, code)
    }

    /**
     * A failure that stays on screen, [key] (a send's failed row), seen by
     * the person: its `error_shown`, the first time only ([SeenErrors]).
     */
    fun errorSeen(key: String, area: ErrorArea, code: ErrorCode) {
        client?.errorSeen(key, area, code)
    }

    /** A failure card on screen in the conversation; counted once per message while fresh. */
    fun failureShown(messageId: String, createdAt: Long, event: AnalyticsEvent.ChatFailureShown) {
        client?.failureShown(messageId, createdAt, event)
    }
}

/** A sheet or dialog on screen ([Analytics.overlay]). */
open class Overlay internal constructor() {
    /** It closed: the place under it arrives again. */
    open fun closed() = Unit

    internal object None : Overlay()
}

/** One configuration change under way ([Analytics.config]): [ok], [failed] or [cancelled], the first said only. */
open class ConfigAttempt internal constructor() {
    open fun ended(result: AnalyticsEvent.ConfigEnded.Result, error: ConfigError? = null) = Unit

    fun ok() = ended(AnalyticsEvent.ConfigEnded.Result.Ok)
    fun failed(error: ConfigError) = ended(AnalyticsEvent.ConfigEnded.Result.Failed, error)
    fun cancelled() = ended(AnalyticsEvent.ConfigEnded.Result.Cancelled)

    /** [block]'s outcome: ok when it returns, failed with [error]'s reading of what it throws (rethrown); a cancellation is cancelled. */
    suspend fun <T> run(error: (Throwable) -> ConfigError, block: suspend () -> T): T = try {
        block().also { ok() }
    } catch (e: CancellationException) {
        cancelled()
        throw e
    } catch (e: Throwable) {
        failed(error(e))
        throw e
    }

    internal object None : ConfigAttempt()
}

/** The app's build, as analytics needs it: this module has no build config of its own. */
data class AnalyticsBuild(val debug: Boolean, val buildType: String, val postHogKey: String, val version: String)

/** Where and as what this build sends, or nothing. */
data class AnalyticsTarget(val host: String, val apiKey: String, val flavor: String, val appVersion: String) {
    /** Only a build sending to PostHog itself asks for flags; a debug capture never does. */
    val asksFlags: Boolean get() = host == PostHog.HOST

    companion object {
        /**
         * A release or preview build with a PostHog key, not under a test
         * harness, sends to PostHog. A debug build sends only when
         * `adb shell setprop debug.happy.analytics_host http://127.0.0.1:<port>`
         * names a local capture endpoint (`adb reverse` to a listener), never
         * to PostHog.
         */
        fun of(context: Context, build: AnalyticsBuild): AnalyticsTarget? {
            if (Build.FINGERPRINT == "robolectric" || instrumented()) return null
            if (build.debug) {
                val host = systemProperty("debug.happy.analytics_host")?.takeIf(::isLoopback) ?: return null
                return AnalyticsTarget(host, build.postHogKey.ifEmpty { "phc_debug_capture" }, "development", build.version)
            }
            if (build.postHogKey.isEmpty() || build.buildType == "bench") return null
            @Suppress("DEPRECATION")
            if (ActivityManager.isRunningInTestHarness() || ActivityManager.isUserAMonkey()) return null
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && ActivityManager.isRunningInUserTestHarness()) return null
            if (android.provider.Settings.System.getString(context.contentResolver, "firebase.test.lab") == "true") return null
            return AnalyticsTarget(PostHog.HOST, build.postHogKey, if (build.buildType == "preview") "preview" else "standard", build.version)
        }

        /** An instrumented process has the test APK's classes beside the app's; the app alone never ships them. */
        private fun instrumented(): Boolean = try {
            Class.forName("androidx.test.platform.app.InstrumentationRegistry")
            true
        } catch (_: ClassNotFoundException) {
            false
        }

        internal fun isLoopback(value: String): Boolean = Regex("^http://(127\\.0\\.0\\.1|localhost)(:[0-9]{1,5})?/?$").matches(value)

        private fun systemProperty(name: String): String? = try {
            Class.forName("android.os.SystemProperties").getMethod("get", String::class.java).invoke(null, name) as? String
        } catch (_: Exception) {
            null
        }?.takeIf { it.isNotBlank() }
    }
}

/** The common properties that come from this phone and build. */
internal data class AnalyticsDevice(val appVersion: String?, val flavor: String, val osVersion: String?, val tablet: Boolean) {
    companion object {
        fun of(context: Context, target: AnalyticsTarget) = AnalyticsDevice(
            appVersion = AnalyticsSchema.version(target.appVersion),
            flavor = target.flavor,
            osVersion = osVersion(Build.VERSION.RELEASE),
            tablet = context.resources.configuration.smallestScreenWidthDp >= 600,
        )

        /** `15`, `8.1.0` → `15`, `8.1`: major and minor only. */
        fun osVersion(release: String?): String? = release?.let { Regex("^[0-9]+(\\.[0-9]+)?").find(it)?.value }
    }
}

/**
 * The common properties that come from the open account: where its agent
 * is, which Happy Agent ([version] as the agent says it), and the account
 * itself, whose identity an event of no other account carries.
 */
data class AnalyticsAgent(
    val location: String? = null,
    val os: String? = null,
    val version: String? = null,
    val account: AnalyticsAccount = AnalyticsAccount.None,
)

/** Something that lasts ([Analytics.span]): [record] does nothing if analytics was off as it began, or went off since. */
class AnalyticsSpan internal constructor(private val client: AnalyticsClient?, private val generation: Long?) {
    /** Analytics was on as it began and is still on, in the same generation. */
    val live: Boolean get() = client != null && generation != null && client.isLive(generation)

    fun record(event: AnalyticsEvent, account: AnalyticsAccount? = null) {
        if (client != null && generation != null) client.record(event, generation, account)
    }
}

/**
 * The device's own Analytics switch, beside each Happy account's
 * `analyticsOptOut`: a phone with only agent connections has no account
 * setting to turn off. On for a new install; a stored value that can't be
 * read is off. Its prefs also hold the install id, the only other thing
 * analytics keeps.
 */
class AnalyticsSwitch(internal val prefs: SharedPreferences) {
    private val state = MutableStateFlow(read(prefs))
    val on: StateFlow<Boolean> = state.asStateFlow()

    /** Told the moment the switch goes off ([AnalyticsClient.revoke]), not once [on] is collected. */
    internal var onOff: () -> Unit = {}
    /** Asked before the switch goes on ([AnalyticsClient.allow]). */
    internal var onOn: suspend () -> Boolean = { true }

    /**
     * Off: analytics is off at once, then that is written down off the main
     * thread; false when the write failed (off until the app starts again).
     * On: only once allowed and written down; false, and still off, when the
     * last install id can't be deleted or the write failed. Either false is
     * for Settings to say so.
     */
    suspend fun set(on: Boolean): Boolean {
        if (on) {
            if (!onOn() || !write(true)) return false
            state.value = true
            return true
        }
        state.value = false
        onOff()
        return write(false)
    }

    private suspend fun write(on: Boolean): Boolean = withContext(Dispatchers.IO) {
        try {
            prefs.edit().putBoolean(KEY_ON, on).commit()
        } catch (e: Exception) {
            Log.w("Analytics", "Switch not written: ${e.javaClass.simpleName}")
            false
        }
    }

    companion object {
        const val PREFS_NAME = "analytics"
        private const val KEY_ON = "device_on"

        fun of(context: Context) = AnalyticsSwitch(context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE))

        private fun read(prefs: SharedPreferences): Boolean = try {
            prefs.getBoolean(KEY_ON, true)
        } catch (_: Exception) {
            false
        }
    }
}

/** What earlier builds kept on the phone and this one doesn't: deleted at each start, which finds it at most once. */
internal object Retired {
    private val keys = listOf("launch_count", "exits_checked_at", "running_version", "failures_seen", "daily", "daily_counts")

    fun delete(context: Context, prefs: SharedPreferences) {
        try {
            val dir = File(context.noBackupFilesDir, "analytics")
            if (dir.exists()) dir.deleteRecursively()
            if (keys.any(prefs::contains)) prefs.edit().apply { keys.forEach(::remove) }.commit()
        } catch (e: Exception) {
            Log.w("Analytics", "Retired state not deleted: ${e.javaClass.simpleName}")
        }
    }
}

/**
 * Records and sends this phone's events while [consent] is true: each
 * checked against [AnalyticsSchema] with the common properties and
 * PostHog's own fields added, kept in memory, and posted in one batch every
 * [flushMillis] while the app is in front and once as it goes behind.
 * Nothing is counted on the phone: each event goes as it happens.
 *
 * Analytics is on in one generation at a time. [revoke] ends it at once,
 * outside any flow: every record, error, exposure, incident, open, flag
 * answer and send made in it checks it is still the one on before it
 * keeps or sends anything, a request on its way is cancelled, and what it
 * had (the queue, the throttle, the cards seen, the crash mark and any
 * crash signature kept, the flags and the install id) is deleted without waiting for that request. If
 * [consent] is still or again true, a new generation starts with a new
 * install id, and none starts while the old id couldn't be deleted; nor
 * may analytics be turned back on then ([allow]). A [revoke] holds
 * analytics off until [consent] is read as false or [allow]: the setting
 * behind it may not have reached [consent] yet. Every check also reads
 * [consent] as it is, in case its collector hasn't run.
 * Nothing is recorded while [consent] is null (the accounts not read yet).
 * Its state changes on one [lane].
 */
internal class AnalyticsClient(
    private val scope: CoroutineScope,
    /** Holds the install id, and nothing else of this client's. */
    private val prefs: SharedPreferences,
    private val posthog: PostHog,
    private val consent: StateFlow<Boolean?>,
    private val foreground: StateFlow<Boolean>,
    private val device: AnalyticsDevice,
    private val agent: () -> AnalyticsAgent,
    /** The setup `app_opened` reports, read as it is sent. */
    private val configuration: () -> AnalyticsEvent.AppOpened.Configuration,
    private val links: Flow<ConnectionIncidents.Link?> = MutableStateFlow(null),
    private val network: Flow<Boolean> = MutableStateFlow(true),
    /** How the process before this one ended, when it crashed with analytics on ([AppExits]). */
    private val crash: () -> AnalyticsEvent.AppCrashed? = { null },
    /** Marks this process as having analytics on (its version), or not (null), for the next start's [crash]. */
    private val mark: (String?) -> Unit = {},
    /** Told what comes of asking for this install's flags; null where this build never asks. */
    private val flags: ((FlagsNews) -> Unit)? = null,
    /** What this start found before analytics began; told with [crash], in the first generation only. */
    private val launch: List<AnalyticsEvent> = emptyList(),
    /** Told each time analytics goes off, after the generation ended. */
    private val off: () -> Unit = {},
    private val clock: () -> Long = System::currentTimeMillis,
    private val lane: CoroutineContext = Dispatchers.IO.limitedParallelism(1),
    private val flushMillis: Long = 30_000,
) {
    private val queue = AnalyticsQueue(clock)
    private var throttle = ErrorThrottle()
    private var exposures = FailureExposures()
    private var seenErrors = SeenErrors()
    private var screens = ScreenRepeats()
    private val opens = AppOpens()
    /** The place on top as last told, while on: `previous_screen`, where a control is, onboarding_left's timer. Under [lock]. */
    private var arrived: Arrived? = null
    private val sending = Mutex()
    private var installId: String? = null

    private val lock = Any()
    private var generation = 0L
    private var on = false
    private var held = false
    /** Bumped by each [revoke] and [allow], so one that comes and goes before anything reads [consent] still starts over. */
    private val turns = MutableStateFlow(0L)
    /** The old install id is still on the phone: no generation starts until it is gone. Lane only. */
    private var idToDelete = false

    /** The generation analytics is on in, or null while it is off. */
    fun live(): Long? = synchronized(lock) { if (on && consent.value == true) generation else null }

    fun span() = AnalyticsSpan(this, live())

    internal fun isLive(generation: Long): Boolean = synchronized(lock) { on && this.generation == generation && consent.value == true }

    fun start() {
        scope.launch {
            // Apart from the generations below, so a request blocking one never holds up its end.
            consent.collect { if (it == false) end(hold = false) }
        }
        scope.launch {
            var first = true
            combine(consent, turns, ::Pair).collectLatest { (allowed, _) ->
                if (allowed == null) return@collectLatest
                if (!allowed) {
                    // A launch read as opted out has no launch of its own to tell later, nor a crash from before.
                    if (first) opens.skip()
                    first = false
                    return@collectLatest
                }
                val generation = withContext(lane) {
                    val generation = begin() ?: return@withContext null
                    if (first) (listOfNotNull(crash()) + launch).forEach { if (isLive(generation)) enqueue(it, clock(), generation) }
                    first = false
                    // On the lane, so a [forget] after always clears it.
                    if (isLive(generation)) mark(device.appVersion ?: "-")
                    generation
                } ?: return@collectLatest
                coroutineScope {
                    launch { followOpens(generation) }
                    launch { followFlushes(generation) }
                    launch { followIncidents(generation) }
                    flags?.let { tell -> launch { followFlags(generation, tell) } }
                }
            }
        }
    }

    /** Analytics is off from now: see the class. Safe from any thread, and again when already off. */
    fun revoke() = end(hold = true)

    /**
     * Lifts a [revoke]'s hold: analytics is on again if [consent] is. While
     * off, the last install id is deleted first (again, if that failed, or
     * one a process before left); false, and the hold kept, when it can't be.
     */
    suspend fun allow(): Boolean {
        val gone = withContext(lane) {
            if (live() == null && (idToDelete || prefs.contains(KEY_INSTALL_ID))) idToDelete = !deleteId()
            !idToDelete
        }
        if (!gone) {
            Log.w(TAG, "Analytics stays off: the last install id couldn't be deleted")
            return false
        }
        val lifted = synchronized(lock) { held.also { held = false } }
        if (lifted) turns.update { it + 1 }
        return true
    }

    private fun end(hold: Boolean) {
        synchronized(lock) {
            generation++
            on = false
            held = hold
        }
        posthog.cancelAll()
        off()
        // Started even if [scope] is going away, and not cancelled once started.
        scope.launch(lane, CoroutineStart.ATOMIC) { withContext(NonCancellable) { forget() } }
        turns.update { it + 1 }
    }

    /** A new generation, when [consent] is on and the last one's install id is gone; on the lane, after any [forget]. */
    private fun begin(): Long? {
        if (idToDelete) idToDelete = !deleteId()
        if (idToDelete) {
            Log.w(TAG, "Analytics stays off: the last install id couldn't be deleted")
            return null
        }
        return synchronized(lock) {
            if (held || consent.value != true) return null
            on = true
            generation
        }
    }

    /** Everything a generation had goes, the install id included. On the lane. */
    private fun forget() {
        queue.clear()
        throttle = ErrorThrottle()
        exposures = FailureExposures()
        seenErrors = SeenErrors()
        screens = ScreenRepeats()
        synchronized(lock) { arrived = null }
        opens.pause()
        installId = null
        idToDelete = !deleteId()
        try {
            mark(null)
        } catch (e: Exception) {
            Log.w(TAG, "Crash mark not cleared: ${e.javaClass.simpleName}")
        }
        flags?.invoke(FlagsNews.Off)
    }

    private fun deleteId(): Boolean = try {
        prefs.edit().remove(KEY_INSTALL_ID).commit()
    } catch (e: Exception) {
        Log.w(TAG, "Install id not deleted: ${e.javaClass.simpleName}")
        false
    }

    fun record(event: AnalyticsEvent, account: AnalyticsAccount? = null) {
        val generation = live() ?: return
        record(if (event is AnalyticsEvent.Arrival) arrive(event, clock(), account) else event, generation, account)
    }

    /**
     * An arrival as it goes: after the one before ([Place.None] first). A
     * sheet or dialog ([carry]) keeps the gate and getting-in surface of
     * the place it opened over, so its controls carry them.
     */
    private fun arrive(event: AnalyticsEvent.Arrival, at: Long, account: AnalyticsAccount?, carry: Boolean = false, gate: OnboardingGateId? = null): AnalyticsEvent.Arrival =
        synchronized(lock) {
            val before = arrived
            val sent = event.after(before?.place ?: Place.None)
            arrived = Arrived(
                place = event.place,
                event = sent,
                at = at,
                account = account,
                gate = event.place.gate ?: gate ?: before?.gate?.takeIf { carry },
                surface = (event as? AnalyticsEvent.OnboardingStepViewed)?.surface ?: before?.surface?.takeIf { carry },
                part = (event as? AnalyticsEvent.OnboardingGateViewed)?.part,
                under = before.takeIf { carry },
            )
            sent
        }

    fun elsewhere() {
        if (live() == null) return
        synchronized(lock) { arrived = Arrived(Place.Other, null, clock(), null) }
    }

    fun overlay(screen: Screen, account: AnalyticsAccount?, gate: OnboardingGateId? = null): Overlay {
        val generation = live() ?: return Overlay.None
        val under = synchronized(lock) { arrived }
        val at = clock()
        val event = arrive(AnalyticsEvent.ScreenViewed(screen), at, account, carry = true, gate = gate)
        val side = side(account)
        scope.launch(lane) { if (isLive(generation) && screens.arrive(screen, at)) enqueue(event, at, generation, side) }
        return object : Overlay() {
            private var done = false

            override fun closed() {
                if (done) return
                done = true
                if (!isLive(generation)) return
                val again = synchronized(lock) {
                    // Something came over it, or it was told closed already: nothing under it arrives.
                    if (arrived?.place != Place.of(screen)) return
                    if (under?.event == null) {
                        arrived = under?.copy(at = clock()) ?: Arrived(Place.None, null, clock(), null)
                        return
                    }
                    under
                }
                val back = again.event ?: return
                when (back) {
                    is AnalyticsEvent.ScreenViewed -> screenViewed(back.copy(previous = null), again.account, again.gate)
                    is AnalyticsEvent.OnboardingStepViewed -> record(back.copy(previous = null), again.account)
                    is AnalyticsEvent.OnboardingGateViewed -> record(back.copy(previous = null), again.account)
                }
            }
        }
    }

    fun control(control: Control, target: Place?, isOn: Boolean?, providerKind: ProviderKind?, step: ChatStep? = null, leaves: Boolean = true) {
        val generation = live() ?: return
        val here = synchronized(lock) { arrived } ?: return
        if (!here.place.tracked) return
        val event = AnalyticsEvent.ControlUsed(
            here.place, control, target, isOn, providerKind, here.gate,
            here.surface.takeIf { here.place.step != null }, step,
        )
        record(event, generation, here.account)
        // Closing a sheet over the step or gate, or a card's page in the chat, leaves the person on it.
        if (leaves && step == null && (here.place.step != null || here.place.gate != null)) LeftHow.of(control)?.let { left(it) }
    }

    fun left(how: LeftHow) {
        val generation = live() ?: return
        val now = clock()
        val here = synchronized(lock) {
            val top = arrived ?: return
            // A sheet or dialog over a step or gate (its sign-out confirm, say) leaves what it is over.
            val here = if (top.place.step != null || top.place.gate != null) top else top.under ?: return
            if (here.left || here.place.step == null && here.place.gate == null) return
            if (here === top) arrived = top.copy(left = true) else arrived = top.copy(under = here.copy(left = true))
            here
        }
        val gate = here.place.gate != null
        record(
            AnalyticsEvent.OnboardingLeft(
                here.place, how, DurationBucket.of(now - here.at),
                surface = here.surface.takeIf { !gate },
                part = here.part.takeIf { gate },
                // A phone's walk has no way back to an earlier gate: leaving a gate leaves the walk.
                walkEnded = true.takeIf { gate },
            ),
            generation, here.account,
        )
    }

    fun config(action: ConfigAction, providerKind: ProviderKind?, own: OnboardingGateId? = null): ConfigAttempt {
        val generation = live() ?: return ConfigAttempt.None
        val here = synchronized(lock) { arrived } ?: Arrived(Place.Other, null, clock(), null)
        val gate = own ?: here.gate
        val surface = when {
            here.place.step != null || gate != null -> ConfigSurface.Onboarding
            here.place.tracked -> ConfigSurface.Settings
            else -> ConfigSurface.Other
        }
        val began = clock()
        // The place it began on is a tracked one, or the change isn't one the catalog can place.
        if (!here.place.tracked) return ConfigAttempt.None
        record(AnalyticsEvent.ConfigStarted(action, surface, here.place, providerKind, gate), generation, here.account)
        return object : ConfigAttempt() {
            private var done = false

            override fun ended(result: AnalyticsEvent.ConfigEnded.Result, error: ConfigError?) {
                synchronized(this) { if (done) return else done = true }
                record(
                    AnalyticsEvent.ConfigEnded(action, surface, here.place, result, error, DurationBucket.of(clock() - began), providerKind, gate),
                    generation, here.account,
                )
            }
        }
    }

    /**
     * [event], made in [generation]: kept only if that is still the one on.
     * Its account is [account], else the one on screen as it is made.
     */
    fun record(event: AnalyticsEvent, generation: Long, account: AnalyticsAccount? = null) {
        val at = clock()
        if (!isLive(generation)) return
        val side = side(account)
        scope.launch(lane) { if (isLive(generation)) enqueue(event, at, generation, side) }
    }

    /** `screen_viewed`, unless the same screen went within [ScreenRepeats.WINDOW_MILLIS]. */
    fun screenViewed(event: AnalyticsEvent.ScreenViewed, account: AnalyticsAccount? = null, gate: OnboardingGateId? = null) {
        val at = clock()
        val generation = live() ?: return
        // The place on top whether or not it goes: a core screen again within the window is still where the person is.
        val sent = arrive(event, at, account, gate = gate) as AnalyticsEvent.ScreenViewed
        val side = side(account)
        scope.launch(lane) { if (isLive(generation) && screens.arrive(event.screen, at)) enqueue(sent, at, generation, side) }
    }

    /**
     * `error_shown`, at most once per area and code every ten minutes. One
     * failure reached by two paths at once (a conversation read as it opens
     * and again on the resync after) is one event: within
     * [ErrorThrottle.BURST_MILLIS] of one still waiting for the same area, a
     * specific code takes the place of `unknown` and anything else is dropped.
     */
    fun errorShown(area: ErrorArea, code: ErrorCode) {
        val at = clock()
        val generation = live() ?: return
        val side = side(null)
        scope.launch(lane) { if (isLive(generation)) shown(area, code, at, generation, side) }
    }

    /** [errorShown] for a failure that stays on screen, [key]: the first time it is seen in this generation. */
    fun errorSeen(key: String, area: ErrorArea, code: ErrorCode) {
        val at = clock()
        val generation = live() ?: return
        val side = side(null)
        scope.launch(lane) { if (isLive(generation) && seenErrors.first(key)) shown(area, code, at, generation, side) }
    }

    /** On the lane. */
    private fun shown(area: ErrorArea, code: ErrorCode, at: Long, generation: Long, side: AnalyticsAgent) {
        val same = queue.pending().lastOrNull {
            it.event == "error_shown" && it.properties["area"] == JsonPrimitive(area.wire) && at - it.at < ErrorThrottle.BURST_MILLIS
        }
        if (same == null) {
            if (throttle.occur(area, code, at)) enqueue(AnalyticsEvent.ErrorShown(area, code), at, generation, side)
            return
        }
        if (same.properties["code"] == JsonPrimitive(ErrorCode.Unknown.wire) && code != ErrorCode.Unknown && throttle.occur(area, code, at)) {
            queue.replace(same, same.copy(properties = JsonObject(same.properties + ("code" to JsonPrimitive(code.wire)))))
        }
    }

    fun failureShown(messageId: String, createdAt: Long, event: AnalyticsEvent.ChatFailureShown) {
        val at = clock()
        val generation = live() ?: return
        val side = side(null)
        scope.launch(lane) {
            if (isLive(generation) && exposures.shown(messageId, createdAt, at)) enqueue(event, at, generation, side)
        }
    }

    /** Sends what the generation on now kept, in one batch; what doesn't go stays for the next. */
    suspend fun flush() = sending.withLock {
        val generation = live() ?: return@withLock
        val batch = withContext(lane) { if (isLive(generation)) queue.pending().filter { it.generation == generation } else emptyList() }
        if (batch.isEmpty()) return@withLock
        when (posthog.send(batch) { isLive(generation) }) {
            PostHog.Outcome.Sent, PostHog.Outcome.Refused -> withContext(lane) { queue.remove(batch) }
            PostHog.Outcome.Failed -> Unit
        }
    }

    private suspend fun followOpens(generation: Long) {
        foreground.collect { front ->
            withContext(lane) {
                val now = clock()
                if (!front) return@withContext opens.background(now)
                val cold = opens.foreground(now) ?: return@withContext
                val setup = try {
                    configuration()
                } catch (e: Exception) {
                    Log.w(TAG, "Configuration unreadable: ${e.javaClass.simpleName}")
                    AnalyticsEvent.AppOpened.Configuration()
                }
                if (isLive(generation)) enqueue(AnalyticsEvent.AppOpened(cold, setup), now, generation)
            }
        }
    }

    private suspend fun followFlushes(generation: Long) {
        foreground.collectLatest { front ->
            // Coming back doesn't call off the send made as the app went behind.
            if (!front) {
                scope.launch { if (isLive(generation)) flush() }
                return@collectLatest
            }
            while (true) {
                delay(flushMillis)
                flush()
            }
        }
    }

    private suspend fun followIncidents(generation: Long) {
        val incidents = ConnectionIncidents { record(it, generation) }
        combine(links, foreground, network) { link, front, online -> Triple(link, front, online) }
            .collect { (link, front, online) -> incidents.update(link, front, online, clock()) }
    }

    /** The flags for this install, asked each time the app comes to the front; a failed ask keeps the last answer. */
    private suspend fun followFlags(generation: Long, tell: (FlagsNews) -> Unit) {
        foreground.collect { front ->
            if (!front) return@collect
            val id = withContext(lane) { if (isLive(generation)) id() else null } ?: return@collect
            try {
                val answer = posthog.flags(id) { isLive(generation) }
                // On the lane, where [forget] empties them: an answer never lands after.
                withContext(lane) { if (isLive(generation)) tell(answer) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                Log.w(TAG, "PostHog flags failed: ${e.javaClass.simpleName}")
                withContext(lane) { if (isLive(generation)) tell(FlagsNews.Failed) }
            }
        }
    }

    /** The open account's side as it is now, the event's own [account] in its place when it has one. */
    private fun side(account: AnalyticsAccount?): AnalyticsAgent {
        val open = try {
            agent()
        } catch (e: Exception) {
            Log.w(TAG, "Agent unreadable: ${e.javaClass.simpleName}")
            AnalyticsAgent()
        }
        return if (account == null) open else open.copy(account = account)
    }

    private fun enqueue(event: AnalyticsEvent, at: Long, generation: Long, side: AnalyticsAgent = side(null)) {
        val own = AnalyticsSchema.check(event.name, event.properties)
        val common = AnalyticsSchema.checkCommon(commonProperties(side))
        if (own == null || common == null) {
            Log.w(TAG, "Dropped ${event.name}: not in the catalog's terms")
            return
        }
        val properties = LinkedHashMap<String, JsonElement>()
        for ((key, value) in common + own) properties[key] = element(value)
        properties["distinct_id"] = JsonPrimitive(id())
        properties["\$insert_id"] = JsonPrimitive(UUID.randomUUID().toString())
        properties["\$lib"] = JsonPrimitive("happy-android")
        properties["\$process_person_profile"] = JsonPrimitive(false)
        properties["\$ip"] = JsonNull
        properties["\$geoip_disable"] = JsonPrimitive(true)
        queue.add(QueuedEvent(event.name, at, JsonObject(properties), generation))
    }

    private fun commonProperties(agent: AnalyticsAgent): Map<String, Any?> {
        return mapOf(
            "client" to "android",
            "app_version" to device.appVersion,
            "flavor" to device.flavor,
            "os" to "android",
            "os_version" to device.osVersion,
            "device_class" to if (device.tablet) "tablet" else "phone",
            "agent_location" to agent.location,
            "agent_os" to agent.os,
            "happy_agent_version" to AnalyticsSchema.version(agent.version),
        ) + AnalyticsIdentity.properties(agent.account, id())
    }

    /** A random id made for this install, and again after each opt-out; never derived from or joined to an account. */
    private fun id(): String = installId ?: (prefs.getString(KEY_INSTALL_ID, null) ?: UUID.randomUUID().toString().also {
        prefs.edit().putString(KEY_INSTALL_ID, it).apply()
    }).also { installId = it }

    private fun element(value: Any?): JsonElement = when (value) {
        null -> JsonNull
        is String -> JsonPrimitive(value)
        is Boolean -> JsonPrimitive(value)
        is Number -> JsonPrimitive(value)
        else -> error("not a catalog value")
    }

    companion object {
        private const val TAG = "Analytics"
        private const val KEY_INSTALL_ID = "install_id"
    }
}

/** The place on top as the client last heard it ([AnalyticsClient]); [event] null for [Place.Other] or [Place.None]. */
internal data class Arrived(
    val place: Place,
    val event: AnalyticsEvent.Arrival?,
    val at: Long,
    val account: AnalyticsAccount?,
    val gate: OnboardingGateId? = null,
    val surface: OnboardingSurface? = null,
    val part: OnboardingPart? = null,
    /** Its onboarding_left went. */
    val left: Boolean = false,
    /** For a sheet or dialog, the place it opened over. */
    val under: Arrived? = null,
)
