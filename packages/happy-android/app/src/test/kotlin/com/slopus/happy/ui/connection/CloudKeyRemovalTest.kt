package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertContentDescriptionEquals
import androidx.compose.ui.test.assertHasClickAction
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.CloudDestination
import com.slopus.happy.agent.CloudProviders
import com.slopus.happy.agent.CloudProvidersSource
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.serialization.json.JsonObject
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.RecordedRequest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Removing a saved Gemini key from Settings › Inference, by the app's own
 * client over TLS to a server on this computer that answers as Happy Cloud
 * does: with Gemini off, the key's connection has no vendors and no models.
 * Every key here is made up.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CloudKeyRemovalTest {
    @get:Rule val rule = createComposeRule()

    private val events = MutableSharedFlow<AgentEvent>(extraBufferCapacity = 8)

    private data class Key(val connection: String, val id: String, val vendor: String, val label: String, val kind: String = "api_key")

    private val own = Key("private", "own-key", "gemini", "My Gemini key")
    private val team = Key("gemini", "default", "gemini", "Team Gemini key")
    private val openai = Key("openai", "default", "openai", "Team OpenAI key")
    private val ownOpenai = Key("private", "own-openai", "openai", "My OpenAI key")
    private val endpoint = Key("gemini", "default", "openai_compatible", "Our endpoint key")

    /** The server: what it lists, how it answers a removal, and what it was asked. */
    private inner class Cloud(vararg keys: Key, private val on: Boolean = false) : Dispatcher() {
        val keys = CopyOnWriteArrayList(keys.toList())
        val removals = CopyOnWriteArrayList<String>()
        /** What a removal is answered with, in place of doing it. */
        @Volatile var refusal: Pair<Int, String>? = null

        override fun dispatch(request: RecordedRequest): MockResponse {
            if (request.method == "GET") return answer(200, listing())
            removals += "${request.method} ${request.target} ${request.body?.utf8().orEmpty()}".trim()
            refusal?.let { return answer(it.first, it.second) }
            val (connection, id) = Regex("/v0/cloud/providers/([^/]+)/credentials/([^/]+)").matchEntire(request.target!!)!!.destructured
            if (!keys.removeIf { it.connection == connection && it.id == id }) return answer(404, GONE)
            return answer(200, """{"providerId":"$connection","credentialId":"$id","removed":true}""")
        }

        private fun answer(status: Int, body: String) = MockResponse.Builder().code(status).addHeader("Content-Type", "application/json").body(body).build()

        private fun listing(): String {
            val providers = keys.groupBy { it.connection }.map { (id, own) ->
                val serving = own.map { it.vendor }.filter { on || it != "gemini" }.distinct().joinToString(",") { "\"$it\"" }
                val credentials = own.joinToString(",") { """{"id":"${it.id}","vendor":"${it.vendor}","kind":"${it.kind}","label":"${it.label}","enabled":true,"state":"ready"}""" }
                """{"id":"$id","name":"$id","scope":"${if (id == "private") "private" else "team"}","source":"tenant","vendors":[$serving],"models":[],"enabled":${serving.isNotEmpty()},"credentialCount":${own.size},"credentials":[$credentials]}"""
            }
            return """{"providers":[${providers.joinToString(",")}],"capabilities":{"apiKeys":true,"claudeSetupToken":true,"codexSignIn":true,"geminiApiKey":$on}}"""
        }
    }

    private fun page(cloud: Cloud, allowed: List<CloudDestination> = CloudDestination.entries, dark: Boolean = false, body: () -> Unit) = served { server, client: AgentClient ->
        server.dispatcher = cloud
        rule.setHappyContent(dark) {
            val scope = rememberCoroutineScope()
            val source = remember { CloudProvidersSource({ CloudProviders.read(client) }, events, scope, retryMillis = 1) }
            val state by source.connections.collectAsStateWithLifecycle()
            CloudProvidersScreen(
                state, canAdd = true, onAdd = {}, onRetry = {}, onBack = {}, allowed = allowed,
                onRemoveKey = { connection, key -> source.remove(connection.id, key.id) { CloudProviders.removeCredential(client, connection.id, key.id) } },
            )
        }
        rule.waitUntil(20_000) { rule.onAllNodesWithTag(CloudProvidersTags.TEAM).fetchSemanticsNodes().isNotEmpty() || rule.onAllNodesWithTag(CloudProvidersTags.PERSONAL).fetchSemanticsNodes().isNotEmpty() }
        body()
    }

    private fun removeTag(key: Key) = CloudProvidersTags.removeKey(key.connection, key.id)
    private fun failedTag(key: Key) = CloudProvidersTags.removeKeyFailed(key.connection, key.id)
    private fun inAlert(words: String) = rule.onNode(hasText(words) and hasClickAction() and hasAnyAncestor(isDialog()))

    private fun confirm(key: Key) {
        rule.node(removeTag(key)).performClick()
        rule.onNodeWithText("Remove ${key.label}?").assertIsDisplayed()
        inAlert("Remove").performClick()
    }

    private fun gone(key: Key) = rule.waitUntil(20_000) { rule.onAllNodes(hasText(key.label)).fetchSemanticsNodes().isEmpty() }
    private fun failed(key: Key) = rule.waitUntil(20_000) { rule.onAllNodesWithTag(failedTag(key)).fetchSemanticsNodes().isNotEmpty() }

    private fun shot(name: String, dialog: Boolean = false) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        rule.waitForIdle()
        val page = (if (dialog) rule.onAllNodes(isDialog()) else rule.onAllNodes(isRoot())).onFirst().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { page.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun eachKeyGoesOnceItIsConfirmedWhileGeminiIsOff() {
        val cloud = Cloud(team, own)
        page(cloud) {
            shot("off-saved-keys")
            rule.node(removeTag(own)).performClick()
            rule.onNodeWithText("The key is deleted from your account, and your agents can’t use it anymore.").assertIsDisplayed()
            shot("off-remove-own-asks", dialog = true)
            assertEquals(emptyList<String>(), cloud.removals)
            inAlert("Remove").performClick()
            gone(own)
            rule.onNodeWithText(team.label).assertIsDisplayed()
            shot("off-own-removed")
            rule.node(removeTag(team)).performClick()
            rule.onNodeWithText("The key is deleted for everyone on this server, and agents can’t use it anymore.").assertIsDisplayed()
            shot("off-remove-team-asks", dialog = true)
            inAlert("Remove").performClick()
            gone(team)
            // By the connection's and the key's own IDs, with no body.
            assertEquals(
                listOf("DELETE /v0/cloud/providers/private/credentials/own-key", "DELETE /v0/cloud/providers/gemini/credentials/default"),
                cloud.removals,
            )
            System.getenv("HAPPY_SHOTS_DIR")?.let { File(it, "captured-removals.txt").writeText(cloud.removals.joinToString("\n", postfix = "\n")) }
        }
    }

    @Test
    fun aKeyIsRemovedWhileGeminiIsOnToo() {
        val cloud = Cloud(own, team, on = true)
        page(cloud) {
            confirm(own)
            gone(own)
            rule.onNodeWithText(team.label).assertIsDisplayed()
            assertEquals(listOf("DELETE /v0/cloud/providers/private/credentials/own-key"), cloud.removals)
        }
    }

    @Test
    fun removeIsSaidWithItsKeysNameAfterTheKeyAndItsState() {
        page(Cloud(own)) {
            rule.node(removeTag(own)).assertContentDescriptionEquals("Remove My Gemini key").assertHasClickAction()
            // The key and its state are one stop.
            rule.onNode(hasText(own.label) and hasText("API key · Ready")).assertExists()
        }
    }

    /** The server says `config.updated` once a key is stored or removed, here or on another device. */
    @Test
    fun theListFollowsKeysAddedAndRemovedElsewhere() {
        val cloud = Cloud(own, on = true)
        page(cloud) {
            cloud.keys += team
            events.tryEmit(AgentEvent(null, "config.updated", JsonObject(emptyMap())))
            rule.waitUntil(20_000) { rule.onAllNodes(hasText(team.label)).fetchSemanticsNodes().isNotEmpty() }
            cloud.keys.remove(own)
            events.tryEmit(AgentEvent(null, "config.updated", JsonObject(emptyMap())))
            gone(own)
        }
    }

    @Test
    fun cancelledTheKeyStays() {
        val cloud = Cloud(own)
        page(cloud) {
            rule.node(removeTag(own)).performClick()
            inAlert("Cancel").performClick()
            rule.waitForIdle()
            rule.onNode(isDialog()).assertDoesNotExist()
            rule.onNodeWithText(own.label).assertIsDisplayed()
            assertEquals(emptyList<String>(), cloud.removals)
        }
    }

    @Test
    fun aRefusalIsSaidUnderTheKeyWhichStays() {
        val cloud = Cloud(own, team)
        val words = "You may not manage this server's providers."
        cloud.refusal = 403 to """{"error":"$words","code":"forbidden"}"""
        page(cloud) {
            confirm(team)
            failed(team)
            rule.node(failedTag(team)).assertTextEquals(words)
            rule.onNodeWithText(team.label).assertIsDisplayed()
            rule.node(failedTag(own)).assertDoesNotExist()
            shot("off-remove-refused")
            // The server broken: our own words.
            cloud.refusal = 500 to """{"error":"internal","code":"internal"}"""
            confirm(team)
            rule.waitUntil(20_000) { cloud.removals.size == 2 }
            rule.waitUntil(20_000) { rule.onAllNodes(hasText("Something went wrong. Try again.")).fetchSemanticsNodes().isNotEmpty() }
            rule.onNodeWithText(team.label).assertIsDisplayed()
            // Then it goes, and the words with it.
            cloud.refusal = null
            confirm(team)
            gone(team)
            rule.node(failedTag(team)).assertDoesNotExist()
        }
    }

    @Test
    fun aKeySomeoneElseRemovedLeavesTheList() {
        val cloud = Cloud(own, team)
        page(cloud) {
            cloud.keys.remove(own)
            confirm(own)
            gone(own)
            assertEquals(1, cloud.removals.size)
            rule.node(failedTag(own)).assertDoesNotExist()
            rule.onNodeWithText(team.label).assertIsDisplayed()
            // Not found though still listed: said, and it stays.
            cloud.refusal = 404 to GONE
            confirm(team)
            failed(team)
            rule.node(failedTag(team)).assertTextEquals("No such credential.")
            rule.onNodeWithText(team.label).assertIsDisplayed()
        }
    }

    @Test
    fun onlyAGeminiKeyHasRemove() {
        page(Cloud(own, ownOpenai, openai, Key("bedrock", "default", "bedrock", "AWS", "aws_keys"), Key("codex", "c1", "codex", "Work", "oauth"))) {
            rule.node(removeTag(own)).assertIsDisplayed()
            for (key in listOf(ownOpenai, openai)) {
                rule.onNodeWithText(key.label).assertExists()
                rule.node(removeTag(key)).assertDoesNotExist()
            }
            assertEquals(1, rule.onAllNodes(hasText("Remove")).fetchSemanticsNodes().size)
        }
    }

    @Test
    fun aTeamsOwnEndpointCalledGeminiIsNoGeminiKey() {
        page(Cloud(endpoint)) {
            rule.onNodeWithText(endpoint.label).assertIsDisplayed()
            rule.onNodeWithText("OpenAI-compatible").assertIsDisplayed()
            assertTrue(rule.onAllNodes(hasText("Remove")).fetchSemanticsNodes().isEmpty())
            shot("off-endpoint-called-gemini")
        }
    }

    @Test
    fun oneWhoMayNotChangeTheTeamsKeysRemovesOnlyTheirOwn() {
        page(Cloud(own, team), allowed = listOf(CloudDestination.Private)) {
            rule.node(removeTag(own)).assertIsDisplayed()
            rule.onNodeWithText(team.label).assertIsDisplayed()
            rule.node(removeTag(team)).assertDoesNotExist()
        }
    }

    @Test @Config(qualifiers = "w360dp-h640dp-xhdpi")
    fun shotsOnASmallPhoneInTheDark() = page(Cloud(team, own), dark = true) { shot("off-saved-keys-small-dark") }

    @Test @Config(qualifiers = "de-w360dp-h640dp-xhdpi")
    fun shotsOnASmallPhoneInGerman() = page(Cloud(team, own)) {
        shot("off-saved-keys-small-german")
        rule.node(removeTag(team)).performClick()
        shot("off-remove-team-asks-german", dialog = true)
    }

    private companion object {
        const val GONE = """{"error":"No such credential.","code":"not_found"}"""
    }
}
