package com.slopus.happy.ui.start

import android.content.Context
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.R
import com.slopus.happy.connection.CloudException
import com.slopus.happy.connection.CloudList
import com.slopus.happy.connection.CloudLists
import com.slopus.happy.connection.CloudServer
import com.slopus.happy.cloudflow.Home
import com.slopus.happy.connection.Landed
import com.slopus.happy.connection.OnboardingPlace
import com.slopus.happy.ui.components.StateCompositions
import com.slopus.happy.ui.components.avatar.AvatarPlaceholder
import com.slopus.happy.ui.components.avatar.AvatarPlaceholderImages
import com.slopus.happy.ui.connection.CloudServersSpec
import kotlin.math.ceil
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

/** The screen a phone goes to is whole in its first frame: its bundled pictures are read before the move. */
@RunWith(AndroidJUnit4::class)
class LandingArtTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()

    // At the size the rows ask for ([CloudServersSpec.rowPicture]).
    private fun picture(name: String) = AvatarPlaceholderImages.cached(
        AvatarPlaceholder.index(name), ceil(CloudServersSpec.rowPicture.value * context.resources.displayMetrics.density).toInt(),
    )

    private fun servers(vararg names: String) = CloudList.Read(Home(false, names.map { CloudServer(id = it, name = it, url = "https://$it.example.org") }, Unit))

    @Test fun yourServersHasItsPlaceholdersAndTheNextScreensScenes() = runBlocking {
        StateCompositions.forget()
        LandingArt.read(context, Landed(OnboardingPlace.Servers, CloudLists(mapOf("a" to servers("landing-one", "landing-two"), "b" to CloudList.Unread(CloudException.Reason.Failed)))))
        assertNotNull(picture("landing-one"))
        assertNotNull(picture("landing-two"))
        for (raw in listOf(R.raw.state_tv, R.raw.state_robot, R.raw.state_sparkles)) assertNotNull(StateCompositions.peek(raw))
    }

    @Test fun theFirstScreenWaitsForNone() = runBlocking {
        StateCompositions.forget()
        LandingArt.read(context, Landed(OnboardingPlace.First, CloudLists()))
        assertNull(StateCompositions.peek(R.raw.state_tv))
    }
}
