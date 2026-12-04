package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.connection.CloudName
import com.slopus.happy.connection.ServerAccess
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.StartScreen
import com.slopus.happy.ui.start.StartSlide
import com.slopus.happy.ui.start.StartSlides
import com.slopus.happy.ui.start.StartWay
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

private const val SMALL = "w360dp-h640dp-xhdpi"

/**
 * Happy Cloud's waitlist, every screen it changed, light and dark, on a
 * large phone ([PHONE]) and a small one, for review: written only when
 * HAPPY_SHOTS_DIR is set, as [com.slopus.happy.ui.start.StartShots].
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class WaitlistShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun shot(name: String, dark: Boolean, content: @Composable () -> Unit) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        // The scenes read ahead, as app start does: a held clock never waits for the IO read.
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        for (raw in (StartSlides + CloudSlides).mapNotNull { (it.art as? StartSlide.Art.Scene)?.raw } + com.slopus.happy.R.raw.state_tickets) {
            com.slopus.happy.ui.components.StateCompositions.get(context, raw)
        }
        rule.mainClock.autoAdvance = false
        rule.setHappyContent(dark) { content() }
        rule.mainClock.advanceTimeBy(3_000)
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name${if (dark) "-dark" else "-light"}.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Composable private fun home() = StartScreen(connecting = false, onStart = {}, onScan = {}, initialWay = StartWay.Cloud)

    @Composable private fun homeSelfHosted() = StartScreen(connecting = false, onStart = {}, onScan = {}, initialWay = StartWay.SelfHosted)

    @Composable private fun welcome(waitlist: CloudWaitlist) = CloudScreen(
        state = CloudAccountState.SignedOut(), servers = null, failure = null, here = emptySet(), joins = emptyMap(), image = { null },
        onOpenBrowser = {}, onSignInWithGoogle = {}, onEmail = {}, signInWithPassword = { _, _ -> error("unused") }, onReload = {},
        onJoinServer = {}, onSignOut = {}, onCreate = {}, onBack = {}, onOpenServer = {}, remembered = null, onScan = {},
        waitlist = waitlist,
    )

    @Composable private fun reserve() = CloudReserveScreen(
        name = "acme", availability = CloudName.Available, busy = false, failure = null, onName = {}, onReserve = {}, onBack = {},
    )

    @Composable private fun reserved() = CloudWaitlistScreen(
        handle = "acme",
        email = "ada@example.com",
        onBack = {},
        primary = CloudAction("Done", {}),
    )

    @Composable private fun access() = CloudAccessScreen(ServerAccess.Waitlisted, onCheck = {}, onBack = {}, handle = "acme", email = "ada@example.com")

    @Test fun homeLight() = shot("w1-home-cloud", false) { home() }
    @Test fun homeDark() = shot("w1-home-cloud", true) { home() }
    @Test fun homeSelfHostedLight() = shot("w2-home-self-hosted", false) { homeSelfHosted() }
    @Test fun homeSelfHostedDark() = shot("w2-home-self-hosted", true) { homeSelfHosted() }
    @Test fun offerLight() = shot("w3-cloud-offer", false) { welcome(CloudWaitlist.Offer) }
    @Test fun offerDark() = shot("w3-cloud-offer", true) { welcome(CloudWaitlist.Offer) }
    @Test fun signInLight() = shot("w4-cloud-sign-in", false) { welcome(CloudWaitlist.SignIn) }
    @Test fun signInDark() = shot("w4-cloud-sign-in", true) { welcome(CloudWaitlist.SignIn) }
    @Test fun reserveLight() = shot("w5-reserve", false) { reserve() }
    @Test fun reserveDark() = shot("w5-reserve", true) { reserve() }
    @Test fun reservedLight() = shot("w6-on-the-waitlist", false) { reserved() }
    @Test fun reservedDark() = shot("w6-on-the-waitlist", true) { reserved() }
    @Test fun accessLight() = shot("w7-server-access-waitlisted", false) { access() }
    @Test fun accessDark() = shot("w7-server-access-waitlisted", true) { access() }

    @Test @Config(qualifiers = SMALL) fun smallHomeLight() = shot("s1-home-cloud", false) { home() }
    @Test @Config(qualifiers = SMALL) fun smallHomeDark() = shot("s1-home-cloud", true) { home() }
    @Test @Config(qualifiers = SMALL) fun smallHomeSelfHostedLight() = shot("s2-home-self-hosted", false) { homeSelfHosted() }
    @Test @Config(qualifiers = SMALL) fun smallHomeSelfHostedDark() = shot("s2-home-self-hosted", true) { homeSelfHosted() }
    @Test @Config(qualifiers = SMALL) fun smallOfferLight() = shot("s3-cloud-offer", false) { welcome(CloudWaitlist.Offer) }
    @Test @Config(qualifiers = SMALL) fun smallOfferDark() = shot("s3-cloud-offer", true) { welcome(CloudWaitlist.Offer) }
    @Test @Config(qualifiers = SMALL) fun smallSignInLight() = shot("s4-cloud-sign-in", false) { welcome(CloudWaitlist.SignIn) }
    @Test @Config(qualifiers = SMALL) fun smallSignInDark() = shot("s4-cloud-sign-in", true) { welcome(CloudWaitlist.SignIn) }
    @Test @Config(qualifiers = SMALL) fun smallReserveLight() = shot("s5-reserve", false) { reserve() }
    @Test @Config(qualifiers = SMALL) fun smallReserveDark() = shot("s5-reserve", true) { reserve() }
    @Test @Config(qualifiers = SMALL) fun smallReservedLight() = shot("s6-on-the-waitlist", false) { reserved() }
    @Test @Config(qualifiers = SMALL) fun smallReservedDark() = shot("s6-on-the-waitlist", true) { reserved() }
    @Test @Config(qualifiers = SMALL) fun smallAccessLight() = shot("s7-server-access-waitlisted", false) { access() }
    @Test @Config(qualifiers = SMALL) fun smallAccessDark() = shot("s7-server-access-waitlisted", true) { access() }
}
