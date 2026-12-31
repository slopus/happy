package com.slopus.happy.ui.connection

import com.slopus.happy.BuildConfig
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.connection.HappyCloud
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Where each settings page goes: the app's own page, a Happy Cloud server's web settings, or nowhere (iOS's mapping). */
class SettingsLinksTest {
    private val cloud = "https://acme.${BuildConfig.HAPPY_CLOUD_BASE}"
    private val desktop = "https://studio.example"

    @Test
    fun pagesTheAppHasOpenInTheApp() {
        for (server in listOf(cloud, desktop)) {
            val isCloud = server == cloud
            assertEquals(SettingsPlace.General, SettingsLinks.place("general", server, isCloud))
            assertEquals(SettingsPlace.Profile, SettingsLinks.place("account", server, isCloud))
            assertEquals(SettingsPlace.Sharing, SettingsLinks.place("sharing", server, isCloud))
            assertEquals(SettingsPlace.Voice, SettingsLinks.place("voice", server, isCloud))
        }
        assertEquals(SettingsPlace.Servers, SettingsLinks.place("servers", cloud, cloud = true))
        assertEquals(SettingsPlace.General, SettingsLinks.place("servers", desktop, cloud = false))
        assertEquals(SettingsPlace.Members, SettingsLinks.place("members", cloud, cloud = true))
        assertEquals(SettingsPlace.Compute, SettingsLinks.place("computes", cloud, cloud = true))
        assertNull(SettingsLinks.place("computes", desktop, cloud = false))
        assertEquals(SettingsPlace.Secrets, SettingsLinks.place("secrets", cloud, cloud = true))
        assertEquals(SettingsPlace.Policies, SettingsLinks.place("policy", cloud, cloud = true))
        for (page in listOf("permissions", "secrets", "policy")) assertNull(SettingsLinks.place(page, desktop, cloud = false))
    }

    /** The desktop's IDs whose pages the app has. */
    private val NAMED = setOf("teams", "roles", "policies", "compute", "devices", "usage", "notifications", "plugins", "mcp", "system-monitor", "administration", "payments")

    @Test
    fun theDesktopsPagesOpenByItsIds() {
        val onCloud = mapOf(
            "teams" to SettingsPlace.Teams, "roles" to SettingsPlace.Teams, "policies" to SettingsPlace.Policies,
            "compute" to SettingsPlace.Compute, "devices" to SettingsPlace.Devices,
        )
        for ((page, place) in onCloud) {
            assertEquals(place, SettingsLinks.place(page, cloud, cloud = true))
            assertNull(page, SettingsLinks.place(page, desktop, cloud = false))
        }
        // Pages any server may have: opening one asks this one.
        val anywhere = mapOf(
            "notifications" to SettingsPlace.Notifications, "usage" to SettingsPlace.Usage, "plugins" to SettingsPlace.Plugins, "mcp" to SettingsPlace.Plugins,
            "system-monitor" to SettingsPlace.SystemMonitor,
            "administration" to SettingsPlace.Administration, "payments" to SettingsPlace.Billing,
        )
        for ((page, place) in anywhere) {
            assertEquals(place, SettingsLinks.place(page, cloud, cloud = true))
            assertEquals(place, SettingsLinks.place(page, desktop, cloud = false))
        }
        for (page in listOf("browser", "tunnels", "repositories", "skills", "danger")) {
            assertEquals(
                SettingsPlace.Web("https://acme.${BuildConfig.HAPPY_CLOUD_WEB}/settings/$page?setting=a-setting"),
                SettingsLinks.place(page, cloud, cloud = true, setting = "a-setting"),
            )
            assertNull(page, SettingsLinks.place(page, desktop, cloud = false))
        }
    }

    @Test
    fun theRestAreTheServersWebSettingsOnHappyCloudAndNothingElsewhere() {
        val web = HappyUrls.SETTINGS_PAGES - setOf("general", "account", "sharing", "voice", "servers", "members", "instructions", "mobile-access", "computes", "secrets", "policy") - NAMED - PROVIDERS
        for (page in web) {
            assertEquals(page, SettingsPlace.Web(HappyCloud.webSettings(cloud, page)!!), SettingsLinks.place(page, cloud, cloud = true))
            assertEquals("https://acme.${BuildConfig.HAPPY_CLOUD_WEB}/settings/$page", HappyCloud.webSettings(cloud, page))
            assertNull(page, SettingsLinks.place(page, desktop, cloud = false))
        }
        assertNull(SettingsLinks.place("members", desktop, cloud = false))
    }

    @Test
    fun cloudInstructionsOpenDocumentsAndRemovedPagesNeverOpenTheWeb() {
        assertEquals(SettingsPlace.Instructions, SettingsLinks.place("instructions", cloud, cloud = true))
        assertNull(SettingsLinks.place("instructions", desktop, cloud = false))
        for (page in listOf("mobile-access")) {
            assertNull(page, SettingsLinks.place(page, cloud, cloud = true))
            assertNull(page, SettingsLinks.place(page, desktop, cloud = false))
        }
    }

    private val PROVIDERS = setOf("providers", "providers/import", "providers/add", "providers/add/openai", "providers/add/anthropic", "providers/add/api-key")

    @Test
    fun providerLinksOpenTheNativeScreensOnHappyCloud() {
        assertEquals(SettingsPlace.Providers(), SettingsLinks.place("providers", cloud, cloud = true))
        assertEquals(SettingsPlace.Providers(CloudProviderFlow.Choose), SettingsLinks.place("providers/add", cloud, cloud = true))
        // Import is the desktop's: here, the chooser.
        assertEquals(SettingsPlace.Providers(CloudProviderFlow.Choose), SettingsLinks.place("providers/import", cloud, cloud = true))
        assertEquals(SettingsPlace.Providers(CloudProviderFlow.ChatGpt), SettingsLinks.place("providers/add/openai", cloud, cloud = true))
        assertEquals(
            SettingsPlace.Providers(CloudProviderFlow.Choose, com.slopus.happy.agent.CloudDestination.Team),
            SettingsLinks.place("providers/add", cloud, cloud = true, mapOf("to" to "team")),
        )
        assertEquals(
            SettingsPlace.Providers(CloudProviderFlow.Claude, com.slopus.happy.agent.CloudDestination.Team),
            SettingsLinks.place("providers/add/anthropic", cloud, cloud = true, mapOf("to" to "team")),
        )
        assertEquals(
            SettingsPlace.Providers(CloudProviderFlow.ApiKey("anthropic"), com.slopus.happy.agent.CloudDestination.Private),
            SettingsLinks.place("providers/add/api-key", cloud, cloud = true, mapOf("vendor" to "anthropic", "to" to "private")),
        )
        for (page in PROVIDERS) assertNull(page, SettingsLinks.place(page, desktop, cloud = false))
    }
}
