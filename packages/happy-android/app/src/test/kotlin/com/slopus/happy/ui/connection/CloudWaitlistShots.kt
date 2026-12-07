package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Happy Cloud's waitlist, written only when HAPPY_SHOTS_DIR is set: a phone
 * and a small one (360 × 640), light and dark, asked to join, typed, joined,
 * and joined with a connection already on the phone (no setup).
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudWaitlistShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun shots(device: String, dark: Boolean = false) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        var waitlist by androidx.compose.runtime.mutableStateOf(CloudWaitlist.Pending)
        var handle by androidx.compose.runtime.mutableStateOf("")
        var connected by androidx.compose.runtime.mutableStateOf(false)
        rule.setHappyContent(dark) {
            CloudWaitlistScreen(
                waitlist, "alex@example.com", handle, if (handle.isEmpty()) null else com.slopus.happy.connection.CloudName.Available, false, {},
                joining = false, failed = false, {}, {}, {}, {}, {},
                connected = connected,
            )
        }
        // The ticket's scene loads off the main thread: in by the second frame shot.
        val states = listOf(
            "warm" to { },
            "1-empty" to { },
            "2-typed" to { handle = "acme" },
            "3-joined" to { waitlist = CloudWaitlist.Joined },
            "4-joined-connected" to { connected = true },
        )
        for ((state, change) in states) {
            val name = if (state == "warm") state else "$device-$state"
            change()
            rule.waitForIdle()
            rule.mainClock.advanceTimeBy(4_000)
            if (name == "warm") continue
            val page = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap()
            File(dir, "waitlist-$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    @Test @Config(qualifiers = "w393dp-h852dp-xxhdpi")
    fun phoneLight() = shots("phone-light")

    @Test @Config(qualifiers = "w393dp-h852dp-xxhdpi")
    fun phoneDark() = shots("phone-dark", dark = true)

    @Test @Config(qualifiers = "w360dp-h640dp-xxhdpi")
    fun smallLight() = shots("small-light")

    @Test @Config(qualifiers = "w360dp-h640dp-xxhdpi")
    fun smallDark() = shots("small-dark", dark = true)
}
