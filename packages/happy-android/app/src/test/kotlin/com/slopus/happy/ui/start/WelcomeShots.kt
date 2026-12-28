package com.slopus.happy.ui.start

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.inspector.WindowInspector
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.compose.ui.test.junit4.v2.createComposeRule
import com.slopus.happy.R
import com.slopus.happy.ui.components.StateCompositions
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.ui.connection.CloudSlides
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.connection.CloudWelcome
import com.slopus.happy.ui.connection.LoginScreen
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private const val SMALL = "w360dp-h640dp-xhdpi"
/** [SMALL] less its status and navigation bars. */
private const val BARS = "w360dp-h568dp-xhdpi"
private const val LARGE = "w448dp-h998dp-xhdpi"

private fun ComposeContentTestRule.saveWelcome(tag: String, file: File, menu: Boolean = false) {
    waitForIdle()
    val image = node(tag).captureToImage().asAndroidBitmap().copy(Bitmap.Config.ARGB_8888, true)
    // Material's popup lives in its own Android window, outside the activity capture.
    if (menu) runOnIdle {
        val popup = WindowInspector.getGlobalWindowViews().last()
        val point = IntArray(2)
        popup.getLocationOnScreen(point)
        val canvas = Canvas(image)
        canvas.translate(point[0].toFloat(), point[1].toFloat())
        popup.draw(canvas)
    }
    file.outputStream().use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }
}

/** Native Compose renders for review, only when HAPPY_SHOTS_DIR is set. */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class WelcomeShots {
    @get:Rule val rule = createComposeRule()

    @Test @Config(qualifiers = SMALL) fun smallLight() = shots("small-light", dark = false)
    @Test @Config(qualifiers = SMALL) fun smallDark() = shots("small-dark", dark = true)
    @Test @Config(qualifiers = BARS) fun barsLight() = shots("bars-light", dark = false)
    @Test @Config(qualifiers = LARGE) fun largeLight() = shots("large-light", dark = false)
    @Test @Config(qualifiers = LARGE) fun largeDark() = shots("large-dark", dark = true)

    private fun shots(size: String, dark: Boolean) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val context = ApplicationProvider.getApplicationContext<Context>()
        (StartSlides + CloudSlides).mapNotNull { (it.art as? StartSlide.Art.Scene)?.raw }.forEach { StateCompositions.get(context, it) }
        for (raw in listOf(R.raw.state_tv, R.raw.state_robot, R.raw.state_sparkles)) StateCompositions.get(context, raw)
        var adding by mutableStateOf(false)
        var page by mutableStateOf("toggle")
        val close = { adding = false }
        rule.setHappyContent(dark) {
            Box(Modifier.fillMaxSize().testTag("welcome.root")) {
                key(page) {
                    when (page) {
                        "toggle" -> StartScreen(false, {}, {}, onClose = close.takeIf { adding }, onEnterLink = {}, onRestore = {}, onServer = {})
                        "setup" -> StartScreen(false, {}, {}, onBack = {}, onEnterLink = {}, onRestore = {}, onServer = {})
                        "intro" -> IntroScreen(false, { page = "computer" }, {}, { page = "setup" }, onClose = close.takeIf { adding })
                        "login" -> LoginScreen(CloudAccountState.SignedOut(), false, {}, {}, {}, {}, {}, onClose = close.takeIf { adding })
                        "computer" -> InstallDesktopScreen(false, null, {}, {}, {}, {}, {}, {}, onPhone = { page = "phone" })
                        "account" -> SignIn(onSkip = { page = "computer" })
                        else -> SignIn(onSkip = null)
                    }
                }
            }
        }
        fun save(name: String, menu: Boolean = false) {
            rule.mainClock.advanceTimeBy(1_000)
            rule.saveWelcome("welcome.root", File(dir, "$size-$name.png"), menu)
        }
        save("toggle")
        adding = true
        rule.node(StartTags.MORE).performClick()
        save("toggle-add-menu", menu = true)
        adding = false
        page = "intro"
        save("intro")
        for (slide in 1..3) {
            rule.node(StartGalleryTags.dot(slide)).performClick()
            rule.mainClock.advanceTimeBy(2_000)
            save("intro-slide-${slide + 1}")
        }
        rule.node(StartGalleryTags.dot(0)).performClick()
        adding = true
        rule.node(StartTags.MORE).performClick()
        save("intro-add-menu", menu = true)
        rule.node(StartTags.SET_UP_SERVER).performClick()
        save("setup")
        adding = false
        page = "login"
        save("login")
        for (slide in 1..3) {
            rule.node(StartGalleryTags.dot(slide)).performClick()
            rule.mainClock.advanceTimeBy(2_000)
            save("login-slide-${slide + 1}")
        }
        page = "account"
        save("account")
        rule.node(CloudTags.SKIP_ACCOUNT).assertIsDisplayed().performClick()
        save("computer")
        rule.node(InstallDesktopTags.ON_PHONE).assertIsDisplayed().performClick()
        save("phone-sign-in")
    }

    @Composable private fun SignIn(onSkip: (() -> Unit)?) = CloudWelcome(
        CloudAccountState.SignedOut(), {}, {}, {}, { _, _ -> error("No credentials in captures") }, onBack = {}, onSkip = onSkip, still = onSkip == null,
    )
}
