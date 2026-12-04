package com.slopus.happy.ui.start

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.ui.connection.CloudScreen
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private const val TABLET = "w800dp-h1280dp-mdpi"
private const val TABLET_LAND = "w1280dp-h800dp-mdpi"

/** The first screen's two sides, Connect's, and where Start goes, for review: written only when HAPPY_SHOTS_DIR is set. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class StartShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun shot(name: String, dark: Boolean = false, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        // The scenes read ahead, as app start does: a held clock never waits for the IO read.
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        for (raw in (StartSlides + com.slopus.happy.ui.connection.CloudSlides).mapNotNull { (it.art as? StartSlide.Art.Scene)?.raw } + com.slopus.happy.R.raw.state_tickets) {
            com.slopus.happy.ui.components.StateCompositions.get(context, raw)
        }
        rule.mainClock.autoAdvance = false
        rule.setHappyContent(dark) { content() }
        rule.mainClock.advanceTimeBy(3_000)
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun cloud() = shot("1-first-screen-cloud") { StartScreen(connecting = false, onStart = {}, onScan = {}, initialWay = StartWay.Cloud) }
    @Test fun selfHosted() = shot("2-first-screen-self-hosted") { StartScreen(connecting = false, onStart = {}, onScan = {}, initialWay = StartWay.SelfHosted) }
    @Test fun cloudDark() = shot("3-first-screen-dark", dark = true) { StartScreen(connecting = false, onStart = {}, onScan = {}, initialWay = StartWay.Cloud) }
    @Test fun connect() = shot("4-connect-add-server") { StartScreen(connecting = false, onStart = {}, onScan = {}, onClose = {}) }

    @Test fun signIn() = shot("5-cloud-sign-in") {
        CloudScreen(
            state = CloudAccountState.SignedOut(), servers = null, failure = null, here = emptySet(), joins = emptyMap(), image = { null },
            onOpenBrowser = {}, onSignInWithGoogle = {}, onEmail = {}, signInWithPassword = { _, _ -> error("unused") }, onReload = {},
            onJoinServer = {}, onSignOut = {}, onCreate = {}, onBack = {}, onOpenServer = {}, remembered = null,
            onScan = {},
        )
    }

    @Composable private fun servers(servers: List<com.slopus.happy.connection.CloudServer>, joins: Map<String, com.slopus.happy.ui.connection.CloudJoin> = emptyMap(), dark: Boolean = false) =
        CloudScreen(
            state = CloudAccountState.SignedIn, servers = servers, failure = null, here = setOf("https://beta.happy-clusters.com"), joins = joins, image = { null },
            onOpenBrowser = {}, onSignInWithGoogle = {}, onEmail = {}, signInWithPassword = { _, _ -> error("unused") }, onReload = {},
            onJoinServer = {}, onSignOut = {}, onCreate = {}, onBack = {}, onOpenServer = {}, remembered = null,
            onScan = {},
        )
    private val two = listOf(
        com.slopus.happy.connection.CloudServer(id = "s1", name = "acme", url = "https://acme.happy-clusters.com", displayName = "Acme"),
        com.slopus.happy.connection.CloudServer(id = "s2", name = "beta", url = "https://beta.happy-clusters.com"),
    )

    @Test fun yourServers() = shot("9-your-servers") { servers(two) }
    @Test fun yourServersDark() = shot("9b-your-servers-dark", dark = true) { servers(two) }
    @Test fun yourServersOpening() = shot("9c-your-servers-opening") { servers(two, joins = mapOf("s1" to com.slopus.happy.ui.connection.CloudJoin.Joining)) }

    @Composable private fun welcome() = CloudScreen(
        state = CloudAccountState.SignedOut(), servers = null, failure = null, here = emptySet(), joins = emptyMap(), image = { null },
        onOpenBrowser = {}, onSignInWithGoogle = {}, onEmail = {}, signInWithPassword = { _, _ -> error("unused") }, onReload = {},
        onJoinServer = {}, onSignOut = {}, onCreate = {}, onBack = {}, onOpenServer = {}, remembered = null,
        onScan = {},
    )
    @Composable private fun create() = com.slopus.happy.ui.connection.CloudCreateScreen(
        name = "", availability = null, busy = false, failure = null, onName = {}, onCreate = {}, onBack = {}, first = true,
    )
    @Composable private fun first() = StartScreen(connecting = false, onStart = {}, onScan = {}, initialWay = StartWay.Cloud)

    @Test fun welcomeDark() = shot("5b-cloud-sign-in-dark", dark = true) { welcome() }
    @Test fun welcomeRemembered() = shot("5c-cloud-sign-in-last-used") {
        CloudScreen(
            state = CloudAccountState.SignedOut(), servers = null, failure = null, here = emptySet(), joins = emptyMap(), image = { null },
            onOpenBrowser = {}, onSignInWithGoogle = {}, onEmail = {}, signInWithPassword = { _, _ -> error("unused") }, onReload = {},
            onJoinServer = {}, onSignOut = {}, onCreate = {}, onBack = {}, onOpenServer = {},
            remembered = com.slopus.happy.connection.CloudLastSignIn.Label("ada@example.com", com.slopus.happy.connection.CloudLastSignIn.Method.Email),
            onScan = {},
        )
    }

    // Tablets, upright and on their side: every column centred at its own width, nothing stretched.
    @Test @Config(qualifiers = TABLET) fun tabletStart() = shot("t1-tablet-start") { first() }
    @Test @Config(qualifiers = TABLET) fun tabletWelcome() = shot("t2-tablet-cloud-sign-in") { welcome() }
    @Test @Config(qualifiers = TABLET) fun tabletServers() = shot("t3-tablet-your-servers") { servers(two) }
    @Test @Config(qualifiers = TABLET) fun tabletCreate() = shot("t4-tablet-create") { create() }
    @Test @Config(qualifiers = TABLET_LAND) fun tabletLandStart() = shot("t5-tablet-land-start") { first() }
    @Test @Config(qualifiers = TABLET_LAND) fun tabletLandWelcome() = shot("t6-tablet-land-cloud-sign-in") { welcome() }
    @Test @Config(qualifiers = TABLET_LAND) fun tabletLandServers() = shot("t7-tablet-land-your-servers") { servers(two) }
    @Test @Config(qualifiers = TABLET_LAND) fun tabletLandCreate() = shot("t8-tablet-land-create") { create() }

    @Test fun waitlisted() = shot("7-cloud-waitlisted") {
        com.slopus.happy.ui.connection.CloudAccessScreen(com.slopus.happy.connection.ServerAccess.Waitlisted, onCheck = {}, onBack = {})
    }

    @Test fun banned() = shot("8-cloud-banned") {
        com.slopus.happy.ui.connection.CloudAccessScreen(com.slopus.happy.connection.ServerAccess.Banned, onCheck = {}, onBack = {})
    }

    @Test fun pair() = shot("6-pair-computer") {
        InstallDesktopScreen(scanning = false, customServerLabel = null, onBack = {}, onScan = {}, onOpenSite = {}, onEnterLink = {}, onRestore = {}, onServer = {})
    }
}
