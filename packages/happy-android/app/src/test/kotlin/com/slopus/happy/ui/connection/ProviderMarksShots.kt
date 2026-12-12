package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.CloudCapabilities
import com.slopus.happy.agent.CredentialSource
import com.slopus.happy.agent.ProviderAccount
import com.slopus.happy.agent.ProviderAccountsState
import com.slopus.happy.agent.ProviderCredential
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyTheme
import androidx.compose.ui.unit.dp
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * The vendors' marks where providers are added and listed, written only when
 * HAPPY_SHOTS_DIR is set: the add chooser's sheet and Settings › Inference's
 * accounts, light and dark.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ProviderMarksShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun credential(methods: List<String>) = ProviderCredential(CredentialSource.System, methods, acceptsToken = false)
    private val accounts = ProviderAccountsState.Loaded(
        listOf(
            ProviderAccount("codex", "Work ChatGPT", "codex", credential(listOf("device")), signIn = "signed_in", loginReported = true),
            ProviderAccount("claude", null, "claude", credential(listOf("browser")), signIn = "signed_in", plan = "Max", loginReported = true),
            ProviderAccount("grok", null, "grok", credential(listOf("device")), signIn = "signed_out", loginReported = true),
        ),
    )

    /** The page as it is drawn. */
    private fun write(name: String) {
        rule.waitForIdle()
        rule.mainClock.advanceTimeBy(2_000)
        val page = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun chooser(dark: Boolean) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        // The sheet's page as it lies over the screen: a capture of the root leaves the sheet's window out.
        rule.setHappyContent(dark) {
            Box(Modifier.fillMaxSize().background(HappyTheme.colors.grouped.background)) {
                Box(Modifier.fillMaxSize().background(Color(0x52000000)))
                Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().clip(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)).background(HappyTheme.colors.surface)) {
                    Column {
                        Spacer(Modifier.height(22.dp))
                        CloudAddChooserPage(ProviderFamily.offered(CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true), custom = true), null, onOpen = {}, onPick = {})
                    }
                }
            }
        }
        write("android-chooser${if (dark) "-dark" else ""}")
    }

    private fun accounts(dark: Boolean) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) { ProviderAccountsScreen(accounts, emptyMap(), 1_764_000_000_000L) }
        write("android-accounts${if (dark) "-dark" else ""}")
    }

    @Test fun chooserLight() = chooser(dark = false)

    @Test fun chooserDark() = chooser(dark = true)

    @Test fun accountsLight() = accounts(dark = false)

    @Test fun accountsDark() = accounts(dark = true)
}
