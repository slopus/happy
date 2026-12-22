package com.slopus.happy.ui.connection

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.LaunchedEffect
import androidx.navigation.compose.rememberNavController
import com.slopus.happy.agent.AccountDevicesSource
import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.ui.backdrop
import com.slopus.happy.ui.page
import com.slopus.happy.ui.rememberNavMotion
import com.slopus.happy.ui.settings.AboutInfo
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.settings.SettingsProfile
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import kotlinx.coroutines.delay
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonObject
import java.time.Instant

/**
 * Debug builds only: a Happy Cloud server's Settings with its Devices row,
 * and Settings › Devices over a fixed `GET /v0/me/devices`. Start it with
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.connection.AccountDevicesFixturesActivity`;
 * `--es devices.open settings|devices` (devices by default),
 * `--es devices.scene list|empty|unavailable|unsupported|failed` and `--ez devices.dark true`.
 */
class AccountDevicesFixturesActivity : ComponentActivity() {
    @Serializable private data object FixtureSettingsRoute

    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        val scene = intent.getStringExtra("devices.scene") ?: "list"
        val open = intent.getStringExtra("devices.open") ?: "devices"
        val dark = intent.getBooleanExtra("devices.dark", false)
        val source = AccountDevicesSource(
            read = {
                delay(300)
                when (scene) {
                    "empty" -> JsonObject(mapOf("devices" to kotlinx.serialization.json.JsonArray(emptyList())))
                    "unavailable" -> throw AgentApiException(503, "unavailable", "unavailable")
                    "unsupported" -> throw AgentApiException(404, null, "Not found")
                    "failed" -> throw AgentApiException(500, null, "Internal error")
                    else -> answer(System.currentTimeMillis())
                }
            },
            health = { Json.parseToJsonElement("""{"capabilities":{"accountDevices":true}}""").jsonObject },
        )
        setContent {
            HappyTheme(if (dark) ThemePreference.Dark else ThemePreference.Light) {
                val nav = rememberNavController()
                RetainedNavHost(nav, FixtureSettingsRoute, rememberNavMotion(), modifier = androidx.compose.ui.Modifier.backdrop(nav)) {
                    page<FixtureSettingsRoute> {
                        AgentConnectionSettingsScreen(
                            SettingsProfile(FIXTURE, "acme", "Happy Cloud"),
                            AccountMenu(listOf(AccountMenuEntry(FIXTURE, "acme", agent = true, active = true))),
                            AgentSettingsActions(
                                onBack = ::finish,
                                onDevices = { nav.navigate(AccountDevicesRoute(FIXTURE)) },
                                onMembers = {},
                                onTeams = {},
                                onUsage = {},
                            ),
                            AboutInfo("fixture"),
                            person = AgentPerson("Steve Korshakov"),
                        )
                    }
                    page<AccountDevicesRoute> { AccountDevicesPolled(source, onBack = { nav.popBackStack() }) }
                }
                LaunchedEffect(Unit) {
                    if (savedInstanceState == null && open == "devices") nav.navigate(AccountDevicesRoute(FIXTURE))
                }
            }
        }
    }

    private companion object {
        const val FIXTURE = "fixture"

        /** This phone, a MacBook used minutes ago, an iPad an hour ago, the web yesterday, a Windows PC this week, an old Linux box. */
        fun answer(now: Long): JsonObject {
            fun at(minutesAgo: Long) = Instant.ofEpochMilli(now - minutesAgo * 60_000).toString()
            val text = """
            {"devices":[
             {"id":"i-pixel","current":true,"name":"Pixel 9 Pro","kind":"phone","platform":"android","model":"Pixel 9 Pro","osVersion":"16","appVersion":"1.9.0",
              "servers":[{"id":"s1","name":"acme"}],"account":true,"createdAt":"${at(60_000)}","lastUsedAt":"${at(0)}"},
             {"id":"i-mac","current":false,"name":"Steve's MacBook Pro","kind":"desktop","platform":"macos","model":"MacBook Pro","osVersion":"15.2","appVersion":"1.9.0",
              "servers":[{"id":"s1","name":"acme"},{"id":"s2","name":"research"}],"account":true,"createdAt":"${at(90_000)}","lastUsedAt":"${at(5)}"},
             {"id":"i-ipad","current":false,"name":null,"kind":"tablet","platform":"ios","model":"iPad Pro","osVersion":"26.1","appVersion":"1.8.4",
              "servers":[{"id":"s1","name":"acme"}],"account":false,"createdAt":"${at(30_000)}","lastUsedAt":"${at(42)}"},
             {"id":"f-web","current":false,"name":null,"kind":"web","platform":null,"model":null,"osVersion":null,"appVersion":null,
              "servers":[],"account":true,"createdAt":"${at(4_000)}","lastUsedAt":"${at(26 * 60)}"},
             {"id":"i-pc","current":false,"name":"Studio PC","kind":"desktop","platform":"windows","model":null,"osVersion":"11","appVersion":"1.7.2",
              "servers":[{"id":"s1","name":"acme"}],"account":false,"createdAt":"${at(80_000)}","lastUsedAt":"${at(4 * 24 * 60)}"},
             {"id":"f-old","current":false,"name":null,"kind":null,"platform":"linux","model":null,"osVersion":null,"appVersion":"1.2.0",
              "servers":[{"id":"s1","name":"acme"}],"account":false,"createdAt":"${at(200_000)}","lastUsedAt":"${at(40 * 24 * 60)}"}
            ]}
            """
            return Json.parseToJsonElement(text).jsonObject
        }
    }
}
