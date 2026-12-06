package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.Text
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.isRoot
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.navigation.NavHostController
import androidx.navigation.compose.rememberNavController
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.connection.PasswordSignIn
import com.slopus.happy.ui.HomeRoute
import com.slopus.happy.ui.LocalPageDims
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.RetainedNavHost
import com.slopus.happy.ui.backdrop
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.components.HeaderTags
import com.slopus.happy.ui.isOnActivePage
import com.slopus.happy.ui.node
import com.slopus.happy.ui.page
import com.slopus.happy.ui.rememberNavMotion
import com.slopus.happy.ui.theme.HappyTheme
import com.slopus.happy.ui.theme.ThemePreference
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * Happy Cloud's way to the waitlist, frame by frame (Kirill): Happy Cloud's
 * own screen as the app draws it ([cloudPage] choosing between the real
 * welcome, Your servers and the waitlist page) in the app's navigation and
 * motion, the account stood in for. Signing in goes from the welcome
 * straight to the waitlist with no list between; Back there is the welcome,
 * signed out, and opening Happy Cloud again starts there; reserved, the
 * handle is locked where it was; the reserved server in Your servers opens
 * the same page, locked. With HAPPY_SHOTS_DIR set, every frame is written
 * to `cloud-waitlist-flow.gif` and the steps as PNGs.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(qualifiers = PHONE)
class CloudWaitlistFlowTest {
    @get:Rule val rule = createAndroidComposeRule<ComponentActivity>()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.also { it.mkdirs() }

    private lateinit var nav: NavHostController
    private var state by mutableStateOf<CloudAccountState>(CloudAccountState.SignedOut())
    private var read by mutableStateOf(false)
    private var servers by mutableStateOf<List<CloudServer>?>(null)
    private var reserved by mutableStateOf<CloudServer?>(null)
    private var joined by mutableStateOf(false)
    private var handle by mutableStateOf("")
    private val acme = CloudServer("s1", "acme", "https://acme.happy-clusters.com", displayName = "Acme")

    /** Each frame's page, in order: what a person saw. */
    private val seen = mutableListOf<String>()
    /** Every frame, written as it comes: none are held. */
    private var shots = 0
    private val gif = dir?.let { GifFrames(File(it, "android-cloud-waitlist-flow.gif")) }

    private fun signOut() {
        state = CloudAccountState.SignedOut()
        read = false
        servers = null
        reserved = null
        joined = false
        handle = ""
    }

    private fun app() {
        rule.setContent {
            HappyTheme(preference = ThemePreference.Light) {
                nav = rememberNavController()
                val motion = rememberNavMotion()
                CompositionLocalProvider(LocalPageDims provides motion.dims) {
                    RetainedNavHost(nav, HomeRoute, motion, modifier = Modifier.backdrop(nav)) {
                        // Where Happy Cloud is opened from: the first screen.
                        page<HomeRoute> { Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) { Text("Start") } }
                        page<CloudRoute> { CloudStandIn() }
                        // A server opened from Your servers that is on its waitlist: the same page, joined.
                        page<ServerSignInRoute> {
                            CloudWaitlistScreen(
                                CloudWaitlist.Joined, "alex@example.com", "acme", CloudName.Available, false, {},
                                joining = false, failed = false, onJoin = {}, onCloseFailure = {}, onOpen = {}, onBack = { nav.popBackStack() },
                                onClose = { nav.popBackStack() },
                            )
                        }
                    }
                }
            }
        }
        rule.mainClock.autoAdvance = false
        frames(10)
    }

    /** Happy Cloud's own screen, wired as `Cloud` wires it, over a stand-in account. */
    @androidx.compose.runtime.Composable
    private fun CloudStandIn() {
        val page = cloudPage(state, read, servers, reserved != null)
        BackHandler(enabled = state == CloudAccountState.SignedIn) { signOut() }
        if (page == CloudPage.Waitlist) {
            CloudWaitlistScreen(
                waitlist = if (joined) CloudWaitlist.Joined else CloudWaitlist.Pending,
                email = "alex@example.com",
                handle = reserved?.name ?: handle,
                availability = if (handle.length >= 3) CloudName.Available else null,
                checkFailed = false,
                onHandle = { if (reserved == null) handle = CloudNames.typed(it) },
                joining = reserved != null && !joined,
                failed = false,
                onJoin = { reserved = acme },
                onCloseFailure = {},
                onOpen = {},
                onBack = ::signOut,
            )
            return
        }
        CloudScreen(
            state = state, servers = servers?.takeIf { it.isNotEmpty() }, failure = null, here = emptySet(), joins = emptyMap(), image = { null },
            onOpenBrowser = { state = CloudAccountState.InBrowser }, onSignInWithGoogle = { state = CloudAccountState.Finishing },
            onEmail = {}, signInWithPassword = { _, _ -> PasswordSignIn.Wrong },
            onReload = {}, onJoinServer = { nav.navigate(ServerSignInRoute) }, onOpenServer = { nav.navigate(ServerSignInRoute) },
            onSignOut = ::signOut, onCreate = {}, onBack = { nav.popBackStack() },
            reading = page == CloudPage.Welcome,
            // As the servers answer: the one reserved here is on its waitlist.
            waitlisted = setOf(acme.id),
        )
    }

    private fun on(tag: String) = rule.onAllNodes(hasTestTag(tag) and isOnActivePage, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    /** Which page the frame shows. */
    private fun page(): String = when {
        nav.currentBackStackEntry?.destination?.route?.contains("ServerSignInRoute") == true -> "reserved"
        nav.currentBackStackEntry?.destination?.route?.contains("HomeRoute") == true -> "start"
        on(CloudWaitlistTags.HANDLE) -> "waitlist"
        on(CloudTags.GOOGLE) -> "welcome"
        on(CloudTags.SCAN) -> "servers"
        else -> "other"
    }

    /** [count] frames of 32 ms, each seen and, with a directory, kept. */
    private fun frames(count: Int) = repeat(count) {
        rule.mainClock.advanceTimeBy(32)
        rule.waitForIdle()
        val now = page()
        // The frame a page is pushed in, before its content is composed, shows nothing of its own.
        if (now == "other") return@repeat
        if (seen.lastOrNull() != now) seen += now
        if (dir != null) {
            val shot = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap()
            // A third of the phone's pixels: one per dp.
            // Every other frame at half a dp a pixel: small enough to share, still each step of every motion.
            if (++shots % 2 == 0) gif?.add(Bitmap.createScaledBitmap(shot, shot.width / 6, shot.height / 6, true), 64)
        }
    }

    private fun hold(name: String, ms: Int = 900) {
        if (dir == null) return
        val shot = rule.onAllNodes(isRoot())[0].captureToImage().asAndroidBitmap()
        // At 1x (one pixel per dp): the steps to look at, not to measure.
        val small = Bitmap.createScaledBitmap(shot, shot.width / 3, shot.height / 3, true)
        File(dir, "android-$name.png").outputStream().use { small.compress(Bitmap.CompressFormat.PNG, 100, it) }
        // Held a moment in the recording.
        gif?.add(Bitmap.createScaledBitmap(small, small.width / 2, small.height / 2, true), ms)
    }

    private fun back() {
        rule.node(HeaderTags.LEFT).performClick()
        frames(20)
    }

    /** Open Happy Cloud as the first screen's Start does: signed out, every time ([rememberCloudConnect]). */
    private fun open() {
        if (state == CloudAccountState.SignedIn) signOut()
        rule.runOnUiThread { nav.navigate(CloudRoute) { launchSingleTop = true } }
        frames(18)
    }

    /** Continue with Google: Google's sheet, the account's session, then its servers read. */
    private fun signIn(listed: List<CloudServer>) {
        rule.node(CloudTags.GOOGLE).performClick()
        frames(12)
        state = CloudAccountState.SignedIn
        frames(12)
        servers = listed
        read = true
        frames(18)
    }

    @Test
    fun signInGoesStraightToTheWaitlistAndBackComesOutClean() {
        app()
        hold("0-start", 600)
        open()
        hold("1-welcome")
        signIn(emptyList())
        hold("2-waitlist")
        // Straight from the welcome, the pressed one spinning, to the waitlist: never Your servers on the way.
        assertEquals(listOf("start", "welcome", "waitlist"), seen)

        // Back: the welcome and its ways in, signed out.
        back()
        hold("3-back-to-welcome")
        assertEquals(CloudAccountState.SignedOut(), state)
        assertTrue(on(CloudTags.GOOGLE))
        // Back again leaves Happy Cloud; opened again, it starts clean on the welcome.
        back()
        open()
        hold("4-reopened-clean")
        assertEquals("welcome", page())
        assertEquals(listOf("start", "welcome", "waitlist", "welcome", "start", "welcome"), seen)

        // Reserved: the handle locked where it was, nothing else moving.
        signIn(emptyList())
        rule.node(CloudWaitlistTags.HANDLE).performTextInput("acme")
        frames(10)
        hold("5-typed")
        val field = rule.node(CloudWaitlistTags.HANDLE).bounds
        val picture = rule.node(CloudWaitlistTags.PICTURE).bounds
        val button = rule.node(CloudTags.PRIMARY).bounds
        rule.node(CloudTags.PRIMARY).performClick()
        frames(15)
        joined = true
        frames(15)
        hold("6-reserved-locked", 1500)
        assertEquals(field, rule.node(CloudWaitlistTags.HANDLE).bounds)
        assertEquals(picture, rule.node(CloudWaitlistTags.PICTURE).bounds)
        assertEquals(button, rule.node(CloudTags.PRIMARY).bounds)
        // The sign-off drawn once.
        assertEquals(1, rule.onAllNodes(hasTestTag(CloudWaitlistTags.PICTURE) and isOnActivePage, useUnmergedTree = true).fetchSemanticsNodes().size)
        rule.node(CloudWaitlistTags.HANDLE).assertIsNotEnabled()
        rule.node(CloudWaitlistTags.HANDLE).performClick()
        frames(3)
        // Disabled, it carries no focus at all: never focused by the tap.
        rule.node(CloudWaitlistTags.HANDLE).assert(SemanticsMatcher("not focused") { it.config.getOrElseNullable(SemanticsProperties.Focused) { null } != true })

        // Closed, then back in: the reserved server is in Your servers, and opens the same page, locked.
        back()
        hold("7-closed-to-welcome")
        signIn(listOf(acme))
        hold("8-servers-with-reserved")
        // Its row says so, quietly, under its name.
        rule.node(CloudTags.waitlisted("acme")).assertExists()
        rule.node(CloudTags.server("acme")).performClick()
        frames(20)
        hold("9-reserved-page-from-list", 1500)
        rule.node(CloudWaitlistTags.HANDLE).assertIsNotEnabled()
        // A ✕ in Back's place, closing back to the list.
        assertEquals(0, rule.onAllNodes(hasTestTag(HeaderTags.LEFT) and isOnActivePage, useUnmergedTree = true).fetchSemanticsNodes().size)
        rule.node(CloudTags.CLOSE).performClick()
        frames(20)
        hold("10-closed-to-list")
        assertEquals(listOf("start", "welcome", "waitlist", "welcome", "start", "welcome", "waitlist", "welcome", "servers", "reserved", "servers"), seen)
        gif?.close()
    }
}

/** An animated GIF, each frame held its own milliseconds, looping, written as frames come: the JDK's own writer. */
internal class GifFrames(file: File) {
    private val out = javax.imageio.stream.FileImageOutputStream(file)
    private val writer = javax.imageio.ImageIO.getImageWritersByFormatName("gif").next().also {
        it.output = out
        it.prepareWriteSequence(null)
    }

    fun add(bitmap: Bitmap, ms: Int) {
        val image = java.awt.image.BufferedImage(bitmap.width, bitmap.height, java.awt.image.BufferedImage.TYPE_INT_RGB)
        val pixels = IntArray(bitmap.width * bitmap.height)
        bitmap.getPixels(pixels, 0, bitmap.width, 0, 0, bitmap.width, bitmap.height)
        image.setRGB(0, 0, bitmap.width, bitmap.height, pixels, 0, bitmap.width)
        val meta = writer.getDefaultImageMetadata(javax.imageio.ImageTypeSpecifier.createFromRenderedImage(image), null)
        val format = meta.nativeMetadataFormatName
        val root = meta.getAsTree(format) as javax.imageio.metadata.IIOMetadataNode
        fun child(name: String) = (0 until root.length).map { root.item(it) }.firstOrNull { it.nodeName == name } as javax.imageio.metadata.IIOMetadataNode?
            ?: javax.imageio.metadata.IIOMetadataNode(name).also { root.appendChild(it) }
        child("GraphicControlExtension").apply {
            setAttribute("disposalMethod", "none")
            setAttribute("userInputFlag", "FALSE")
            setAttribute("transparentColorFlag", "FALSE")
            setAttribute("delayTime", (ms / 10).toString())
            setAttribute("transparentColorIndex", "0")
        }
        child("ApplicationExtensions").appendChild(
            javax.imageio.metadata.IIOMetadataNode("ApplicationExtension").apply {
                setAttribute("applicationID", "NETSCAPE")
                setAttribute("authenticationCode", "2.0")
                userObject = byteArrayOf(1, 0, 0)
            },
        )
        meta.setFromTree(format, root)
        writer.writeToSequence(javax.imageio.IIOImage(image, null, meta), null)
    }

    fun close() {
        writer.endWriteSequence()
        out.close()
    }
}

/** [cloudPage]: what Happy Cloud's own screen shows, by where the account stands. */
class CloudPageTest {
    private val acme = CloudServer("s1", "acme", "https://acme.happy-clusters.com")

    @Test
    fun theWelcomeStaysUntilTheServersAreReadThenWhatApplies() {
        for (signingIn in listOf(CloudAccountState.SignedOut(), CloudAccountState.InBrowser, CloudAccountState.Finishing)) {
            assertEquals(CloudPage.Welcome, cloudPage(signingIn, read = false, servers = null, reserved = false))
        }
        // Signed in, the servers not read yet: still the welcome, never an empty list.
        assertEquals(CloudPage.Welcome, cloudPage(CloudAccountState.SignedIn, read = false, servers = null, reserved = false))
        assertEquals(CloudPage.Waitlist, cloudPage(CloudAccountState.SignedIn, read = true, servers = emptyList(), reserved = false))
        assertEquals(CloudPage.Servers, cloudPage(CloudAccountState.SignedIn, read = true, servers = listOf(acme), reserved = false))
        // A list that didn't load says so, with Try again.
        assertEquals(CloudPage.Servers, cloudPage(CloudAccountState.SignedIn, read = true, servers = null, reserved = false))
    }

    @Test
    fun justReservedTheWaitlistStaysAndSignedOutItIsTheWelcome() {
        assertEquals(CloudPage.Waitlist, cloudPage(CloudAccountState.SignedIn, read = true, servers = listOf(acme), reserved = true))
        assertEquals(CloudPage.Welcome, cloudPage(CloudAccountState.SignedOut(), read = true, servers = emptyList(), reserved = true))
    }
}
