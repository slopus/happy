package com.slopus.happy.fixture

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.uiautomator.UiDevice
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.ui.connection.CloudCreateScreen
import com.slopus.happy.ui.connection.CloudJoin
import com.slopus.happy.ui.connection.CloudServersSpec
import com.slopus.happy.ui.connection.CloudScreen
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/**
 * Happy Cloud's Your servers, idle and with a row opening past its
 * spinner's delay (a chevron or a spinner at its end, never a Join), and
 * the first Create your server on a device, with no way to join with an
 * invite code: an invite is a link, accepted on the web. Captured to the
 * app's files under `device-evidence/cloud-servers/`.
 */
@RunWith(AndroidJUnit4::class)
class CloudServersDeviceShots {
    @get:Rule
    val rule = createAndroidComposeRule<ComponentActivity>()

    private val device = UiDevice.getInstance(InstrumentationRegistry.getInstrumentation())
    private val evidence = File(InstrumentationRegistry.getInstrumentation().targetContext.filesDir, "device-evidence/cloud-servers").apply { mkdirs() }

    private fun shot(name: String) {
        rule.waitForIdle()
        Thread.sleep(1500)
        device.takeScreenshot(File(evidence, "$name.png"))
    }

    private fun yourServers(
        joins: Map<String, CloudJoin>,
        servers: List<CloudServer> = listOf(
            CloudServer(id = "s1", name = "acme", url = "https://acme.happy-clusters.com", displayName = "Acme"),
            CloudServer(id = "s2", name = "beta", url = "https://beta.happy-clusters.com"),
        ),
    ) {
        rule.setContent {
            HappyTheme {
                CloudScreen(
                    state = CloudAccountState.SignedIn, servers = servers, failure = null, here = emptySet(), joins = joins, image = { null },
                    onOpenBrowser = {}, onSignInWithGoogle = {}, onEmail = {}, signInWithPassword = { _, _ -> error("unused") },
                    onReload = {}, onJoinServer = {}, onSignOut = {}, onCreate = {}, onBack = {},
                )
            }
        }
        rule.onNodeWithText("Open any server your account is on.").assertExists()
    }

    @Test
    fun yourServersIdle() {
        yourServers(emptyMap())
        shot("your-servers-idle")
    }

    /** Each kind of row, listed a team's first: one needing onboarding (Continue), then the private one, then the team's. */
    @Test
    fun yourServersKinds() {
        yourServers(
            emptyMap(),
            listOf(
                CloudServer(id = "s1", name = "acme", url = "https://acme.happy-clusters.com", displayName = "Acme"),
                CloudServer(id = "s2", name = "me-k3m7q2xz", url = "https://me-k3m7q2xz.happy-clusters.com", isPrivate = true),
                CloudServer(id = "s3", name = "new-k3m7q2xz4w5n6p8r", url = "https://new-k3m7q2xz4w5n6p8r.happy-clusters.com", onboardingChatOpen = true),
            ),
        )
        shot("your-servers-kinds")
    }

    /** Acme opening longer than the spinner's delay, on the test's clock. */
    @Test
    fun yourServersSlowOpen() {
        yourServers(mapOf("s1" to CloudJoin.Joining))
        rule.mainClock.advanceTimeBy(CloudServersSpec.SPINNER_DELAY + 100)
        shot("your-servers-slow-open")
    }

    @Test
    fun theFirstBootstrap() {
        rule.setContent {
            HappyTheme {
                CloudCreateScreen(name = "", availability = null, busy = false, failure = null, onName = {}, onCreate = {}, onBack = {}, first = true)
            }
        }
        rule.onNodeWithText("Have an invite? Join a server").assertDoesNotExist()
        shot("first-bootstrap")
    }
}
