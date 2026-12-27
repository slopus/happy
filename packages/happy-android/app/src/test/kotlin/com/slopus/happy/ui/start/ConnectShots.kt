package com.slopus.happy.ui.start

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.view.inspector.WindowInspector
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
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
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.compose.ui.test.junit4.v2.createComposeRule
import com.slopus.happy.ui.components.StateCompositions
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.ui.connection.AuthSkip
import com.slopus.happy.ui.connection.CloudTags
import com.slopus.happy.ui.connection.CloudWelcome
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
private const val LARGE = "w448dp-h998dp-xhdpi"

internal fun ComposeContentTestRule.saveWelcome(tag: String, file: File, menu: Boolean = false) {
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
class ConnectShots {
    @get:Rule val rule = createComposeRule()

    @Test @Config(qualifiers = SMALL) fun smallLight() = shots("small-light", dark = false)
    @Test @Config(qualifiers = SMALL) fun smallDark() = shots("small-dark", dark = true)
    @Test @Config(qualifiers = LARGE) fun largeLight() = shots("large-light", dark = false)
    @Test @Config(qualifiers = LARGE) fun largeDark() = shots("large-dark", dark = true)

    private fun shots(size: String, dark: Boolean) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val context = ApplicationProvider.getApplicationContext<Context>()
        StartSlides.mapNotNull { (it.art as? StartSlide.Art.Scene)?.raw }.forEach { StateCompositions.get(context, it) }
        var adding by mutableStateOf(false)
        var setup by mutableStateOf(false)
        var classic by mutableStateOf(true)
        rule.setHappyContent(dark) {
            if (classic) StartScreen(false, {}, {}, onClose = if (adding) ({ adding = false }) else null, onEnterLink = {}, onRestore = {}, onServer = {})
            else if (setup) StartScreen(false, {}, {}, onBack = { setup = false }, onEnterLink = {}, onRestore = {}, onServer = {})
            else ConnectScreen(false, {}, { setup = true }, onClose = if (adding) ({ adding = false }) else null)
        }
        fun save(name: String, menu: Boolean = false) {
            rule.saveWelcome(StartTags.BACKGROUND, File(dir, "$size-$name.png"), menu)
        }
        save("classic-welcome")
        adding = true
        save("classic-add")
        rule.node(StartTags.MORE).performClick()
        save("classic-menu", menu = true)
        adding = false
        classic = false
        save("welcome")
        for (slide in 1..3) {
            rule.node(StartGalleryTags.dot(slide)).performClick()
            rule.mainClock.advanceTimeBy(2_000)
            save("slide-${slide + 1}")
        }
        rule.node(StartGalleryTags.dot(0)).performClick()
        rule.mainClock.advanceTimeBy(1_000)
        adding = true
        save("add")
        rule.node(StartTags.MORE).performClick()
        save("menu", menu = true)
        rule.node(StartTags.SET_UP_SERVER).performClick()
        save("setup")
        rule.node(StartTags.MORE).performClick()
        save("recovery", menu = true)
    }
}

@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AuthWelcomeShots {
    @get:Rule val rule = createComposeRule()

    @Test @Config(qualifiers = SMALL) fun smallLight() = shots("small-light", dark = false)
    @Test @Config(qualifiers = SMALL) fun smallDark() = shots("small-dark", dark = true)
    @Test @Config(qualifiers = LARGE) fun largeLight() = shots("large-light", dark = false)
    @Test @Config(qualifiers = LARGE) fun largeDark() = shots("large-dark", dark = true)

    private fun shots(size: String, dark: Boolean) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val context = ApplicationProvider.getApplicationContext<Context>()
        StartSlides.mapNotNull { (it.art as? StartSlide.Art.Scene)?.raw }.forEach { StateCompositions.get(context, it) }
        var policy by mutableStateOf(AuthSkip.Button)
        var skipped by mutableStateOf(false)
        var adding by mutableStateOf(false)
        rule.setHappyContent(dark) {
            Box(Modifier.fillMaxSize().testTag("auth.root")) {
                if (skipped) ConnectScreen(false, {}, {})
                else key(policy) {
                    CloudWelcome(CloudAccountState.SignedOut(), {}, {}, {}, { _, _ -> error("No credentials in captures") },
                        onBack = null, onClose = if (adding) ({ adding = false }) else null, skip = policy, onSkip = { skipped = true })
                }
            }
        }
        fun save(name: String, menu: Boolean = false) {
            rule.mainClock.advanceTimeBy(320)
            rule.saveWelcome("auth.root", File(dir, "$size-$name.png"), menu)
        }
        save("c")
        for (page in 1..3) {
            rule.node(StartGalleryTags.dot(page)).performClick()
            rule.mainClock.advanceTimeBy(1_700)
            save("c-slide-${page + 1}")
        }
        rule.node(CloudTags.SKIP_ACCOUNT).assertIsDisplayed().performClick()
        rule.node(StartTags.SCAN).assertIsDisplayed()
        save("qr")
        policy = AuthSkip.Menu
        skipped = false
        save("d")
        rule.node(CloudTags.MENU).performClick()
        save("d-menu", menu = true)
        rule.onNodeWithText("Continue without an account").performClick()
        rule.node(StartTags.SCAN).assertExists()
        policy = AuthSkip.Required
        skipped = false
        save("e")
        adding = true
        save("e-add")
        rule.node(CloudTags.MENU).performClick()
        save("e-menu", menu = true)
    }
}
