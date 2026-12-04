package com.slopus.happy.ui.start

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.CloudScreen
import com.slopus.happy.ui.connection.CloudSellingSlides
import com.slopus.happy.ui.connection.CloudSlides
import com.slopus.happy.ui.connection.CloudWaitlist
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import org.junit.After
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private const val SMALL = "w360dp-h640dp-xhdpi"

/**
 * The first screen's wordings under comparison ([StartVariant]), for
 * review: each one's first screen on Happy Cloud and Happy Cloud's welcome
 * as its Start opens it, B's welcome after Join waitlist too, and Pair my
 * computer once, light and dark, on a large phone ([PHONE]) and a small
 * one. Written as `<variant>-<screen>-<size>-<appearance>.png` only when
 * HAPPY_SHOTS_DIR is set, as [StartShots].
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class WordingVariantShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private class Shot(val variant: StartVariant, val name: String, val content: @Composable () -> Unit)

    @After fun reset() {
        StartVariants.debug = StartVariant.P
    }

    @Composable private fun welcome(waitlist: CloudWaitlist) = CloudScreen(
        state = CloudAccountState.SignedOut(), servers = null, failure = null, here = emptySet(), joins = emptyMap(), image = { null },
        onOpenBrowser = {}, onSignInWithGoogle = {}, onEmail = {}, signInWithPassword = { _, _ -> error("unused") }, onReload = {},
        onJoinServer = {}, onSignOut = {}, onCreate = {}, onBack = {}, onOpenServer = {}, remembered = null, onScan = {},
        waitlist = waitlist, onJoinWaitlist = {},
    )

    private val shots: List<Shot> = buildList {
        for (variant in StartVariant.entries) {
            add(Shot(variant, "${variant.name}-first-screen-cloud") { StartScreen(connecting = false, onStart = {}, onScan = {}, initialWay = StartWay.Cloud) })
            if (variant.opensOnOffer) {
                add(Shot(variant, "${variant.name}-welcome-offer") { welcome(CloudWaitlist.Offer) })
                if (variant == StartVariant.B) add(Shot(variant, "B-welcome-sign-in") { welcome(CloudWaitlist.SignIn) })
            } else {
                add(Shot(variant, "${variant.name}-welcome-sign-in") { welcome(CloudWaitlist.SignIn) })
            }
        }
        add(Shot(StartVariant.P, "all-pair-my-computer") { InstallDesktopScreen(false, null, {}, {}, {}, {}, {}, {}) })
    }

    private fun shoot(size: String) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        // The scenes read ahead, as app start does: a held clock never waits for the IO read.
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        for (raw in (StartSlides + CloudSlides + CloudSellingSlides).mapNotNull { (it.art as? StartSlide.Art.Scene)?.raw } + com.slopus.happy.R.raw.state_tv) {
            com.slopus.happy.ui.components.StateCompositions.get(context, raw)
        }
        rule.mainClock.autoAdvance = false
        StartVariants.debug = shots[0].variant
        var step by mutableIntStateOf(0)
        rule.setContent {
            key(step) {
                val shot = shots[step / 2]
                HappyTheme(preference = if (step % 2 == 1) ThemePreference.Dark else ThemePreference.Light, content = shot.content)
            }
        }
        for (index in 0 until shots.size * 2) {
            val shot = shots[index / 2]
            // Read as the screen composes: set before it does.
            StartVariants.debug = shot.variant
            rule.runOnIdle { step = index }
            rule.mainClock.advanceTimeBy(3_000)
            val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
            File(dir, "${shot.name}-$size-${if (index % 2 == 1) "dark" else "light"}.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    @Test fun large() = shoot("411x891")

    @Test @Config(qualifiers = SMALL) fun small() = shoot("360x640")
}
