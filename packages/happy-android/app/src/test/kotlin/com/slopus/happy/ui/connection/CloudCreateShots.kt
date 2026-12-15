package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.ServerAuthException
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Create your server for review, written only when HAPPY_SHOTS_DIR is set:
 * idle, a name being checked, free, taken, Create sent, the server made and
 * being opened (the form, spinning), refused, and a server made that
 * couldn't be reached (Connecting's Try again).
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudCreateShots {
    @get:Rule val rule = createComposeRule()

    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun shot(name: String, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent { content() }
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(2_000)
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Composable
    private fun Create(name: String = "acme", availability: CloudName? = null, busy: Boolean = false, failure: com.slopus.happy.connection.CloudException.Reason? = null) =
        CloudCreateScreen(name = name, availability = availability, busy = busy, failure = failure, onName = {}, onCreate = {}, onBack = {}, first = true, seed = "acme")

    @Test fun idle() = shot("create-1-idle") { Create(name = "") }

    @Test fun checking() = shot("create-2-checking") { Create() }

    @Test fun available() = shot("create-3-available") { Create(availability = CloudName.Available) }

    @Test fun taken() = shot("create-4-taken") { Create(availability = CloudName.Taken) }

    @Test fun creating() = shot("create-5-creating") { Create(availability = CloudName.Available, busy = true) }

    /** The server made and being asked for and signed in to: what the page shows meanwhile. */
    @Test fun opening() = shot("create-6-opening") { Create(availability = CloudName.Available, busy = true) }

    @Test fun refused() = shot("create-7-refused") { Create(availability = CloudName.Available, failure = com.slopus.happy.connection.CloudException.Reason.Failed) }

    @Test fun unreachable() = shot("create-8-made-unreachable") {
        CloudConnectingScreen("@acme", ServerAuthException.Reason.Unreachable, inBrowser = false, onOpenBrowser = {}, onRetry = {}, onBack = {})
    }
}
