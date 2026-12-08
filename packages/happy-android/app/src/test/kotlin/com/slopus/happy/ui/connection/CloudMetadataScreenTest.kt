package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertHasNoClickAction
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.CloudSecretMetadata
import com.slopus.happy.agent.CloudSecretMoves
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudMetadataScreenTest {
    @get:Rule val rule = createComposeRule()

    @Test fun secretMetadataUsesTheReadOnlySettingsCardMeasure() {
        // The server's secrets, whether the cluster says `team` (as it still does) or `server`, under one heading.
        val secrets = CloudMetadataState.Secrets(listOf(CloudSecretMetadata("deploy", "Deploy token", "Used for releases", "team"), CloudSecretMetadata("relay", "Relay key", null, "server")))
        rule.setHappyContent { CloudMetadataScreen(CloudMetadataPage.Secrets, secrets, {}, {}) }
        rule.onNodeWithText("SERVER").assertIsDisplayed()
        rule.onNodeWithTag("secret.relay").assertIsDisplayed()
        rule.onNodeWithText("Used for releases").assertIsDisplayed()
        rule.onNodeWithTag("secret.deploy").assertHasNoClickAction()
        assertDp("secret card row width", (379 - 2f / rule.density.density).dp, rule.node("secret.deploy").bounds.width)
    }

    @Test fun aSecretMovesOnlyWhereTheRoleLetsIt() {
        val moves = CloudSecretMoves(toServer = true, toMine = false)
        val mine = CloudSecretMetadata("own", "My token", null, "me", "v1")
        val servers = CloudSecretMetadata("deploy", "Deploy token", null, "team", "v2")
        assertEquals("team", moves.target(mine))
        assertNull("making it personal needs secrets.own too", moves.target(servers))
        assertNull("an agent's secret stays the agent's", CloudSecretMoves(true, true).target(CloudSecretMetadata("a", "A", null, "agent", "v1")))
        assertEquals("me", CloudSecretMoves(true, true).target(CloudSecretMetadata("relay", "Relay", null, "server", "v1")))

        val asked = mutableListOf<Pair<String, String>>()
        rule.setHappyContent {
            CloudMetadataScreen(CloudMetadataPage.Secrets, CloudMetadataState.Secrets(listOf(mine, servers), moves), {}, {}, onMove = { secret, owner -> asked += secret.id to owner })
        }
        rule.onNodeWithText("Move to server").assertIsDisplayed()
        rule.onNodeWithTag("secret.deploy").assertHasNoClickAction()
        rule.onNodeWithTag("secret.own").performClick()
        assertEquals(listOf("own" to "team"), asked)
        System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.let { dir ->
            dir.mkdirs()
            rule.waitForIdle()
            File(dir, "android-settings-secrets-move.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
    }
}
