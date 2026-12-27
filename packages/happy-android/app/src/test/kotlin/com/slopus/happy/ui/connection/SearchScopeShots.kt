package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performSemanticsAction
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.LayoutDirection
import com.slopus.happy.search.SearchScope
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.tablet.SidebarTags
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.ParameterizedRobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Search in each of its scopes, with nothing typed and with "re", as `scope-*.png`, written only when HAPPY_SHOTS_DIR is set. */
@RunWith(ParameterizedRobolectricTestRunner::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SearchScopeShots(private val size: String, private val qualifiers: String) {
    companion object {
        @JvmStatic
        @ParameterizedRobolectricTestRunner.Parameters(name = "{0}")
        fun sizes() = listOf(arrayOf("phone", PHONE), arrayOf("small", "w320dp-h568dp-xhdpi"), arrayOf("unfolded", "w750dp-h832dp-xhdpi"), arrayOf("tablet", "w1280dp-h800dp-xhdpi"))
    }

    init {
        RuntimeEnvironment.setQualifiers(qualifiers)
    }

    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun save(name: String) {
        // The search's debounce, then the pictures, read off the main thread.
        repeat(5) {
            rule.mainClock.advanceTimeBy(200)
            rule.waitForIdle()
            Thread.sleep(40)
        }
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "scope-$size-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun shots(theme: String, dark: Boolean = false, direction: LayoutDirection = LayoutDirection.Ltr, font: Float = 1f) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val home = SearchScopeSample()
        val sidebar = size == "tablet"
        rule.setContent {
            CompositionLocalProvider(LocalLayoutDirection provides direction, LocalDensity provides Density(LocalDensity.current.density, font)) {
                HappyTheme(preference = if (dark) ThemePreference.Dark else ThemePreference.Light) { if (sidebar) home.Sidebar() else home.Home() }
            }
        }
        rule.node(if (sidebar) SidebarTags.SEARCH else AgentHomeTags.SEARCH).performClick()
        rule.waitForIdle()
        for (typed in listOf(false, true)) {
            if (typed) rule.node(AgentSearchTags.FIELD).performTextInput("re")
            for (scope in SearchScope.entries) {
                rule.node(SearchScopeTags.scope(scope)).performSemanticsAction(SemanticsActions.OnClick)
                save("$theme-${scope.name.lowercase()}-${if (typed) "typed" else "untyped"}")
            }
        }
    }

    @Test fun light() = shots("light")
    @Test fun dark() = shots("dark", dark = true)

    @Test fun rightToLeft() {
        assumeTrue(size == "small")
        shots("rtl", direction = LayoutDirection.Rtl)
    }

    @Test fun largeText() {
        assumeTrue(size == "small")
        shots("font200", font = 2f)
    }
}
