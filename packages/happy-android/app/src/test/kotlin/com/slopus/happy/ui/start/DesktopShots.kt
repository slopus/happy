package com.slopus.happy.ui.start

import android.graphics.Bitmap
import android.view.View
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.DesktopIssue
import com.slopus.happy.connection.DesktopPreview
import com.slopus.happy.connection.DesktopTenant
import com.slopus.happy.ui.connection.DesktopSignInScreen
import com.slopus.happy.ui.connection.DesktopStep
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import java.io.File
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The first run's screens and the desktop sign-in's states as pictures, for
 * review (docs/full-screen-steps.md's checklist): a 360 × 640 phone with a
 * three-button bar and a 448 × 998 one, light and dark, written to
 * `HAPPY_SHOTS_DIR`; skipped without it. None of these steps takes text,
 * so there is no keyboard to show.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DesktopShots {
    @get:Rule val rule = createComposeRule()

    @Test @Config(qualifiers = "w360dp-h640dp-mdpi") fun small() = capture("small", navigation = 48)
    @Test @Config(qualifiers = "w448dp-h998dp-mdpi") fun large() = capture("large", navigation = 24)

    private fun capture(phone: String, navigation: Int) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
        assumeTrue(dir != null)
        dir!!.mkdirs()
        fun tenant(name: String, title: String) = DesktopTenant(CloudServer(id = name, name = name, url = "https://$name.happy-clusters.com", displayName = title)) { error("unused") }
        val steps = linkedMapOf(
            "loading" to DesktopStep.Loading,
            "choose" to DesktopStep.Choose(listOf(tenant("acme", "Acme"), tenant("studio", "Rivera Studio"))),
            "approve" to DesktopStep.Confirm(DesktopPreview("Sam’s MacBook Pro", "Sam Rivera", "acme", 0)),
            "approving" to DesktopStep.Confirm(DesktopPreview("Sam’s MacBook Pro", "Sam Rivera", "acme", 0), busy = true),
            "approved" to DesktopStep.Approved,
            "expired" to DesktopStep.Failed(DesktopIssue.Expired),
            "offline" to DesktopStep.Failed(DesktopIssue.Unavailable),
        )
        var screen by mutableStateOf("intro")
        var dark by mutableStateOf(false)
        lateinit var view: View
        rule.mainClock.autoAdvance = false
        rule.setHappyContent {
            view = LocalView.current
            HappyTheme(if (dark) ThemePreference.Dark else ThemePreference.Light) {
                when (screen) {
                    "intro" -> StartScreen(false, {}, {})
                    "scan" -> InstallDesktopScreen(false, null, {}, {}, {}, {}, {}, {})
                    else -> DesktopSignInScreen(steps.getValue(screen), {}, {}, {}, {})
                }
            }
        }
        val pages = listOf("intro", "scan") + steps.keys
        // The first pass only loads the scenes, which are read off the main thread.
        for (pass in 0..1) for (night in listOf(false, true)) for (page in pages) {
            dark = night
            screen = page
            // A screen composed anew asks for the window's insets again, which are none here: the bars are given after that.
            repeat(3) {
                rule.mainClock.advanceTimeBy(1_500)
                rule.runOnUiThread {
                    val insets = WindowInsetsCompat.Builder()
                        .setInsets(WindowInsetsCompat.Type.statusBars(), Insets.of(0, 24, 0, 0))
                        .setInsets(WindowInsetsCompat.Type.navigationBars(), Insets.of(0, 0, 0, navigation))
                        .build()
                    ViewCompat.dispatchApplyWindowInsets(view, insets)
                }
                if (pass == 0) Thread.sleep(100)
            }
            rule.mainClock.advanceTimeBy(500)
            if (pass == 0) continue
            val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
            File(dir, "$phone-$page-${if (night) "dark" else "light"}.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }
}
