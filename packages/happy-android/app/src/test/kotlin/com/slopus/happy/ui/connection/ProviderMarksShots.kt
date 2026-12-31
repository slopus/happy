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
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.agent.CloudCapabilities
import com.slopus.happy.agent.CloudProvidersSource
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

private const val SMALL = "w360dp-h640dp-xhdpi"

/**
 * The vendors' marks where providers are added and listed, written only when
 * HAPPY_SHOTS_DIR is set: the add chooser's sheet and Settings › Inference's
 * accounts, light and dark; and a plugin's providers ([PluginProviderFixtures]):
 * Acme in the chooser, its model checklist, and the added ones listed.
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
        // The plugins' pictures are read off the main thread.
        repeat(3) {
            Thread.sleep(150)
            rule.mainClock.advanceTimeBy(500)
            rule.waitForIdle()
        }
        val page = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private val pictures = AgentPictures("shots") { path -> PluginProviderFixtures.picture(path) }

    /** A sheet's [page] as it lies over the screen: a capture of the root leaves the sheet's window out. */
    private fun sheet(dark: Boolean, page: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) {
            CompositionLocalProvider(LocalAgentPictures provides pictures) {
                Box(Modifier.fillMaxSize().background(HappyTheme.colors.grouped.background)) {
                    Box(Modifier.fillMaxSize().background(Color(0x52000000)))
                    Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().clip(RoundedCornerShape(topStart = 28.dp, topEnd = 28.dp)).background(HappyTheme.colors.surface)) {
                        Column {
                            Spacer(Modifier.height(22.dp))
                            page()
                        }
                    }
                }
            }
        }
    }

    private fun chooserSheet(dark: Boolean, gemini: Boolean = true) = sheet(dark) {
        CloudAddChooserPage(ProviderFamily.offered(CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true, geminiApiKey = gemini), custom = true), null, onOpen = {}, onPick = {})
    }

    private fun chooser(dark: Boolean) {
        chooserSheet(dark)
        write("android-chooser${if (dark) "-dark" else ""}")
    }

    private fun pluginChooser(dark: Boolean) {
        sheet(dark) {
            CloudAddChooserPage(
                ProviderFamily.offered(CloudCapabilities(apiKeys = true, claudeSetupToken = true, codexSignIn = true, geminiApiKey = true), custom = true), null, onOpen = {}, onPick = {},
                plugins = PluginProviderFixtures.pluginProviders().filter { !it.added },
            )
        }
        write("android-plugin-chooser${if (dark) "-dark" else ""}")
    }

    private fun pluginModels(dark: Boolean) {
        val acme = PluginProviderFixtures.pluginProviders().single { it.id == "acme-inference" }
        sheet(dark) { PluginModelsPage(acme, onSave = {}, onDone = {}, onBack = {}) }
        rule.onNodeWithTag(CloudProvidersTags.pluginModel("acme-inference/acme/rocket-2")).performClick()
        write("android-plugin-models${if (dark) "-dark" else ""}")
    }

    @Test fun pluginChooserLight() = pluginChooser(dark = false)

    @Test fun pluginChooserDark() = pluginChooser(dark = true)

    @Test fun pluginModelsLight() = pluginModels(dark = false)

    @Test fun pluginModelsDark() = pluginModels(dark = true)

    @Test fun pluginProvidersListed() {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent {
            CompositionLocalProvider(LocalAgentPictures provides pictures) {
                CloudProvidersScreen(
                    CloudProvidersSource.State.Loaded(PluginProviderFixtures.connections, PluginProviderFixtures.pluginProviders(acmeAdded = true)),
                    canAdd = true, onAdd = {}, onRetry = {}, onBack = {},
                )
            }
        }
        write("android-plugin-providers")
    }

    private fun accounts(dark: Boolean) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) { ProviderAccountsScreen(accounts, emptyMap(), 1_764_000_000_000L) }
        write("android-accounts${if (dark) "-dark" else ""}")
    }

    /** The chooser and the key page on Gemini's tab, as [name] in the test's language and size. */
    private fun geminiChooser(name: String, dark: Boolean = false, on: Boolean = true) {
        chooserSheet(dark, on)
        write("chooser-$name")
    }

    private fun geminiKey(name: String, dark: Boolean = false, on: Boolean = true, vendor: String? = com.slopus.happy.agent.CloudProviders.GEMINI) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val client = com.slopus.happy.agent.AgentClient(com.slopus.happy.connection.agentTransport("", 0, null, tailcatAvailable = false), "shots")
        val both = listOf(com.slopus.happy.agent.CloudDestination.Private, com.slopus.happy.agent.CloudDestination.Team)
        rule.setHappyContent(dark) { CloudApiKeyFlow(client, both, null, vendor, androidx.navigation.compose.rememberNavController(), CloudCapabilities.Permissive.copy(geminiApiKey = on)) }
        write("key-$name")
    }

    @Test @Config(qualifiers = SMALL) fun geminiChooserSmall() = geminiChooser("small-light")
    @Test @Config(qualifiers = SMALL) fun geminiChooserSmallDark() = geminiChooser("small-dark", dark = true)
    @Test @Config(qualifiers = "de-$SMALL") fun geminiChooserGerman() = geminiChooser("small-german")
    @Test @Config(qualifiers = SMALL) fun geminiKeySmall() = geminiKey("small-light")
    @Test @Config(qualifiers = SMALL) fun geminiKeySmallDark() = geminiKey("small-dark", dark = true)
    @Test @Config(qualifiers = "de-$SMALL") fun geminiKeyGerman() = geminiKey("small-german")
    @Test @Config(qualifiers = "de-w320dp-h568dp-xhdpi") fun geminiKeyGermanSmallest() = geminiKey("smallest-german")

    /** The same where the server has Gemini off. */
    @Test @Config(qualifiers = SMALL) fun chooserSmallOff() = geminiChooser("small-off", on = false)
    @Test @Config(qualifiers = SMALL) fun keySmallOff() = geminiKey("small-off", on = false, vendor = null)
    @Test fun keyPhoneOff() = geminiKey("phone-off", on = false, vendor = null)
    @Test @Config(qualifiers = SMALL) fun geminiKeySmallAskedButOff() = geminiKey("small-asked-but-off", on = false)

    private fun setupToken(name: String, dark: Boolean = false) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val client = com.slopus.happy.agent.AgentClient(com.slopus.happy.connection.agentTransport("", 0, null, tailcatAvailable = false), "shots")
        val both = listOf(com.slopus.happy.agent.CloudDestination.Private, com.slopus.happy.agent.CloudDestination.Team)
        rule.setHappyContent(dark) { CloudClaudeFlow(client, both, null, androidx.navigation.compose.rememberNavController()) }
        write("setup-token-$name")
    }

    @Test @Config(qualifiers = SMALL) fun setupTokenSmall() = setupToken("small-light")
    @Test @Config(qualifiers = SMALL) fun setupTokenSmallDark() = setupToken("small-dark", dark = true)
    @Test fun geminiKeyPhone() = geminiKey("phone-light")

    @Test fun chooserLight() = chooser(dark = false)

    @Test fun chooserDark() = chooser(dark = true)

    @Test fun accountsLight() = accounts(dark = false)

    @Test fun accountsDark() = accounts(dark = true)
}
