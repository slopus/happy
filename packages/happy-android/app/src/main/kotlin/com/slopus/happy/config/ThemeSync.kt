package com.slopus.happy.config

import com.slopus.happy.agent.AgentSession
import com.slopus.happy.ui.theme.ThemeChoice
import com.slopus.happy.ui.theme.ThemeLevel
import com.slopus.happy.ui.theme.ThemeResolution
import com.slopus.happy.ui.theme.ThemeSettings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.flatMapLatest
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch

/**
 * The app's theme (Happy Theme v1): on an agent connection whose server
 * keeps user settings, its `ui.theme`, `ui.theme.overrides` and `ui.themes`
 * decide, live; anywhere else, and before a connection's settings are
 * known, the phone's own [LocalSettings.themePreference]. That stays the
 * cache: every theme the server decides is kept there as its scheme
 * (a library theme as its base), so a cold start's splash, window and night
 * mode ([com.slopus.happy.ui.theme.AppNightMode]) are right before a
 * connection loads, and a Happy CLI account keeps the last one.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ThemeSync(
    private val local: LocalSettings,
    openConnection: Flow<String?>,
    private val session: (String) -> AgentSession?,
    installId: () -> String,
    private val scope: CoroutineScope,
) {
    /** This installation's key in `ui.theme.overrides.devices`; null until read. */
    private val deviceKey = MutableStateFlow<String?>(null)

    /** Whether this installation's key is known, so "Only on this device" can be offered. */
    val deviceKnown: StateFlow<Boolean> = deviceKey.map { it != null }.stateIn(scope, SharingStarted.Eagerly, false)

    private val open: StateFlow<AgentSession?> = openConnection.map { id -> id?.let(session) }
        .stateIn(scope, SharingStarted.Eagerly, null)

    /** The open connection's theme settings; null where it has none (no connection, or a server without user settings). */
    val settings: StateFlow<ThemeSettings?> = open.flatMapLatest { session ->
        session?.catalog?.map { if (it.userSettingsSupported) ThemeSettings.parse(it.settingValues) else null } ?: flowOf(null)
    }.distinctUntilChanged().stateIn(scope, SharingStarted.Eagerly, null)

    /** What this device shows now, and which level decided it. */
    val resolution: StateFlow<ThemeResolution> = combine(settings, deviceKey, local.themePreference) { settings, key, preference ->
        settings?.resolve(key) ?: ThemeResolution.local(preference)
    }.distinctUntilChanged().stateIn(scope, SharingStarted.Eagerly, ThemeResolution.local(local.themePreference.value))

    init {
        scope.launch(Dispatchers.IO) { deviceKey.value = runCatching { ThemeSettings.deviceKey(installId()) }.getOrNull() }
        scope.launch {
            settings.combine(resolution) { settings, resolution -> resolution.takeIf { settings != null } }.collect { decided ->
                if (decided != null && local.themePreference.value != decided.preference) local.setThemePreference(decided.preference)
            }
        }
    }

    /** Shows [choice] on this device: written where the server's resolution decides, or kept on the phone. */
    fun pick(choice: ThemeChoice) {
        val settings = settings.value
        when {
            settings != null -> write(settings.pick(choice, deviceKey.value))
            choice !is ThemeChoice.Custom -> local.setThemePreference(ThemeResolution(choice, ThemeLevel.Default).preference)
        }
    }

    /** Whether this device's choice is its own ("Only on this device"). */
    fun setOnlyThisDevice(on: Boolean) {
        val settings = settings.value ?: return
        val key = deviceKey.value ?: return
        write(settings.onlyThisDevice(on, key))
    }

    private fun write(changes: Map<String, kotlinx.serialization.json.JsonElement>) {
        val target = open.value ?: return
        scope.launch { for ((key, value) in changes) target.setSetting(key, value) }
    }
}
