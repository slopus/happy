package com.slopus.happy.ui.connection

import android.app.Application
import android.content.Context
import android.location.Location
import android.location.LocationManager
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.navigation.NavHostController
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.jwt
import com.slopus.happy.location.AndroidDeviceLocation
import com.slopus.happy.share.ShareTeam
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.clienttools.ClientToolsAppServer
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.util.concurrent.CopyOnWriteArrayList

/** Sharing the phone's location in the whole app, over an in-memory server that keeps it, and one that is older. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LocationFlowTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val manager = context.getSystemService(LocationManager::class.java)

    private class Server(private val served: Boolean, private val server: Transport) : Transport by server {
        val asked = CopyOnWriteArrayList<Pair<String, JsonObject?>>()

        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            val route = path.substringBefore('?')
            fun answer(text: String) = TransportResponse(200, mapOf("content-type" to "application/json"), text.toByteArray())
            if (route.startsWith("/v0/environment") || route.startsWith("/v0/viewers/streams/")) {
                asked += "$method $path" to body?.let { Json.parseToJsonElement(it.decodeToString()) as JsonObject }
                return answer(if (route.startsWith("/v0/viewers")) """{"targets":[]}""" else """{"environment":null,"devices":[],"profileLocation":false}""")
            }
            val response = server.request(method, path, credential, body, headers, category)
            if (route != "/v0/health" && route != "/v0/bootstrap/desktop" || response.status != 200) return response
            val whole = Json.parseToJsonElement(response.body.decodeToString()) as JsonObject
            return answer((if (route == "/v0/health") serving(whole) else JsonObject(whole + ("health" to serving(whole["health"] as JsonObject)))).toString())
        }

        private fun serving(health: JsonObject): JsonObject {
            val more = listOf("userEnvironment", "viewersPresence") + listOfNotNull("userLocation".takeIf { served })
            return JsonObject(health + ("capabilities" to JsonObject((health["capabilities"] as? JsonObject).orEmpty() + more.associateWith { JsonPrimitive(true) })))
        }

        fun to(route: String) = asked.filter { it.first.startsWith(route) }
    }

    private lateinit var server: Server
    private lateinit var graph: AppGraph
    private lateinit var connection: String
    private var nav: NavHostController? = null

    private fun launch(served: Boolean) {
        server = Server(served, ClientToolsAppServer(ShareTeam()))
        graph = AppGraph(
            context, "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
            cloudHttp = phoneCloud(CopyOnWriteArrayList()), agentTransport = { if (it.oauth == null) offlineTransport else server },
        )
        runBlocking {
            connection = graph.agentConnections.addServer(
                tenantOrigin, OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
                AccessToken(jwt(tenantOrigin.value, tag = "sam"), System.currentTimeMillis() + 3_600_000), "Acme",
            ).id
            assertTrue(graph.openSignedIn(connection).await())
        }
        graph.setForeground(true)
        rule.setContent { HappyApp(graph, onNavigationReady = { nav = it }) }
        waitFor("a heartbeat") { server.to("PUT /v0/viewers/streams/").isNotEmpty() }
    }

    private fun waitFor(what: String, check: () -> Boolean) = try {
        rule.waitUntil(20_000) { rule.waitForIdle(); check() }
    } catch (e: Throwable) {
        throw AssertionError("$what; asked ${server.asked}", e)
    }

    private fun exists(tag: String) = rule.onAllNodes(hasTestTag(tag), useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()
    private val switch get() = rule.onNode(hasTestTag(LocationSettingsTags.SHARE_SWITCH), useUnmergedTree = true)

    @Test
    fun turnedOnItAsksReadsOnceAndLosingThePermissionForgetsIt() {
        launch(served = true)
        waitFor("a report") { server.to("PUT /v0/environment").isNotEmpty() }
        val device = server.to("PUT /v0/environment").first().second!!["deviceId"]
        assertEquals("the heartbeat names the device its environment is reported as", device, server.to("PUT /v0/viewers/").first().second!!["deviceId"])

        rule.runOnUiThread { nav!!.navigate(LocationSettingsRoute(connection)) }
        waitFor("the page") { exists(LocationSettingsTags.PROFILE_SWITCH) }
        assertEquals("nothing is asked before", null, shadowOf(rule.activity).lastRequestedPermission)
        switch.assertIsOff().performClick()
        rule.waitForIdle()
        assertEquals(listOf(AndroidDeviceLocation.PERMISSION), shadowOf(rule.activity).lastRequestedPermission.requestedPermissions.toList())
        switch.assertIsOff()

        shadowOf(context as Application).grantPermissions(AndroidDeviceLocation.PERMISSION)
        shadowOf(manager).setProviderEnabled(LocationManager.NETWORK_PROVIDER, true)
        assertTrue(graph.locationSharing.turnOn(connection))
        waitFor("one reading is asked for") { shadowOf(manager).getLocationRequests(LocationManager.NETWORK_PROVIDER).isNotEmpty() }
        shadowOf(manager).simulateLocation(Location(LocationManager.NETWORK_PROVIDER).apply {
            latitude = 52.52; longitude = 13.4; accuracy = 2_000f; time = System.currentTimeMillis(); elapsedRealtimeNanos = android.os.SystemClock.elapsedRealtimeNanos()
        })
        waitFor("it is sent") { server.to("PUT /v0/environment/location").size == 1 }
        assertEquals(device, server.to("PUT /v0/environment/location").single().second!!["deviceId"])

        shadowOf(context as Application).denyPermissions(AndroidDeviceLocation.PERMISSION)
        rule.runOnUiThread { graph.setForeground(false); graph.setForeground(true) }
        waitFor("it is forgotten") { server.to("DELETE /v0/environment/location").isNotEmpty() }
        switch.assertIsOff()
    }

    @Test
    fun anOlderServerIsSentAndShownNothingNew() {
        launch(served = false)
        assertTrue(server.to("PUT /v0/viewers/").none { "deviceId" in it.second!! })
        rule.runOnUiThread { nav!!.navigate(LocationSettingsRoute(connection)) }
        rule.waitForIdle()
        assertTrue(!exists(LocationSettingsTags.SHARE))
        assertTrue(server.asked.none { it.first.startsWith("GET /v0/environment") || "location" in it.first })
    }
}
