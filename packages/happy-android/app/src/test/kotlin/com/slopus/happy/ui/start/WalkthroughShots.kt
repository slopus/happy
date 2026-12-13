package com.slopus.happy.ui.start

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.view.View
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.CloudWire
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.Wire
import com.slopus.happy.connection.EmailSignIn
import com.slopus.happy.connection.LinkState
import com.slopus.happy.connection.PairingState
import com.slopus.happy.connection.desktopLink
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.connect.CameraAccess
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connect.LocalQrScanner
import com.slopus.happy.ui.connect.QrScanner
import com.slopus.happy.ui.connect.QrScannerScreen
import com.slopus.happy.ui.connect.ScanResult
import com.slopus.happy.ui.connect.ScannerWay
import com.slopus.happy.ui.connection.AgentSetupWaitHome
import com.slopus.happy.ui.connection.DesktopSignInSpec
import com.slopus.happy.ui.connection.PairingScreen
import com.slopus.happy.ui.connection.desktopCloud
import com.slopus.happy.ui.gates.CloudOnboardingTags
import com.slopus.happy.ui.home.AccountMenu
import com.slopus.happy.ui.home.AccountMenuEntry
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.serialization.json.JsonObject
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The first-run walkthrough from the first screen, both ways, as pictures
 * for review: a 448 × 998 phone with a gesture bar, light, the first screen
 * dark too, written to `HAPPY_SHOTS_DIR` in order; skipped without it.
 * The whole app over in-memory services where it can be driven
 * ([HappyApp] with Happy Cloud's accounts service and the server `acme`
 * faked, as [com.slopus.happy.ui.connection.DesktopFlowTest]); the camera's
 * scanner (its own activity), the emoji check and the computer's setup wait
 * as their screens with made-up state. No real code is read or shown.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w448dp-h998dp-mdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class WalkthroughShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private lateinit var view: View

    private val asked = CopyOnWriteArrayList<String>()
    private val tenant = FakeAgent((AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP.replace("\"${Wire.USER}\"", "\"sam\"")) as JsonObject), name = "Acme")
    private val graph by lazy {
        AppGraph(
            ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
            cloudHttp = desktopCloud(asked), agentTransport = { tenant },
        )
    }

    /** The screen as it is, its bars given again: a screen composed anew asks for the window's insets. */
    private fun save(name: String) {
        repeat(3) {
            rule.mainClock.advanceTimeBy(700)
            rule.runOnUiThread {
                ViewCompat.dispatchApplyWindowInsets(
                    view,
                    WindowInsetsCompat.Builder()
                        .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 24, 0, 0))
                        .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, 24))
                        .build(),
                )
            }
        }
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "android-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun await(text: String) = rule.waitUntilAtLeastOneExists(hasText(text, substring = true), 15_000)

    /** The camera's stand-in behind the scanner's scrim: a dim desk, no code in it. */
    @Composable private fun Camera() = Box(Modifier.fillMaxSize().background(Brush.verticalGradient(listOf(Color(0xFF3A3F47), Color(0xFF1E2126)))))

    @After fun clear() { DeepLinks.pending.value?.let(DeepLinks::consume) }

    @Test
    fun local() {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        // Screens that aren't the app's to drive here (see the class's note), shown over it: the app stays composed, and so do the window's insets.
        var page by mutableStateOf("app")
        var dark by mutableStateOf(false)
        rule.setContent {
            view = LocalView.current
            CompositionLocalProvider(LocalQrScanner provides QrScanner { ScanResult.Cancelled }) { HappyApp(graph) }
            when (page) {
                "start" -> HappyTheme(if (dark) ThemePreference.Dark else ThemePreference.Light) { StartScreen(false, {}, {}) }
                "scanner" -> HappyTheme(ThemePreference.Light) {
                    QrScannerScreen(
                        CameraAccess.Granted, torchOn = false, onTorch = {}, onBack = {}, onOpenSettings = {},
                        ways = listOf(ScannerWay.EnterLink, ScannerWay.Restore, ScannerWay.Server, ScannerWay.Help),
                        explanation = stringResource(R.string.scan_explanation),
                    ) { Camera() }
                }
                "compare" -> HappyTheme(ThemePreference.Light) {
                    PairingScreen(PairingState.Compare("Lab Mac", listOf("🦊", "🌵", "🚲", "🍋")), onConfirm = {}, onReject = {}, onBack = {}, onDone = {})
                }
                "wait" -> HappyTheme(ThemePreference.Light) {
                    AgentSetupWaitHome(
                        name = "Lab Mac", link = LinkState.Online, waiting = true,
                        accounts = AccountMenu(listOf(AccountMenuEntry("agent-connection-1", "Lab Mac", agent = true, active = true))),
                        onSwitchAccount = {}, onAdd = {}, onCheck = {}, onOpen = {},
                    )
                }
            }
        }
        rule.onNodeWithTag(StartTags.TOGGLE).assertExists()
        save("00-start-local")
        page = "start"
        dark = true
        save("00-start-local-dark")
        page = "app"
        rule.onNodeWithTag(StartTags.CONNECT).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(InstallDesktopTags.SCAN), 5_000)
        save("01-local-desktop-setup")
        rule.onNodeWithContentDescription("More").performClick()
        save("03-local-more")
        rule.onNodeWithText("Enter link manually").performClick()
        save("04-local-enter-link")
        rule.onNodeWithText("Cancel").performClick()
        // Scan QR code's camera, shown in its own activity: here after the app's own steps, which a new page would start over.
        page = "scanner"
        save("02-local-scanner")
        page = "compare"
        save("05-local-emoji-confirm")
        page = "wait"
        save("06-local-continue-setup-on-computer")
    }

    @Test
    fun cloud() {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        tenant.resources["/v0/onboarding"] = AgentClient.json.parseToJsonElement(
            """{"finished":false,"gates":[{"id":"profile","scope":"member","requirement":"optional","status":"open","blocking":false,"canComplete":true,"data":{}}]}""",
        ) as JsonObject
        graph.setForeground(true)
        tenant.frames.trySend(Wire.hello("c0"))
        var start by mutableStateOf(false)
        rule.setContent {
            view = LocalView.current
            HappyApp(graph)
            if (start) HappyTheme(ThemePreference.Dark) { StartScreen(false, {}, {}, initialWay = StartWay.Cloud) }
        }
        rule.onNodeWithTag(StartTags.TOGGLE_CLOUD).performClick()
        save("10-start-cloud")
        start = true
        save("10-start-cloud-dark")
        start = false
        rule.waitForIdle()
        rule.onNodeWithTag(StartTags.CONNECT).performClick()
        await("Continue with email")
        save("11-cloud-sign-in")
        // Signed in by email, then Happy on the computer's code read: which server to sign it in to, then what it asks.
        runBlocking { check(graph.cloudAccount!!.verifyEmail("sam@example.test", "123456") == EmailSignIn.SignedIn) }
        check(DeepLinks.offer(Intent(Intent.ACTION_VIEW, Uri.parse(desktopLink))))
        await("@acme")
        save("12-cloud-desktop-choose-server")
        rule.onNodeWithText("@acme", substring = true).performClick()
        await("Lab Mac")
        rule.mainClock.advanceTimeBy(DesktopSignInSpec.ARM_MILLIS)
        save("13-cloud-desktop-approve")
        rule.onNodeWithText("Approve").performClick()
        await("Continue setup on your computer")
        save("14-cloud-continue-setup-on-computer")
        rule.onNodeWithText("Continue on this phone").performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(CloudOnboardingTags.screen("profile")), 15_000)
        save("15-cloud-phone-onboarding-first-step")
    }
}
