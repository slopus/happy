package com.slopus.happy.ui.connection

import android.os.Looper
import androidx.compose.material3.Text
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.rememberNavController
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.AgentOrigin
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudInvite
import com.slopus.happy.connection.CloudProvider
import com.slopus.happy.connection.EmailSignIn
import com.slopus.happy.connection.GoogleCredential
import com.slopus.happy.connection.ServerAuthClient
import com.slopus.happy.connection.jwt
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.ServerRoute
import com.slopus.happy.ui.connect.DeepLink
import com.slopus.happy.ui.connect.DeepLinkEffect
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.connect.parseDeepLink
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.runBlocking
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger

/**
 * The consent a press on "Sign in to join" gives (contract v2 §2), end to
 * end: the real account ([CloudAccount]) against a fake accounts service
 * and API, the invite screen's own holder and flow, and a real back stack.
 * Nothing here tells the flow what happened: each case does what the
 * person, a provider or a link does (a press, Back, the browser coming
 * back, a code checked, a second link) and reads what the API was asked.
 *
 * The consent is for one invite and for a sign-in begun in the step that
 * press opened. It ends the moment that step is left, before a frame of
 * the way back is drawn.
 */
@RunWith(AndroidJUnit4::class)
class CloudInviteConsentTest {
    @get:Rule
    val rule = createComposeRule()

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val certificate = HeldCertificate.Builder().commonName("localhost").addSubjectAlternativeName("localhost").build()
    private fun mock() = MockWebServer().apply {
        useHttps(HandshakeCertificates.Builder().heldCertificate(certificate).build().sslSocketFactory())
        protocols = listOf(Protocol.HTTP_1_1)
        start()
    }
    private val accounts = mock()
    private val api = mock()
    private val roots = HandshakeCertificates.Builder().addTrustedCertificate(certificate.certificate).build()
    private val http = OkHttpClient.Builder().sslSocketFactory(roots.sslSocketFactory(), roots.trustManager).build()
    private val apiOrigin = AgentOrigin.parse("https://localhost:${api.port}")
    private val account = CloudAccount(scope, AgentOrigin.parse("https://localhost:${accounts.port}"), apiOrigin, ServerAuthClient(http), http)

    private val first = CloudInvite("AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde")
    private val second = CloudInvite("ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210_-zyxwv")

    /** What the API was asked, in order: `preview AbCd`, `session 1` (the first account to sign in), `accept AbCd as account1`. */
    private val asked = CopyOnWriteArrayList<String>()
    private val sessions = AtomicInteger()
    /** Set: the accounts service holds every answer (a sign-in's exchange, a code's check) until it opens. */
    @Volatile private var hold: CountDownLatch? = null
    /** Set: the API holds its answer to an accept until it opens. */
    @Volatile private var holdAccept: CountDownLatch? = null

    private fun json(body: String, code: Int = 200) = MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(body).build()
    private fun token(request: RecordedRequest) = Regex("\"token\":\"(....)").find(request.body?.utf8().orEmpty())?.groupValues?.get(1)
    private fun who(request: RecordedRequest): String {
        val bearer = request.headers["Authorization"].orEmpty().removePrefix("Bearer ")
        val claims = String(java.util.Base64.getUrlDecoder().decode(bearer.split('.').getOrNull(1).orEmpty()))
        return Regex("\"sub\":\"([^\"]+)\"").find(claims)?.groupValues?.get(1) ?: "nobody"
    }

    init {
        accounts.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                hold?.await(20, TimeUnit.SECONDS)
                return when (request.target) {
                    "/token", "/v2/auth/email/verify", "/v2/auth/native" -> json("""{"id_token":"${jwt("happy", tag = "id")}","expires_in":300}""")
                    else -> json("{}", 404)
                }
            }
        }
        api.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse = when (request.target) {
                "/v1/invites/preview" -> {
                    asked += "preview ${token(request)}"
                    json("""{"server":{"name":"acme","displayName":"Acme","image":null},"inviter":null,"roleName":"Member","expiresAt":"2026-12-05T10:00:00Z"}""")
                }
                "/v1/session" -> {
                    val n = sessions.incrementAndGet()
                    asked += "session $n"
                    json("""{"access_token":"${jwt("${apiOrigin.value}/", tag = "account$n")}","refresh_token":"r$n","expires_in":3600}""")
                }
                "/v1/invites/accept" -> {
                    asked += "accept ${token(request)} as ${who(request)}"
                    holdAccept?.await(20, TimeUnit.SECONDS)
                    json("""{"server":{"id":"s1","name":"acme","url":"https://acme.happy.computer/"}}""")
                }
                else -> json("{}", if (request.target == "/revoke") 200 else 404)
            }
        }
    }

    private lateinit var nav: NavHostController
    private var holder: CloudInviteHolder? = null
    private val flow get() = holder!!.flow!!

    @After
    fun tearDown() {
        hold?.countDown()
        holdAccept?.countDown()
        scope.cancel()
        accounts.close()
        api.close()
        DeepLinks.pending.value?.let(DeepLinks::consume)
        CloudInvites.take()
        CloudInvites.screen = null
    }

    /** The app's screens that matter here: the invite's, with its own holder, and the sign-in step, which closes itself on a sign-in as the app's does. */
    private fun app() {
        rule.setContent {
            nav = rememberNavController()
            NavHost(nav, startDestination = HomeRoute) {
                composable<HomeRoute> { Text("home") }
                composable<ServerRoute> { Text("another screen") }
                composable<CloudInviteRoute> { entry ->
                    holder = rememberCloudInviteHolder(account, nav, entry)
                    Text("invite")
                }
                composable<CloudRoute> {
                    // Cloud, in CloudConnect.kt: signed in over an invite, back to its Join screen.
                    val state by account.state.collectAsState()
                    LaunchedEffect(state) {
                        if (state == CloudAccountState.SignedIn) nav.popBackStack<CloudInviteRoute>(inclusive = false)
                    }
                    Text("sign in")
                }
                composable<CloudEmailRoute> { Text("email") }
                composable<CloudEmailCodeRoute> { Text("code") }
            }
            // The app's root: links from outside, and the back stack told to the invite screen as it changes.
            DeepLinkEffect(nav, signedIn = true, cloudInvites = true, onCloudServers = { nav.openCloudServers(account) })
        }
        rule.waitForIdle()
    }

    private fun stack() = nav.currentBackStack.value.mapNotNull { it.destination.route?.substringAfterLast('.') }

    private fun settle() {
        shadowOf(Looper.getMainLooper()).idle()
        rule.waitForIdle()
    }

    /** Lets the app run until [condition], frames and all. */
    private fun await(what: String, condition: () -> Boolean) {
        val until = System.nanoTime() + 20_000_000_000
        while (true) {
            settle()
            if (condition()) return
            if (System.nanoTime() > until) fail("timed out waiting for: $what; asked $asked, at ${nav.currentBackStackEntry?.destination?.route}")
            Thread.sleep(10)
        }
    }

    /** Holds the main thread, so no frame is drawn and nothing posted to it runs, until [condition]: what lands meanwhile lands before any of that. */
    private fun freeze(what: String, condition: () -> Boolean) {
        val until = System.nanoTime() + 20_000_000_000
        while (!condition()) {
            if (System.nanoTime() > until) fail("timed out frozen, waiting for: $what")
            Thread.sleep(5)
        }
    }

    /** Time enough for a request wrongly sent to arrive. */
    private fun assertNothingMoreAsked(expected: List<String>) {
        repeat(30) {
            settle()
            Thread.sleep(10)
        }
        assertEquals(expected, asked.toList())
    }

    private inline fun <reified T : Any> assertAt() {
        settle()
        assertTrue("at ${T::class.simpleName}, not ${nav.currentBackStackEntry?.destination?.route}", nav.currentBackStackEntry?.destination?.hasRoute<T>() == true)
    }

    /** A link opens its invite, and the offer is read. */
    private fun open(invite: CloudInvite) {
        DeepLinks.offer(DeepLink.CloudServerInvite(invite))
        await("the offer") { holder?.flow?.step is CloudInviteStep.Ready }
        assertAt<CloudInviteRoute>()
    }

    /** The screen's primary button, as [CloudInviteEntry] wires it. */
    private fun pressJoin() = rule.runOnUiThread { flow.join { nav.navigate(CloudRoute) { launchSingleTop = true } } }

    /** A provider's button in the sign-in step: its page, open in the browser. */
    private fun openProvider(provider: CloudProvider = CloudProvider.GitHub): String = account.browserUrl(provider)

    /** The browser comes back with the redirect, as the Auth Tab's result or the `happy://oauth/callback` link deliver it. */
    private fun comeBack(page: String) = account.callback("happy://oauth/callback?code=c1&state=${page.toHttpUrl().queryParameter("state")}")

    private val offered get() = (flow.step as? CloudInviteStep.Ready)?.takeIf { !it.joining && it.failure == null } != null

    /**
     * `happy://cloud/servers`, from the web join page: Happy Cloud, as the
     * account menu's Connect opens it. Signed out, that is its sign-in,
     * and signing in there stays there, on the account's servers. It is
     * always a screen made then, the only one of its kind on the stack,
     * whatever was open: the list it shows is loaded now.
     */
    @Test
    fun theServersLinkOpensHappyCloudSignedOutOrIn() {
        app()
        DeepLinks.offer(parseDeepLink("happy://cloud/servers?from=join#anything")!!)
        assertAt<CloudRoute>()
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertEquals("signed out: the sign-in", null, account.signIn.value)
        assertEquals(null, DeepLinks.pending.value)

        comeBack(openProvider())
        await("signed in") { account.state.value == CloudAccountState.SignedIn }
        assertAt<CloudRoute>()

        // Signed in, with something opened over the servers since.
        val earlier = nav.currentBackStackEntry!!.id
        rule.runOnUiThread { nav.navigate(CloudEmailRoute) }
        assertAt<CloudEmailRoute>()
        DeepLinks.offer(parseDeepLink("happy://cloud/servers")!!)
        assertAt<CloudRoute>()
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertTrue("a screen made now, which loads its list now", nav.currentBackStackEntry!!.id != earlier)
        assertEquals("still signed in", CloudAccountState.SignedIn, account.state.value)

        // The servers already on top: made anew all the same.
        val top = nav.currentBackStackEntry!!.id
        DeepLinks.offer(parseDeepLink("HAPPY://Cloud/servers")!!)
        assertAt<CloudRoute>()
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertTrue(nav.currentBackStackEntry!!.id != top)
        assertNothingMoreAsked(listOf("session 1"))
    }

    /**
     * The servers link while an invite waits on its sign-in: the invite's
     * screen goes with its sign-in step, and its consent with it, there
     * and then. The sign-in begun for it lands on the servers and accepts
     * nothing.
     */
    @Test
    fun theServersLinkLeavesAnInviteAndItsConsent() {
        app()
        open(first)
        pressJoin()
        assertAt<CloudRoute>()
        val page = openProvider()
        DeepLinks.offer(parseDeepLink("happy://cloud/servers")!!)
        assertAt<CloudRoute>()
        assertEquals(listOf("HomeRoute", "CloudRoute"), stack())
        assertTrue("the invite ended with its screen", holder!!.closed)
        comeBack(page)
        await("signed in") { account.state.value == CloudAccountState.SignedIn }
        assertAt<CloudRoute>()
        assertNothingMoreAsked(listOf("preview AbCd", "session 1"))
    }

    @Test
    fun theSignInBegunFromTheInviteAcceptsIt() {
        app()
        open(first)
        assertEquals(listOf("preview AbCd"), asked.toList())
        pressJoin()
        assertAt<CloudRoute>()
        comeBack(openProvider())
        await("joined") { flow.step is CloudInviteStep.Joined }
        assertEquals(listOf("preview AbCd", "session 1", "accept AbCd as account1"), asked.toList())
        assertEquals(account.signIn.value, (flow.step as CloudInviteStep.Joined).signIn)
        // The step closed itself.
        assertAt<CloudInviteRoute>()
        assertNothingMoreAsked(listOf("preview AbCd", "session 1", "accept AbCd as account1"))
    }

    /**
     * Back out of the sign-in step while its sign-in is still out, and it
     * lands before a single frame of the way back: the consent ended with
     * the step, so nothing is accepted. Signed in now, Join is the
     * person's to press.
     */
    @Test
    fun backOutOfTheStepEndsTheConsentBeforeItsSignInLands() {
        app()
        open(first)
        pressJoin()
        assertAt<CloudRoute>()
        val gate = CountDownLatch(1).also { hold = it }
        comeBack(openProvider())
        await("the exchange is out") { account.state.value == CloudAccountState.Finishing }
        rule.runOnUiThread {
            nav.popBackStack()
            gate.countDown()
            freeze("the sign-in lands") { account.state.value == CloudAccountState.SignedIn }
        }
        assertAt<CloudInviteRoute>()
        assertTrue("the offer, nothing joining: ${flow.step}", offered)
        assertNothingMoreAsked(listOf("preview AbCd", "session 1"))

        rule.runOnUiThread { flow.join { error("signed in: no sign-in to ask for") } }
        await("joined") { flow.step is CloudInviteStep.Joined }
        assertEquals(listOf("preview AbCd", "session 1", "accept AbCd as account1"), asked.toList())
    }

    /** The same with the browser itself coming back late, after the step was left (a Custom Tab's redirect arrives as a link whatever is on screen). */
    @Test
    fun theBrowserComingBackAfterTheStepWasLeftAcceptsNothing() {
        app()
        open(first)
        pressJoin()
        assertAt<CloudRoute>()
        val page = openProvider()
        rule.runOnUiThread {
            nav.popBackStack()
            comeBack(page)
            freeze("the sign-in lands") { account.state.value == CloudAccountState.SignedIn }
        }
        assertAt<CloudInviteRoute>()
        assertTrue("the offer, nothing joining: ${flow.step}", offered)
        assertNothingMoreAsked(listOf("preview AbCd", "session 1"))
    }

    /**
     * A sign-in begun elsewhere in the app, before the press, is not the
     * one consented to: finishing while the invite waits, it accepts
     * nothing. The step closes on it, as on any sign-in, and the invite
     * offers Join to whoever that is.
     */
    @Test
    fun aSignInBegunElsewhereBeforeThePressAcceptsNothing() {
        app()
        // The account's sign-in page, opened from the app's own way in and left open in the browser.
        val elsewhere = openProvider(CloudProvider.Apple)
        open(first)
        pressJoin()
        assertAt<CloudRoute>()
        comeBack(elsewhere)
        await("signed in") { account.state.value == CloudAccountState.SignedIn }
        assertAt<CloudInviteRoute>()
        assertTrue("the offer, nothing joining: ${flow.step}", offered)
        assertNothingMoreAsked(listOf("preview AbCd", "session 1"))

        rule.runOnUiThread { flow.join { error("signed in: no sign-in to ask for") } }
        await("joined") { flow.step is CloudInviteStep.Joined }
        assertEquals("accept AbCd as account1", asked.last())
    }

    /**
     * Staying in the step and trying another way after one was cancelled
     * is still the sign-in consented to: Google's sheet closed, a browser
     * page abandoned, then a code by email, which signs in and is
     * accepted for, once.
     */
    @Test
    fun anotherProviderAfterCancelledOnesIsStillTheSameConsent() {
        app()
        open(first)
        pressJoin()
        assertAt<CloudRoute>()
        // Google's sheet, closed.
        assertTrue(runBlocking { account.signInWithGoogle { GoogleCredential.Cancelled } })
        assertEquals(CloudAccountState.SignedOut(), account.state.value)
        // A provider's page, opened and closed without signing in: nothing comes back.
        openProvider(CloudProvider.Apple)
        // Continue with email: the address, then its code.
        rule.runOnUiThread {
            nav.navigate(CloudEmailRoute)
            nav.navigate(CloudEmailCodeRoute("ada@example.com"))
        }
        assertAt<CloudEmailCodeRoute>()
        assertNothingMoreAsked(listOf("preview AbCd"))
        assertEquals(EmailSignIn.SignedIn, runBlocking { account.verifyEmail("ada@example.com", "123456") })
        // The code step, signed in: back to Happy Cloud, which goes back to the invite.
        rule.runOnUiThread { nav.popBackStack(CloudRoute, inclusive = false) }
        await("joined") { flow.step is CloudInviteStep.Joined }
        assertAt<CloudInviteRoute>()
        assertNothingMoreAsked(listOf("preview AbCd", "session 1", "accept AbCd as account1"))
    }

    /** A second link takes the screen at once: the first invite's consent goes with it, and its sign-in, landing after, accepts neither. */
    @Test
    fun aSecondLinkEndsTheFirstInvitesConsent() {
        app()
        open(first)
        val screen = nav.currentBackStackEntry!!.id
        pressJoin()
        assertAt<CloudRoute>()
        val gate = CountDownLatch(1).also { hold = it }
        comeBack(openProvider())
        await("the exchange is out") { account.state.value == CloudAccountState.Finishing }
        val replaced = flow

        DeepLinks.offer(DeepLink.CloudServerInvite(second))
        await("the second invite's offer") { holder!!.flow !== replaced && offered }
        assertAt<CloudInviteRoute>()
        assertEquals("the same screen", screen, nav.currentBackStackEntry!!.id)
        gate.countDown()
        await("signed in") { account.state.value == CloudAccountState.SignedIn }
        assertTrue("the second's offer, nothing joining: ${flow.step}", offered)
        assertNothingMoreAsked(listOf("preview AbCd", "preview ZyXw", "session 1"))

        // The second is joined by its own press, and it is the second that is accepted.
        rule.runOnUiThread { flow.join { error("signed in: no sign-in to ask for") } }
        await("joined") { flow.step is CloudInviteStep.Joined }
        assertEquals("accept ZyXw as account1", asked.last())
    }

    /** The invite closed from under its sign-in step (a link home, the back stack cleared): nothing of it is left to accept. */
    @Test
    fun closingTheInviteEndsItsConsent() {
        app()
        open(first)
        pressJoin()
        assertAt<CloudRoute>()
        val page = openProvider()
        val closed = flow
        rule.runOnUiThread {
            nav.popBackStack(HomeRoute, inclusive = false)
            assertTrue("ended as it left the back stack, not when its screen is finally let go", holder!!.closed)
            comeBack(page)
            freeze("the sign-in lands") { account.state.value == CloudAccountState.SignedIn }
        }
        assertAt<HomeRoute>()
        assertNothingMoreAsked(listOf("preview AbCd", "session 1"))
        assertTrue("left as it was shown: ${closed.step}", closed.step is CloudInviteStep.Ready)
    }

    /**
     * A result that arrives for an invite no longer on screen does nothing
     * the person can see (contract v2 §3): an accept out when a second
     * link took the screen answers into nothing, and the second invite is
     * where it was, still the person's to join; the same when the screen
     * was closed. Nothing signs the account out.
     */
    @Test
    fun aResultForAnInviteNoLongerOnScreenDoesNothing() {
        app()
        comeBack(openProvider())
        await("signed in") { account.state.value == CloudAccountState.SignedIn }
        open(first)
        val gate = CountDownLatch(1).also { holdAccept = it }
        rule.runOnUiThread { flow.join { error("signed in: no sign-in to ask for") } }
        await("the accept is out") { "accept AbCd as account1" in asked }
        val replaced = flow

        DeepLinks.offer(DeepLink.CloudServerInvite(second))
        await("the second invite's offer") { holder!!.flow !== replaced && offered }
        gate.countDown()
        assertNothingMoreAsked(listOf("session 1", "preview AbCd", "accept AbCd as account1", "preview ZyXw"))
        assertAt<CloudInviteRoute>()
        assertTrue("the second's offer, untouched: ${flow.step}", offered)
        assertEquals("the first's answer went nowhere", CloudInviteStep.Ready((replaced.step as CloudInviteStep.Ready).preview, joining = true), replaced.step)
        assertEquals(CloudAccountState.SignedIn, account.state.value)

        // The second's accept is out when its screen is closed: the same.
        val again = CountDownLatch(1).also { holdAccept = it }
        rule.runOnUiThread { flow.join { error("signed in: no sign-in to ask for") } }
        await("the accept is out") { "accept ZyXw as account1" in asked }
        val closed = flow
        rule.runOnUiThread {
            nav.popBackStack()
            assertTrue(holder!!.closed)
        }
        again.countDown()
        assertNothingMoreAsked(listOf("session 1", "preview AbCd", "accept AbCd as account1", "preview ZyXw", "accept ZyXw as account1"))
        assertAt<HomeRoute>()
        assertTrue("${closed.step}", (closed.step as? CloudInviteStep.Ready)?.joining == true)
        assertEquals(CloudAccountState.SignedIn, account.state.value)
    }

    /** Another screen over the sign-in step is the step left, too. */
    @Test
    fun anotherScreenOverTheStepEndsTheConsent() {
        app()
        open(first)
        pressJoin()
        assertAt<CloudRoute>()
        val page = openProvider()
        rule.runOnUiThread {
            nav.navigate(ServerRoute)
            comeBack(page)
            freeze("the sign-in lands") { account.state.value == CloudAccountState.SignedIn }
        }
        assertNothingMoreAsked(listOf("preview AbCd", "session 1"))
        assertTrue("the offer, nothing joining: ${flow.step}", offered)
    }

    /**
     * Once the accept has answered, the server is added as the account that
     * accepted it, by a token of its own, through the sign-in that tells
     * members apart: never looked up by its address among the connections
     * on the phone, and with none named to replace (contract v2 §1, §6).
     */
    @Test
    fun theJoinedServerIsAddedByItsAccountsTokenNeverFoundByAddress() {
        val source = File("src/main/kotlin/com/slopus/happy/ui/connection/CloudConnect.kt").readText()
        val join = source.substringAfter("internal fun NavHostController.joinCloudServer(").substringBefore("\n}\n")
        assertTrue(join, "graph.startServerSignIn(origin, cloudId = server.id, cloudSignIn = signIn, cloudTitle = server.shownTitle(graph.string(R.string.cloud_server_private_title)), joinedVia = CloudJoinVia.InviteLink)" in join)
        assertTrue(join, "replacing" !in join && "HappyCloud.connection(" !in join && "graph.open(" !in join)
        val entry = source.substringAfter("private fun CloudInviteEntry(").substringBefore("\n}\n")
        assertTrue(entry, "nav.joinCloudServer(graph, joined.server, joined.signIn)" in entry)
        assertTrue(entry, "openCloudServer(" !in entry && "HappyCloud.connection(" !in entry && "graph.open(" !in entry)
    }
}
