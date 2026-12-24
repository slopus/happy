package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.PairingState
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** The pairing screen in each state, light and dark, written only when HAPPY_SHOTS_DIR is set. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PairingShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private val emoji = listOf("🦊", "🌵", "🚲", "🍋")
    private val name = "Kirill’s MacBook Pro"

    private fun shot(name: String, state: PairingState, dark: Boolean) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) { PairingScreen(state, onConfirm = {}, onReject = {}, onBack = {}, onDone = {}) }
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun connecting() = shot("pairing-connecting", PairingState.Connecting(name), dark = false)
    @Test fun compare() = shot("pairing-compare", PairingState.Compare(name, emoji), dark = false)
    @Test fun compareDark() = shot("pairing-compare-dark", PairingState.Compare(name, emoji), dark = true)
    @Test fun confirming() = shot("pairing-confirming", PairingState.Confirming(name, emoji), dark = false)
    @Test fun paired() = shot("pairing-paired", PairingState.Paired(AgentConnection(id = "c1", name = name, addedAt = 0)), dark = false)
    @Test fun pairedDark() = shot("pairing-paired-dark", PairingState.Paired(AgentConnection(id = "c1", name = name, addedAt = 0)), dark = true)
    @Test fun failed() = shot("pairing-failed", PairingState.Failed(name, "This pairing code has expired."), dark = false)
}
