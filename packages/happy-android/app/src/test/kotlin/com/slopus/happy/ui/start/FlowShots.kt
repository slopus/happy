package com.slopus.happy.ui.start

import android.graphics.Bitmap
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.CloudAccountState
import com.slopus.happy.ui.connection.CloudWaitlist
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.connection.CloudScreen
import com.slopus.happy.ui.connection.CloudSlides
import com.slopus.happy.ui.connection.CloudSpec
import com.slopus.happy.ui.connection.CloudWaitlistScreen
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Happy Cloud's sign-up, start to waitlist, for review: written only when HAPPY_SHOTS_DIR is set. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FlowShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private fun save(name: String) {
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test
    fun flow() {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        val context = androidx.test.core.app.ApplicationProvider.getApplicationContext<android.content.Context>()
        for (raw in (StartSlides + CloudSlides).mapNotNull { (it.art as? StartSlide.Art.Scene)?.raw } + com.slopus.happy.R.raw.state_tickets) {
            com.slopus.happy.ui.components.StateCompositions.get(context, raw)
        }
        var step by mutableStateOf(0)
        var waitlist by mutableStateOf(CloudWaitlist.Pending)
        rule.mainClock.autoAdvance = false
        rule.setHappyContent {
            when (step) {
                0 -> StartScreen(connecting = false, onStart = {}, onScan = {}, onBack = {}, initialWay = StartWay.SelfHosted)
                1 -> StartScreen(connecting = false, onStart = {}, onScan = {}, onBack = {}, initialWay = StartWay.Cloud)
                2 -> CloudScreen(
                    state = CloudAccountState.SignedOut(), servers = null, failure = null, here = emptySet(), joins = emptyMap(), image = { null },
                    onOpenBrowser = {}, onSignInWithGoogle = {}, onEmail = {}, signInWithPassword = { _, _ -> error("unused") }, onReload = {},
                    onJoinServer = {}, onSignOut = {}, onCreate = {}, onBack = {}, onOpenServer = {}, remembered = null,
                )
                else -> CloudWaitlistScreen(waitlist, "alex@example.com", "acme", com.slopus.happy.connection.CloudName.Available, false, {}, joining = false, failed = false, {}, {}, {}, {}, {})
            }
        }
        rule.mainClock.advanceTimeBy(3_000)
        save("01-landing-self-hosted")
        step = 1
        rule.mainClock.advanceTimeBy(3_000)
        save("02-landing-happy-cloud")
        step = 2
        rule.mainClock.advanceTimeBy(3_000)
        for (i in CloudSlides.indices) {
            save("%02d-cloud-slide-%d".format(3 + i, i + 1))
            rule.mainClock.advanceTimeBy(CloudSpec.ADVANCE_MILLIS)
        }
        step = 3
        rule.mainClock.advanceTimeBy(4_000)
        save("%02d-waitlist-before-join".format(3 + CloudSlides.size))
        waitlist = CloudWaitlist.Joined
        rule.mainClock.advanceTimeBy(1_000)
        save("%02d-waitlist-after-join".format(4 + CloudSlides.size))
    }
}
