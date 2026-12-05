package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudWaitlist
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Happy Cloud's waitlist, written only when HAPPY_SHOTS_DIR is set: a phone,
 * asked to join and joined.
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
        rule.setHappyContent(dark) {
            CloudWaitlistScreen(
                waitlist, "alex@example.com", handle, if (handle.isEmpty()) null else com.slopus.happy.connection.CloudName.Available, false, {},
                joining = false, failed = false, {}, {}, {}, {},
            )
        }
        // The ticket's scene loads off the main thread: in by the second frame shot.
        for ((name, state) in listOf("warm" to { }, "1-empty" to { }, "2-typed" to { handle = "acme" }, "3-joined" to { waitlist = CloudWaitlist.Joined })) {
            state()
            rule.waitForIdle()
            rule.mainClock.advanceTimeBy(4_000)
            if (name == "warm") continue
            val page = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap()
            File(dir, "waitlist-$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }

    @Test @Config(qualifiers = "w393dp-h852dp-xxhdpi")
    fun phoneLight() = shots("phone-light")
}
