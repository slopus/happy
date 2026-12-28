package com.slopus.happy.ui.connection

import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.isSelected
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.CloudWire
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.agent.Wire
import com.slopus.happy.connection.AccessToken
import com.slopus.happy.connection.AgentConnection
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudProvider
import com.slopus.happy.connection.FakeComputer
import com.slopus.happy.connection.FakeSignInServers
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.OAuthCredential
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.connection.jwt
import com.slopus.happy.onboarding.ComputerStepMark
import com.slopus.happy.onboarding.OnboardingGate
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connect.LocalQrScanner
import com.slopus.happy.ui.connect.QrScanner
import com.slopus.happy.ui.connect.ScanRequest
import com.slopus.happy.ui.connect.ScanResult
import com.slopus.happy.ui.gates.CloudOnboardingTags
import com.slopus.happy.ui.gates.assertNoOnboardingExit
import com.slopus.happy.ui.gates.assertNoSkip
import com.slopus.happy.ui.gates.barSkip
import com.slopus.happy.ui.gates.skipInTheBar
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.start.StartTags
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * This phone signing a computer in: the computer's code from the system,
 * any scanner; the computer's
 * name, platform and four emoji with They match and They don't match; the
 * grant asked of the cluster with the open server's token and given to the
 * computer through the relay. The real navigation stack and services, with
 * only HTTP and the server's transport replaced.
 */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ComputerFlowTest {
    @get:Rule val rule = createComposeRule()
    private val computer = FakeComputer()
    private val servers = FakeSignInServers(FakeSignInServers.happy(computer))
    private val token = jwt(tenantOrigin.value, tag = "sam")
    private val tenant = FakeAgent((AgentClient.json.parseToJsonElement(CloudWire.BOOTSTRAP.replace("\"${Wire.USER}\"", "\"sam\"")) as JsonObject), name = "Acme")
    private val orchard = FakeAgent(tenant.bootstrap, "Orchard")
    /** acme as its other member, Kim, sees it; [kimRefused]: the server answers her session as someone else's, which ends it. */
    private val asKim = FakeAgent(AgentClient.json.parseToJsonElement(tenant.bootstrap.toString().replace("\"sam\"", "\"kim\"")) as JsonObject, "Acme")
    private var kimRefused = false
    private val orchardOrigin = AgentOrigin.parse("https://orchard.happy-clusters.com")
    private val releases = CopyOnWriteArrayList<Pair<String, String>>()
    private val acme = object : Transport by tenant {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            if (path == "/v0/onboarding/desktop/cancel") {
                releases += credential to body!!.decodeToString()
                handoff("none", true)
                tenant.resources[path] = JsonObject(emptyMap())
            }
            return tenant.request(method, path, credential, body, headers, category)
        }
    }
    private val graph = AppGraph(
        ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null,
        cloudHttp = servers.http, agentTransport = { when {
            it.oauth == null -> offlineTransport
            it.publicUrl == orchardOrigin.value -> orchard
            it.oauth?.userId == "kim" && !kimRefused -> asKim
            else -> acme
        } },
    )
    private val connections get() = graph.agentConnections

    private class Camera : QrScanner {
        val codes = ArrayDeque<String>()
        override suspend fun scan(request: ScanRequest): ScanResult = codes.removeFirstOrNull()?.let(ScanResult::Scanned) ?: ScanResult.Cancelled
    }
    private val camera = Camera()

    @After fun clear() { DeepLinks.pending.value?.let(DeepLinks::consume) }

    private fun onboarding(json: String) {
        tenant.resources["/v0/onboarding"] = AgentClient.json.parseToJsonElement(json) as JsonObject
    }

    /** Sam's server `acme`, signed in on this phone and open. */
    private fun signedIn(open: Boolean = true): String {
        graph.setForeground(true)
        tenant.frames.trySend(Wire.hello("c0"))
        val kept = runBlocking {
            connections.addServer(
                tenantOrigin,
                OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "kept-refresh", "${tenantOrigin.value}/", "sam"),
                AccessToken(token, System.currentTimeMillis() + 3_600_000),
                "Acme",
            )
        }
        if (open) runBlocking { graph.openSignedIn(kept.id).await() }
        return kept.id
    }

    private fun offer() = assertTrue(DeepLinks.offer(Intent(Intent.ACTION_VIEW, Uri.parse(computer.link))))
    private fun show() = rule.setContent { CompositionLocalProvider(LocalQrScanner provides camera) { HappyApp(graph) } }
    private fun await(text: String) = rule.waitUntilAtLeastOneExists(hasText(text, substring = true), 15_000)
    private fun awaitTag(tag: String) = rule.waitUntilAtLeastOneExists(hasTestTag(tag), 15_000)
    private fun count(path: String) = servers.paths().count { it == path }

    /** Waits for [done], letting the main thread run between looks: the screens' work resumes there. */
    private fun settle(done: () -> Boolean) = rule.waitUntil(15_000) { rule.onAllNodes(isRoot()).fetchSemanticsNodes().isNotEmpty() && done() }

    /** The computer's name, platform and four emoji, the server it joins, and the two equal answers. */
    private fun assertCompare() {
        awaitTag(ComputerSignInTags.EMOJI)
        await("Sign in your computer")
        rule.onNodeWithText("Ada's MacBook").assertExists()
        rule.onNodeWithText("macOS").assertExists()
        for (glyph in computer.emoji) rule.onAllNodes(hasText(glyph)).fetchSemanticsNodes().isNotEmpty().let(::assertTrue)
        rule.onNodeWithTag(ComputerSignInTags.MATCH).assertExists()
        rule.onNodeWithTag(ComputerSignInTags.MISMATCH).assertExists()
        assertEquals(1, count(FakeSignInServers.CLAIM))
        assertEquals(0, count(FakeSignInServers.GRANTS))
    }

    /** The grant was asked with the open server's token and given to the computer with the claim's secret. */
    private fun assertDelivered() {
        settle { count(FakeSignInServers.RESULT) == 1 }
        assertEquals("Bearer $token", servers.asked.single { it.path == FakeSignInServers.GRANTS }.auth)
        val claimHash = servers.body(FakeSignInServers.CLAIM)["claimHash"]!!.jsonPrimitive.content
        val secret = servers.body(FakeSignInServers.RESULT)["claimSecret"]!!.jsonPrimitive.content
        assertEquals(com.slopus.happy.connection.hex256(secret), claimHash)
        assertEquals(FakeSignInServers.SEALED, servers.body(FakeSignInServers.RESULT)["result"]!!.jsonPrimitive.content)
        assertEquals(0, count(FakeSignInServers.CANCEL))
        assertTrue(servers.asked.single { it.path == FakeSignInServers.GRANTS }.device?.isNotBlank() == true)
        assertTrue(servers.asked.filter { it.path != FakeSignInServers.GRANTS }.all { it.device == null && it.onboarding == null })
    }

    @Test fun theOpenServerSignsTheComputerIn() {
        onboarding("""{"finished":true,"gates":[]}""")
        signedIn()
        show()
        offer()
        assertCompare()
        rule.onNodeWithTag(HeaderTags.LEFT, useUnmergedTree = true).assertExists()
        await("@acme")
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        await("Finish on your computer")
        assertDelivered()
        assertEquals(null, servers.asked.single { it.path == FakeSignInServers.GRANTS }.onboarding)
        rule.onNodeWithTag(ComputerSignInTags.DONE).performClick()
        settle { rule.onAllNodes(hasTestTag(ComputerSignInTags.DONE)).fetchSemanticsNodes().isEmpty() }
        assertEquals(0, count(FakeSignInServers.CANCEL))
    }

    private lateinit var secondId: String
    private val secondToken = jwt(tenantOrigin.value, tag = "kim")
    private val orchardToken = jwt(orchardOrigin.value, tag = "sam")

    /**
     * acme open and orchard signed in to but not open, as a server is while its onboarding chat goes on; the Happy
     * Cloud account signed in, its list naming [chats] as the servers whose chat is open (null: the list isn't read).
     * [elsewhere]: orchard isn't signed in to on this phone. [opens]: the server open instead of acme, null: none.
     */
    private fun settingUp(chats: List<String>?, elsewhere: Boolean = false, second: String? = null, people: String = "", opens: String? = "acme") {
        onboarding("""{"finished":true,"gates":[]}""")
        for (other in listOf(orchard, asKim)) other.resources["/v0/onboarding"] = tenant.resources["/v0/onboarding"]!!
        asKim.frames.trySend(Wire.hello("c0"))
        signedIn(open = opens == "acme")
        // acme again, as the member [second]; [people] are the names kept with that connection.
        if (second != null) runBlocking {
            val id = connections.addServer(tenantOrigin,
                OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "$second-refresh", "${tenantOrigin.value}/", second),
                AccessToken(secondToken, System.currentTimeMillis() + 3_600_000), "Acme").id
            secondId = id
            graph.agentSessions.keptFile(id, "users.json")!!.apply { parentFile!!.mkdirs() }.writeText("{\"users\":[$people]}")
        }
        orchard.frames.trySend(Wire.hello("c0"))
        if (!elsewhere) runBlocking {
            connections.addServer(orchardOrigin,
                OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token", "orchard-refresh", "${orchardOrigin.value}/", "sam"),
                AccessToken(orchardToken, System.currentTimeMillis() + 3_600_000), "Orchard").let { if (opens == "orchard") graph.openSignedIn(it.id).await() }
        }
        fun server(name: String, origin: String) = """{"id":"$name","name":"$name","url":"$origin","onboarding_chat_open":${name in chats.orEmpty()}}"""
        val happy = FakeSignInServers.happy(computer)
        servers.answer = { path, auth ->
            when (path) {
                "/token" -> Triple(200, """{"id_token":"${jwt("happy", tag = "id1")}","expires_in":300}""", null)
                "/v1/session" -> Triple(200, """{"access_token":"${jwt(HappyCloud.api!!.value, tag = "a1")}","refresh_token":"r1","expires_in":3600}""", null)
                "/v1/me" -> Triple(200, """{"account":{"id":"sam","name":"Sam","email":"sam@example.com"}}""", null)
                "/v1/servers" -> if (chats == null) Triple(500, "{}", null)
                    else Triple(200, """{"servers":[${server("acme", tenantOrigin.value)},${server("orchard", orchardOrigin.value)}]}""", null)
                else -> happy(path, auth)
            }
        }
        val account = graph.cloudAccount!!
        val state = account.browserUrl(CloudProvider.GitHub).toHttpUrl().queryParameter("state")
        graph.oauthCallback("happy://oauth/callback?code=c1&state=$state")
        runBlocking { withTimeout(5_000) { account.state.first { it == CloudAccountState.SignedIn } } }
        show()
        offer()
        if (opens != null) awaitTag(ComputerSignInTags.EMOJI)
    }

    @Test
    fun signingOutOneHappyAccountRemovesOnlyItsServersAndLeavesTheQrSessionOpen() = runBlocking {
        val qr = signedIn()
        val account = graph.cloudAccount!!
        withTimeout(5_000) { account.ready.first { it } }
        suspend fun login(member: String) {
            servers.answer = { path, _ ->
                when (path) {
                    "/v2/auth/password" -> Triple(200, """{"id_token":"${jwt("happy", tag = member)}"}""", null)
                    "/v1/session" -> Triple(200, """{"access_token":"${jwt(HappyCloud.api!!.value, tag = member)}","refresh_token":"refresh-$member","expires_in":3600}""", null)
                    "/v1/me" -> Triple(200, """{"account":{"id":"$member"}}""", null)
                    else -> Triple(204, "", null)
                }
            }
            account.signInWithPassword(member, "test")
            assertEquals(member, account.selected?.id)
        }
        suspend fun attach(origin: AgentOrigin, server: String): String {
            val membership = checkNotNull(account.membership(server))
            val user = membership.accountId
            val credentials = OAuthCredential("happy-accounts", CloudAccount.CLIENT_ID, "${HappyCloud.api!!.value}/token",
                "$server-$user", "${origin.value}/", user, membership)
            return connections.addServer(origin, credentials, AccessToken(jwt(origin.value, tag = user), null), server).id
        }
        login("sam")
        val first = attach(tenantOrigin, "acme")
        val second = attach(orchardOrigin, "orchard")
        account.leavePicker()
        login("kim")
        val other = attach(tenantOrigin, "acme")
        assertEquals(4, connections.accounts.value.size)
        graph.signOutCloud("sam").await()
        assertEquals(qr, graph.openAgentId.value)
        assertEquals("kim", account.selected?.id)
        assertEquals(listOf("kim"), account.profiles.value.map { it.me.id })
        assertEquals(setOf(qr, other), connections.accounts.value.map { it.id }.toSet())
        assertEquals("acme-kim", connections.credentials(other)?.oauth?.refreshToken)
        assertEquals("kept-refresh", connections.credentials(qr)?.oauth?.refreshToken)
        assertEquals(null, connections.credentials(first))
        assertEquals(null, connections.credentials(second))
        withTimeout(5_000) { while (count("/revoke") < 3) kotlinx.coroutines.delay(5) }
        assertEquals(3, count("/revoke"))
    }

    private fun grantedTo(token: String) {
        settle { count(FakeSignInServers.RESULT) == 1 }
        assertEquals("Bearer $token", servers.asked.single { it.path == FakeSignInServers.GRANTS }.auth)
        await("Finish on your computer")
    }

    /** Scanned outside the chat, with another server open: the one being set up, as the chat's own card asks for it. */
    @Test fun aScanOutsideTheChatGoesToTheServerBeingSetUpNotTheOpenOne() {
        settingUp(listOf("orchard"))
        rule.onNodeWithText("It will be signed in to New server as you.").assertExists()
        shot("computer-sign-in-new-server")
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        grantedTo(orchardToken)
        assertEquals("pair", servers.asked.single { it.path == FakeSignInServers.GRANTS }.onboarding)
    }

    @Test fun withNoChatOpenItIsTheOpenServers() {
        settingUp(emptyList())
        rule.onNodeWithText("It will be signed in to @acme as you.").assertExists()
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        grantedTo(token)
        assertEquals(null, servers.asked.single { it.path == FakeSignInServers.GRANTS }.onboarding)
    }

    /** For review, only where `HAPPY_SHOTS_DIR` is set. */
    private fun shot(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        rule.waitForIdle()
        val image = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap()
        File(dir.apply { mkdirs() }, "android-$name.png").outputStream().use { image.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    /** No server is assumed: They match does nothing until one is picked. */
    private fun mustPick(line: String) {
        rule.onNodeWithText(line).assertExists()
        rule.onNodeWithTag(ComputerSignInTags.MATCH).assertIsNotEnabled()
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        rule.waitForIdle()
        assertEquals(0, count(FakeSignInServers.GRANTS))
    }

    private fun picks(orchard: String) {
        rule.onNodeWithTag(ComputerSignInTags.SERVER).performClick()
        await(orchard)
        rule.onNodeWithText(orchard).performClick()
        await("It will be signed in to $orchard as you.")
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        grantedTo(orchardToken)
    }

    @Test fun withTwoChatsOpenThePersonPicks() {
        settingUp(listOf("acme", "orchard"))
        mustPick("Choose which server to sign it in to")
        shot("computer-sign-in-choose-server")
        picks("New server · @orchard")
    }

    /** The list unread (no session, offline): the open server, named, needing no choice. */
    @Test fun withTheListUnreadItIsTheOpenServers() {
        settingUp(null)
        rule.onNodeWithText("It will be signed in to @acme as you.").assertExists()
        shot("computer-sign-in-open-server")
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        grantedTo(token)
    }

    @Test fun withTheListUnreadThePersonMayStillPickAnother() {
        settingUp(null)
        picks("@orchard")
    }

    /** The server menu's ticked row; the drawer behind has a selected tab of its own. */
    private val ticked = isSelected() and hasText("@", substring = true)
    private val sam = "{\"id\":\"sam\",\"name\":\"Sam Lee\"}"
    private val kim = "{\"id\":\"kim\",\"name\":\"Kim Ito\"}"

    /** Two members' sign-ins to one server: each says whose it is, one is ticked, and the one picked is the one granted with. */
    @Test fun twoAccountsOnOneServerAreToldApart() {
        settingUp(null, second = "kim", people = "$sam,$kim")
        await("It will be signed in to @acme · Sam Lee as you.")
        rule.onNodeWithTag(ComputerSignInTags.SERVER).performClick()
        await("@acme · Kim Ito")
        rule.onNodeWithText("@orchard").assertExists()
        rule.onAllNodes(ticked).assertCountEquals(1)
        rule.onNode(ticked).assertTextContains("@acme · Sam Lee")
        rule.onNodeWithText("@acme · Kim Ito").performClick()
        await("It will be signed in to @acme · Kim Ito as you.")
        shot("computer-sign-in-two-accounts")
        rule.onNodeWithTag(ComputerSignInTags.SERVER).performClick()
        rule.waitUntilExactlyOneExists(ticked, 15_000)
        rule.onNode(ticked).assertTextContains("@acme · Kim Ito").performClick()
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        grantedTo(secondToken)
    }

    private val openFirst = "Open the account you want first, then scan again."

    /** Two accounts here read "@acme"[whose]: only the open one is offered, and said to be it. */
    private fun onlyTheOpenOne(whose: String) {
        await("It will be signed in to @acme$whose (open account) as you.")
        rule.onNodeWithTag(ComputerSignInTags.SERVER).performClick()
        await("@orchard")
        rule.onAllNodes(hasText("@acme", substring = true) and !hasText("It will be", substring = true)).assertCountEquals(1)
        rule.onNode(ticked).assertTextContains("@acme$whose (open account)").performClick()
        rule.onNodeWithText(openFirst).assertDoesNotExist()
    }

    @Test fun ofTwoAccountsOfOneNameOnlyTheOpenOneIsOffered() {
        settingUp(null, second = "kim", people = "$sam,${kim.replace("Kim Ito", "Sam Lee")}")
        onlyTheOpenOne(" · Sam Lee")
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        grantedTo(token)
    }

    @Test fun ofTwoAccountsWithNoNamesKeptOnlyTheOpenOneIsOffered() {
        settingUp(null, second = "kim")
        onlyTheOpenOne("")
        shot("computer-sign-in-open-account")
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        grantedTo(token)
    }

    /** Setup chats going on, on a server with two accounts that read the same: the same rule. */
    @Test fun withTwoChatsOpenOnlyTheOpenAccountOfTheSameNameIsOffered() {
        settingUp(listOf("acme", "orchard"), second = "kim")
        mustPick("Choose which server to sign it in to")
        rule.onNodeWithTag(ComputerSignInTags.SERVER).performClick()
        await("New server · @orchard")
        rule.onAllNodes(hasText("New server · @acme", substring = true)).assertCountEquals(1)
        rule.onNodeWithText("New server · @acme (open account)").performClick()
        await("It will be signed in to New server · @acme (open account) as you.")
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        grantedTo(token)
    }

    /** Neither open: neither can be picked; the one then opened from home's account menu is, once scanned for again. */
    @Test fun ofTwoAccountsOfOneNameNeitherOpenNoneIsOfferedUntilOneIsOpened() {
        settingUp(listOf("acme"), second = "kim", opens = "orchard")
        mustPick(openFirst)
        shot("computer-sign-in-open-first")
        rule.onNodeWithTag(ComputerSignInTags.SERVER).performClick()
        await("@orchard")
        rule.onNode(hasText("New server") and hasText(openFirst)).assertIsNotEnabled()
        shot("computer-sign-in-open-first-menu")
        rule.onNodeWithText("@orchard").performClick()
        await("It will be signed in to @orchard as you.")
        rule.onNodeWithTag(ComputerSignInTags.MISMATCH).performClick()
        settle { count(FakeSignInServers.CANCEL) == 1 }
        rule.waitUntilAtLeastOneExists(home, 15_000)
        rule.onAllNodes(home, useUnmergedTree = true)[0].performClick()
        awaitTag(AccountMenuTags.entry(secondId))
        rule.onNodeWithTag(AccountMenuTags.entry(secondId)).performClick()
        settle { graph.openAgentId.value == secondId && (graph.openAccount.value as? com.slopus.happy.OpenAccount.Agent)?.id == secondId }
        offer()
        await("It will be signed in to New server (open account) as you.")
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        grantedTo(secondToken)
    }
    private val home = hasTestTag(AccountMenuTags.BUTTON)

    /** The server the only one here, nothing open: said before the code is claimed, so it stays good to scan again. */
    @Test fun withNothingOpenTheOnlyServersAccountsOfOneNameAskToOpenOne() {
        settingUp(null, elsewhere = true, second = "kim", opens = null)
        await(openFirst)
        assertEquals(0, count(FakeSignInServers.CLAIM))
        rule.onNodeWithTag(ComputerSignInTags.DONE).performClick()
        settle { rule.onAllNodes(hasTestTag(ComputerSignInTags.DONE)).fetchSemanticsNodes().isEmpty() }
        // As Your servers opens the member who signs in there.
        assertTrue(runBlocking { graph.openSignedIn(secondId).await() })
        offer()
        await("It will be signed in to @acme (open account) as you.")
        assertEquals(1, count(FakeSignInServers.CLAIM))
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        grantedTo(secondToken)
    }

    /** The open one signed out: the other isn't left looking like it. */
    @Test fun theOpenAccountsSignInOverTheOtherOfTheSameNameIsNotOfferedInItsPlace() {
        kimRefused = true
        settingUp(null, elsewhere = true, second = "kim", opens = null)
        await(openFirst)
        rule.onNodeWithTag(ComputerSignInTags.DONE).performClick()
        runBlocking { graph.openSignedIn(secondId).await() }
        settle { connections.accounts.value.first { it.id == secondId }.signInRequired }
        offer()
        await(openFirst)
        rule.onNodeWithTag(ComputerSignInTags.MATCH).assertDoesNotExist()
        assertEquals(0, count(FakeSignInServers.CLAIM))
    }

    @Test fun onlyTheOpenOfSignInsThatStillReadTheSameIsOffered() {
        fun offers(open: String?, vararg named: Pair<String, String>) = signInOffers(named.toList(), open).run { offered to openOne }
        assertEquals(setOf("a", "b") to null, offers("a", "a" to "@x", "b" to "@y"))
        assertEquals(setOf("a", "c") to "a", offers("a", "a" to "@x", "b" to "@x", "c" to "@y"))
        assertEquals(setOf("c") to null, offers("c", "a" to "@x", "b" to "@x", "c" to "@y"))
        assertEquals(emptySet<String>() to null, offers(null, "a" to "@x", "b" to "@x"))
        assertEquals("a pair on each of two servers", setOf("a") to "a", offers("a", "a" to "@x", "b" to "@x", "c" to "@y", "d" to "@y"))
    }

    @Test fun onlySignInsThatReadTheSameSayMore() {
        fun names(vararg each: SignInName) = signInNames(each.toList())
        val x = "https://x.test"
        val y = "https://y.test"
        assertEquals(listOf("@x", "@y"), names(SignInName("@x", x, "Sam"), SignInName("@y", y, "Kim")))
        assertEquals(listOf("Acme · x.test", "Acme · y.test"), names(SignInName("Acme", x, "Sam"), SignInName("Acme", y, "Sam")))
        assertEquals(listOf("@x · Sam", "@x · Kim"), names(SignInName("@x", x, "Sam"), SignInName("@x", x, "Kim")))
        assertEquals(listOf("Acme · x.test · Sam", "Acme · x.test · Kim", "Acme · y.test"),
            names(SignInName("Acme", x, "Sam"), SignInName("Acme", x, "Kim"), SignInName("Acme", y, "Sam")))
        assertEquals("no name kept: nothing to say", listOf("@x · Sam", "@x"), names(SignInName("@x", x, "Sam"), SignInName("@x", x, null)))
    }

    @Test fun aServerBeingSetUpButNotSignedInToHereIsSaidToBeMissing() {
        settingUp(listOf("orchard"), elsewhere = true)
        mustPick("Your new server isn’t listed. Scan from its chat, or choose another.")
        shot("computer-sign-in-unlisted-server")
        rule.onNodeWithTag(ComputerSignInTags.SERVER).performClick()
        await("@acme")
        rule.onNodeWithText("@acme").performClick()
        await("It will be signed in to @acme as you.")
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        grantedTo(token)
    }

    @Test fun theServerIsTheOneBeingSetUpOrThePersonsPick() {
        fun kept(name: String) = AgentConnection(id = name, name = name, addedAt = 0, server = "https://$name.test")
        val core = kept("core")
        val new = kept("new")
        assertEquals("new", computerServerId(listOf(core, new), "core", listOf("https://new.test")))
        assertEquals("core", computerServerId(listOf(core, new), "core", emptyList()))
        assertEquals("core", computerServerId(listOf(core), "core", null))
        assertEquals("core", computerServerId(listOf(core, new), "core", null))
        assertEquals(null, computerServerId(listOf(core), "core", listOf("https://new.test")))
        assertEquals(null, computerServerId(listOf(core, new), "core", listOf("https://new.test", "https://core.test")))
        assertEquals(null, computerServerId(listOf(core), null, emptyList()))
    }

    @Test fun theyDontMatchCancelsAndGrantsNothing() {
        onboarding("""{"finished":true,"gates":[]}""")
        signedIn()
        show()
        offer()
        assertCompare()
        rule.onNodeWithTag(ComputerSignInTags.MISMATCH).performClick()
        settle { count(FakeSignInServers.CANCEL) == 1 }
        assertEquals(computer.id, servers.body(FakeSignInServers.CANCEL)["id"]!!.jsonPrimitive.content)
        settle { rule.onAllNodes(hasTestTag(ComputerSignInTags.EMOJI)).fetchSemanticsNodes().isEmpty() }
        assertEquals(0, count(FakeSignInServers.GRANTS))
        assertEquals(0, count(FakeSignInServers.RESULT))
    }

    /** Nothing signed in to sign the computer in to: said at once, and the code isn't claimed. */
    @Test fun noServerSaysSo() {
        show()
        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.SCAN), 15_000)
        camera.codes += computer.link
        rule.onNodeWithTag(StartTags.SCAN).performClick()
        await("Sign in to a Happy Cloud server on this phone first")
        assertTrue(servers.asked.isEmpty())
    }

    /** A phone signed in by another device can't sign others in: said in those words, and the computer is let go. */
    @Test fun anIneligiblePhoneSaysWhy() {
        onboarding("""{"finished":true,"gates":[]}""")
        servers.answer = { path, auth ->
            if (path == FakeSignInServers.GRANTS) Triple(403, """{"code":"ineligible","error":"x"}""", null) else FakeSignInServers.happy(computer)(path, auth)
        }
        signedIn()
        show()
        offer()
        assertCompare()
        rule.onNodeWithTag(ComputerSignInTags.MATCH).performClick()
        await("This phone was signed in from another device, so it can't sign in other devices.")
        settle { count(FakeSignInServers.CANCEL) == 1 }
        assertEquals(0, count(FakeSignInServers.RESULT))
    }
}
