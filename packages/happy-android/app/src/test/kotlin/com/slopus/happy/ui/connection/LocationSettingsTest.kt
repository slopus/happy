package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsOff
import androidx.compose.ui.test.assertIsOn
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.MemberProfile
import com.slopus.happy.agent.MemberProfileSource
import com.slopus.happy.agent.MemberProfileUser
import com.slopus.happy.location.PersonEnvironment
import com.slopus.happy.location.PersonLocation
import com.slopus.happy.location.ProfileLocation
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.conversation.LocalNow
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File
import java.time.ZonedDateTime
import java.util.Locale

/** Settings › Location, and Time and location on a profile; their pictures with HAPPY_SHOTS_DIR. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class LocationSettingsTest {
    @get:Rule val rule = createComposeRule()

    private var shared by mutableStateOf(false)
    private var denied by mutableStateOf(false)
    private var profile by mutableStateOf<ProfileLocation.State>(ProfileLocation.State.Loaded(false))
    private val said = mutableListOf<String>()

    @Composable
    private fun Page() = LocationSettingsScreen(shared, { said += "share $it" }, denied, { said += "settings" }, profile, { said += "profile $it" }, { said += "retry" }, {})

    @Test
    fun bothSwitchesAreOffByDefaultAndSayWhoCanReadIt() {
        rule.setHappyContent { Page() }
        rule.node(LocationSettingsTags.SHARE_SWITCH).assertIsOff().performClick()
        rule.node(LocationSettingsTags.PROFILE_SWITCH).assertIsOff().performClick()
        assertEquals(listOf("share true", "profile true"), said)
        for (words in listOf("approximate location", "only while the app is open", "Agents aren't told it", "Artifacts and Spaces you open can read it", "never your coordinates")) {
            rule.onNodeWithText(words, substring = true).assertIsDisplayed()
        }
        val row = rule.node(LocationSettingsTags.SHARE).bounds
        assertDp("the row fills the card in its 16 margins", (PHONE_WIDTH - 32).dp, row.width)
        assertTrue("a full target: ${row.height}", row.height >= 56.dp)
        shared = true
        profile = ProfileLocation.State.Loaded(true)
        rule.waitForIdle()
        rule.node(LocationSettingsTags.SHARE_SWITCH).assertIsOn()
        rule.node(LocationSettingsTags.PROFILE_SWITCH).assertIsOn()
    }

    @Test
    fun aRefusalSaysSoAndOpensTheSystemsSettings() {
        denied = true
        rule.setHappyContent { Page() }
        rule.onNodeWithText("Happy isn't allowed to use this phone's location.").assertIsDisplayed()
        rule.node(LocationSettingsTags.DENIED).performClick()
        assertEquals(listOf("settings"), said)
        shared = true
        rule.waitForIdle()
        rule.onNode(hasTestTag(LocationSettingsTags.DENIED), useUnmergedTree = true).assertDoesNotExist()
    }

    @Test
    fun anUnreadProfileSwitchClaimsNothingAndRetries() {
        profile = ProfileLocation.State.Failed
        rule.setHappyContent { Page() }
        rule.onNode(hasTestTag(LocationSettingsTags.PROFILE_SWITCH), useUnmergedTree = true).assertDoesNotExist()
        rule.node(LocationSettingsTags.PROFILE).performClick()
        assertEquals(listOf("retry"), said)
    }

    private val now = ZonedDateTime.parse("2026-12-29T14:42:00Z").toInstant().toEpochMilli()
    private val network = PersonLocation(fromDevice = false, city = "Berlin", region = "Berlin", country = "DE", latitude = 52.52, longitude = 13.4)
    private val device = PersonLocation(fromDevice = true, accuracyMeters = 2_100.0, latitude = 52.5163, longitude = 13.3777)
    private var environment by mutableStateOf<PersonEnvironment?>(PersonEnvironment("phone", now - 5 * 60_000, "Europe/Berlin", listOf("de-DE", "en-US"), network))
    private var served by mutableStateOf(true)
    private var own by mutableStateOf(false)

    @Composable
    private fun Profile() = CompositionLocalProvider(LocalNow provides { now }) {
        MemberProfileScreen(
            MemberProfileSource.State.Loaded(MemberProfile(MemberProfileUser("u1", "Ada Lovelace", role = "Staff engineer"), totalTasks = 12, activeTasks = 3, activeDays = 9, environment = environment)),
            null, {}, {}, {}, now = now, presence = true, location = served, own = own,
        )
    }

    private fun row(tag: String, words: String) = rule.onNode(hasText(words) and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true).assertExists()
    private fun missing(tag: String) = rule.onNode(hasTestTag(tag), useUnmergedTree = true).assertDoesNotExist()

    @Test
    fun aProfileSaysTheirTimeLanguageDeviceAndPlace() {
        rule.setHappyContent { Profile() }
        val time = rule.onNode(hasText("Central European Standard Time", substring = true) and hasAnyAncestor(hasTestTag(MemberProfileTags.LOCAL_TIME)), useUnmergedTree = true)
            .fetchSemanticsNode().config[androidx.compose.ui.semantics.SemanticsProperties.Text].joinToString("").replace('\u202F', ' ')
        assertTrue(time, time.contains("3:42 PM") || time.contains("15:42"))
        row(MemberProfileTags.LANGUAGE, "German (Germany)")
        row(MemberProfileTags.DEVICE, "Phone · 5 min ago")
        row(MemberProfileTags.LOCATION, "Berlin, Germany (estimated from network)")
        missing(MemberProfileTags.COORDINATES)
        // Coordinates are for the person alone.
        own = true
        environment = environment!!.copy(location = device)
        rule.waitForIdle()
        row(MemberProfileTags.LOCATION, "Within 2.1 km (from device)")
        row(MemberProfileTags.COORDINATES, "52.52, 13.38")
    }

    @Test
    fun whatIsntKnownHasNoRowAndAnOlderServerNoSection() {
        rule.setHappyContent { Profile() }
        environment = PersonEnvironment(timeZone = "Nowhere/Land", location = PersonLocation(fromDevice = true))
        rule.waitForIdle()
        missing(MemberProfileTags.ENVIRONMENT)
        environment = PersonEnvironment(languages = listOf("ja"))
        rule.waitForIdle()
        row(MemberProfileTags.LANGUAGE, "Japanese")
        for (tag in listOf(MemberProfileTags.LOCAL_TIME, MemberProfileTags.DEVICE, MemberProfileTags.LOCATION)) missing(tag)
        served = false
        rule.waitForIdle()
        missing(MemberProfileTags.ENVIRONMENT)
    }

    @Test
    fun placesAndDistancesAreInTheReadersWords() {
        assertEquals("Berlin, Deutschland", placeName(network, Locale.GERMANY))
        assertEquals("Bavaria, Germany", placeName(PersonLocation(false, region = "Bavaria", country = "DE"), Locale.US))
        assertEquals("Germany", placeName(PersonLocation(false, country = "DE"), Locale.US))
        assertNull(placeName(PersonLocation(true), Locale.US))
        assertEquals("40 m", distance(40.4, Locale.US))
        assertEquals("2,1 km", distance(2_100.0, Locale.GERMANY).replace('\u00A0', ' '))
        assertEquals("52.51630, 13.37770", coordinates(device.copy(exact = true)))
    }

    private fun shot(name: String, dark: Boolean = false, content: @Composable () -> Unit) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark, content = content)
        rule.mainClock.advanceTimeBy(1_000)
        rule.waitForIdle()
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun shotSettings() = shot("android-location-settings") { Page() }
    @Test fun shotSettingsDark() { shared = true; profile = ProfileLocation.State.Loaded(true); shot("android-location-settings-on-dark", dark = true) { Page() } }
    @Test fun shotSettingsDenied() { denied = true; shot("android-location-settings-denied") { Page() } }
    @Test fun shotProfile() = shot("android-location-profile") { Profile() }
    @Test fun shotOwnProfileDark() { own = true; environment = environment!!.copy(location = device); shot("android-location-profile-own-dark", dark = true) { Profile() } }
    @Test @Config(qualifiers = "de-rDE-$PHONE") fun shotProfileGerman() = shot("android-location-profile-german") { Profile() }
}
