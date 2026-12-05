package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.graphics.Insets
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.CloudWaitlist
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * The waitlist with the keyboard up, written only when HAPPY_SHOTS_DIR is
 * set: the window is told of a 300 dp keyboard (its insets, as the IME's),
 * and a stand-in keyboard is drawn there, since Robolectric draws no IME.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w393dp-h852dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudWaitlistKeyboardShots {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val keyboard = 300

    @Test
    fun keyboardUp() {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        com.slopus.happy.ui.components.StateCompositions.get(context, com.slopus.happy.R.raw.state_tickets)
        rule.runOnUiThread { WindowCompat.setDecorFitsSystemWindows(rule.activity.window, false) }
        var handle by mutableStateOf("")
        rule.setContent {
            HappyTheme(preference = ThemePreference.Light) {
                Box(Modifier.fillMaxSize()) {
                    CloudWaitlistScreen(
                        CloudWaitlist.Pending, "alex@example.com", handle, if (handle.isEmpty()) null else CloudName.Available, false, { handle = it },
                        joining = false, failed = false, {}, {}, {}, {},
                    )
                    FakeKeyboard(Modifier.align(Alignment.BottomCenter))
                }
            }
        }
        rule.runOnUiThread {
            val px = (keyboard * rule.activity.resources.displayMetrics.density).toInt()
            val insets = WindowInsetsCompat.Builder()
                .setInsets(WindowInsetsCompat.Type.ime(), Insets.of(0, 0, 0, px))
                .setVisible(WindowInsetsCompat.Type.ime(), true)
                .build()
            ViewCompat.dispatchApplyWindowInsets(rule.activity.window.decorView, insets)
        }
        // Tapped into, as a person would: the field takes focus and comes into view.
        rule.onNode(androidx.compose.ui.test.hasTestTag(CloudWaitlistTags.HANDLE), useUnmergedTree = true).performClick()
        for ((name, state) in listOf("warm" to { }, "4-keyboard-empty" to { }, "5-keyboard-typed" to { handle = "acme" })) {
            state()
            rule.waitForIdle()
            rule.mainClock.advanceTimeBy(4_000)
            if (name == "warm") continue
            // Where focus with the keyboard up leaves it: the field in view (Robolectric has no IME to do so).
            rule.onNode(androidx.compose.ui.test.hasTestTag(CloudWaitlistTags.HANDLE), useUnmergedTree = true).performScrollTo()
            rule.mainClock.advanceTimeBy(1_000)
            val page = rule.onRoot().captureToImage().asAndroidBitmap()
            File(dir, "waitlist-$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    /** A stand-in for Gboard: its grey, four rows of keys. */
    @androidx.compose.runtime.Composable
    private fun FakeKeyboard(modifier: Modifier) {
        val rows = listOf("qwertyuiop", "asdfghjkl", "zxcvbnm", " ")
        Column(
            modifier.fillMaxWidth().height(keyboard.dp).background(Color(0xFFE8EAED)).padding(6.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for (row in rows) {
                Row(Modifier.fillMaxWidth().weight(1f), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    for (key in row) {
                        Box(Modifier.weight(if (key == ' ') 6f else 1f).fillMaxSize().clip(RoundedCornerShape(6.dp)).background(Color.White), contentAlignment = Alignment.Center) {
                            Text(key.toString(), fontSize = 20.sp, color = Color(0xFF202124))
                        }
                    }
                }
            }
        }
    }
}
