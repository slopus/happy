package com.slopus.happy.ui.start

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.inspector.WindowInspector
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.Density
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudMe
import com.slopus.happy.connection.CloudProfile
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.ui.components.StateCompositions
import com.slopus.happy.ui.connection.CloudAccessScreen
import com.slopus.happy.ui.connection.CloudCreateScreen
import com.slopus.happy.ui.connection.CloudHome
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.connection.CloudWelcome
import com.slopus.happy.ui.connection.LoginScreen
import com.slopus.happy.ui.connection.ServersScreen
import com.slopus.happy.ui.connection.accountLabel
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private const val PHONE = "w411dp-h891dp-xxhdpi"
private const val SMALL = "w360dp-h640dp-xhdpi"

/** Every screen before a server opens, for review: written only when HAPPY_SHOTS_DIR is set. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StartShots {
    @get:Rule val rule = createComposeRule()

    @Test @Config(qualifiers = PHONE) fun light() = shots("light")
    @Test @Config(qualifiers = PHONE) fun dark() = shots("dark", dark = true)
    @Test @Config(qualifiers = PHONE) fun largeText() = shots("large-text", scale = 1.6f)
    @Test @Config(qualifiers = SMALL) fun small() = shots("small")
    @Test @Config(qualifiers = SMALL) fun smallLargeText() = shots("small-large-text", scale = 1.6f)
    @Test @Config(qualifiers = "ru-w360dp-h800dp-xhdpi") fun russian() = shots("ru")
    @Test @Config(qualifiers = "w800dp-h1280dp-mdpi") fun tablet() = shots("tablet")
    @Test @Config(qualifiers = "w1280dp-h800dp-mdpi") fun tabletOnItsSide() = shots("tablet-land")

    private val ada = CloudProfile(CloudMe("ada", "Ada", "ada@example.org", "ada"), "cloud", 1L)
    private val sam = CloudProfile(CloudMe("sam", "Sam", "sam@example.org", "sam"), "cloud", 2L)
    private val some = listOf(
        CloudServer("shared", "studio", "https://studio.example.org", displayName = "Studio"),
        CloudServer("chat", "tmp-1", "https://tmp-1.example.org", onboardingChatOpen = true),
        CloudServer("home", "home-ada", "https://home-ada.example.org", isPrivate = true),
    )
    private val ways = StartMenuItems(onEnterLink = {}, onRestore = {})
    private val first = StartMenuItems(onScan = {}, onEnterLink = {}, onRestore = {})

    @Composable private fun servers(vararg accounts: Pair<CloudProfile, Any?>) {
        val profiles = accounts.map { it.first }
        val by = accounts.associate { it.first.me.id to it.second }
        ServersScreen(
            profiles,
            home = { profile -> (by[profile.me.id] as? List<*>)?.let { CloudHome(waitlist = false, servers = it.filterIsInstance<CloudServer>(), account = Unit) } },
            failed = { (by[it.me.id] as? CloudException)?.reason }, here = emptySet(), image = { _, _ -> null }, busy = false, onDesktop = {},
            createHere = StartWay(stringResource(createFromHere(LocalConfiguration.current)), {}, accounts = if (profiles.size < 2) emptyList() else profiles.map { accountLabel(it, profiles) to {} }),
            onOpen = { _, _, _ -> }, onRetry = {}, onSignIn = {}, onSignOut = {}, menu = StartMenuItems(onEnterLink = {}, onAddAccount = {}),
        )
    }

    private fun shots(name: String, dark: Boolean = false, scale: Float = 1f) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val context = ApplicationProvider.getApplicationContext<Context>()
        // The scenes read ahead, as app start does.
        for (raw in StartSlides.mapNotNull { (it.art as? StartSlide.Art.Scene)?.raw } + listOf(R.raw.state_tv, R.raw.state_robot, R.raw.state_sparkles)) StateCompositions.get(context, raw)
        var page by mutableStateOf("a-first")
        rule.setHappyContent(dark) {
            CompositionLocalProvider(LocalDensity provides Density(LocalDensity.current.density, scale)) {
                Box(Modifier.fillMaxSize().testTag("root")) {
                    key(page) {
                        when (page) {
                            "a-first" -> IntroScreen(false, {}, first)
                            "b-first" -> LoginScreen(CloudAccountState.SignedOut(), false, {}, {}, {}, { _, _ -> error("unused") }, first)
                            "sign-in" -> CloudWelcome(CloudAccountState.SignedOut(), {}, {}, {}, { _, _ -> error("unused") }, onBack = {})
                            "computer-signed-out" -> InstallDesktopScreen(false, {}, {}, StartWay(context.getString(R.string.cloud_sign_in), {}), ways, onBack = {})
                            "computer-signed-in" -> InstallDesktopScreen(false, {}, {}, StartWay(context.getString(R.string.cloud_continue_on_mobile), {}), StartMenuItems(onEnterLink = {}, onRestore = {}, accounts = listOf("@ada" to {})))
                            "servers" -> servers(ada to some)
                            "servers-empty" -> servers(ada to emptyList<CloudServer>())
                            "servers-two" -> servers(ada to some, sam to CloudException(CloudException.Reason.Unreachable))
                            "create" -> CloudCreateScreen(name = "", availability = null, busy = false, failure = null, onName = {}, onCreate = {}, onBack = {}, first = true)
                            "waitlisted" -> CloudAccessScreen(ServerAccess.Waitlisted, onCheck = {}, onBack = {})
                            else -> CloudAccessScreen(ServerAccess.Banned, onCheck = {}, onBack = {})
                        }
                    }
                }
            }
        }
        fun save(shot: String, menu: Boolean = false) {
            rule.mainClock.advanceTimeBy(1_000)
            // The placeholders are drawn off the main thread.
            repeat(4) { rule.waitForIdle(); Thread.sleep(50) }
            rule.waitForIdle()
            val image = rule.node("root").captureToImage().asAndroidBitmap().copy(Bitmap.Config.ARGB_8888, true)
            // Material's popup lives in its own Android window, outside the activity capture.
            if (menu) rule.runOnIdle {
                val popup = WindowInspector.getGlobalWindowViews().last()
                val point = IntArray(2)
                popup.getLocationOnScreen(point)
                val canvas = Canvas(image)
                canvas.translate(point[0].toFloat(), point[1].toFloat())
                popup.draw(canvas)
            }
            File(dir, "$name-$shot.png").outputStream().use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
        for (next in listOf("a-first", "b-first", "sign-in", "computer-signed-out", "computer-signed-in", "servers", "servers-empty", "servers-two", "create", "waitlisted", "banned")) {
            page = next
            save(next)
        }
        for ((next, tag) in listOf("a-first" to StartTags.MORE, "b-first" to StartTags.MORE, "computer-signed-out" to InstallDesktopTags.MORE, "computer-signed-in" to InstallDesktopTags.MORE, "servers" to CloudTags.MENU)) {
            page = next
            rule.waitForIdle()
            rule.node(tag).performClick()
            save("$next-menu", menu = true)
        }
        page = "servers-two"
        rule.waitForIdle()
        rule.node(CloudTags.SECONDARY).performClick()
        save("servers-two-which", menu = true)
    }
}
