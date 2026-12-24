package com.slopus.happy.ui

import com.slopus.happy.ui.start.StartTags
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.isDialog
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextReplacement
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.R
import com.slopus.happy.analytics.SignInError
import com.slopus.happy.auth.AuthState
import com.slopus.happy.crypto.Base64Variant
import com.slopus.happy.crypto.SecretKeyBackup
import com.slopus.happy.crypto.encodeBase64
import com.slopus.happy.testing.FakeHappyServer
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.home.HomeTags
import com.slopus.happy.ui.home.AccountMenuTags
import com.slopus.happy.ui.onboarding.RestoreTags
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The whole app against an in-memory server: sign up or restore, sync, sign out. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class AppFlowTest {
    @get:Rule
    val rule = createComposeRule()

    private lateinit var server: FakeHappyServer
    private lateinit var graph: AppGraph

    @Before
    fun setUp() {
        server = FakeHappyServer().start()
        graph = AppGraph(
            context = ApplicationProvider.getApplicationContext(),
            clientId = "android/test",
            defaultServerUrl = server.url,
            secureStoreKeys = SoftwareKeys(),
            databaseName = null,
        )
        // Self Hosted is chosen first: Start pairs a computer.
        rule.setContent { HappyApp(graph) }
    }

    @After
    fun tearDown() = server.close()

    // A new account has no computer: home keeps its header and shows the link state; Settings' last row logs out.
    @Test
    fun createAccountThenLogout() {
        // The first screen makes no empty account; make one directly, as a terminal code would.
        runBlocking { graph.auth.createAccount() }
        rule.waitUntilAtLeastOneExists(hasTestTag(HomeTags.LINK), 5_000)
        assertTrue(graph.auth.state.value is AuthState.SignedIn)

        // A phone's Settings is its drawer's, behind home's ☰: the bar has no gear.
        rule.onNodeWithTag(HomeTags.SETTINGS).assertDoesNotExist()
        rule.onNodeWithTag(com.slopus.happy.ui.tablet.MainPanelTags.DRAWER).performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(com.slopus.happy.ui.connection.AgentDrawerTags.SETTINGS), 5_000)
        rule.onNodeWithTag(com.slopus.happy.ui.connection.AgentDrawerTags.SETTINGS).performClick()
        rule.onNodeWithTag(com.slopus.happy.ui.settings.SettingsPageTags.REMOVE).performScrollTo().performClick()
        rule.onNode(hasText("Logout") and hasClickAction() and hasAnyAncestor(isDialog())).performClick()

        rule.waitUntilAtLeastOneExists(hasTestTag(StartTags.CONNECT), 5_000)
        assertEquals(AuthState.SignedOut, graph.auth.state.value)
        assertNull(graph.store.profile())
    }

    @Test
    fun restoreWithSecretKeyThenSync() {
        // The filter only shows while loading.
        server.addMachine("m1")
        server.addSession("s1", updatedAt = 100)
        server.setSettings(buildJsonObject { put("analyticsOptOut", true) }, version = 2)

        // Start's ways in are the next screen's ⋮.

        rule.onNodeWithTag(StartTags.CONNECT).performClick()

        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Restore Happy CLI account").performClick()
        rule.onNodeWithText("Use a secret key instead").performClick()
        rule.onNodeWithTag(RestoreTags.KEY_INPUT)
            .performTextReplacement(SecretKeyBackup.format(encodeBase64(server.secret, Base64Variant.Url)))
        rule.onNodeWithText("Restore").performClick()

        rule.waitUntilAtLeastOneExists(hasTestTag(AccountMenuTags.BUTTON), 5_000)
        rule.waitUntil(5_000) { graph.store.sessionIds() == setOf("s1") && graph.store.settings() != null }
        assertEquals(server.publicKey, server.authenticatedKeys.single())
    }

    @Test
    fun aWrongSecretKeyShowsTheError() {
        // Start's ways in are the next screen's ⋮.
        rule.onNodeWithTag(StartTags.CONNECT).performClick()
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Restore Happy CLI account").performClick()
        rule.onNodeWithText("Use a secret key instead").performClick()
        rule.onNodeWithTag(RestoreTags.KEY_INPUT).performTextReplacement("AAAAA-BBBBB")
        rule.onNodeWithText("Restore").performClick()
        rule.waitUntilAtLeastOneExists(hasText("Invalid secret key. Please check and try again."), 5_000)
        assertEquals(AuthState.SignedOut, graph.auth.state.value)
    }

    /** A right key that can't reach the server says so, not that the key is wrong. */
    @Test
    fun aRestoreThatCannotReachTheServerSaysSoNotThatTheKeyIsWrong() {
        rule.onNodeWithTag(StartTags.CONNECT).performClick()
        rule.onNodeWithContentDescription("More").performClick()
        rule.onNodeWithText("Restore Happy CLI account").performClick()
        rule.onNodeWithText("Use a secret key instead").performClick()
        rule.onNodeWithTag(RestoreTags.KEY_INPUT)
            .performTextReplacement(SecretKeyBackup.format(encodeBase64(server.secret, Base64Variant.Url)))
        server.close()
        rule.onNodeWithText("Restore").performClick()
        rule.waitUntilAtLeastOneExists(hasText("Happy couldn’t connect. Check your connection and try again."), 10_000)
        rule.onNodeWithText("Invalid secret key. Please check and try again.").assertDoesNotExist()
        assertEquals(AuthState.SignedOut, graph.auth.state.value)
    }

    /** Only a key that isn't one, or one the server refused, says to check the key. */
    @Test
    fun aFailedRestoreSaysWhichStepFailed() {
        assertEquals(R.string.connect_invalid_secret_key, restoreFailureMessage(SignInError.InvalidToken))
        assertEquals(R.string.connect_invalid_secret_key, restoreFailureMessage(SignInError.Rejected))
        // Never the server's fault: out of reach and a 5xx are the connection's.
        assertEquals(R.string.network_unknown, restoreFailureMessage(SignInError.Unreachable))
        assertEquals(R.string.network_unknown, restoreFailureMessage(SignInError.ServerError))
        assertEquals(R.string.computer_sign_in_error_rate_limited, restoreFailureMessage(SignInError.RateLimited))
        assertEquals(R.string.cloud_failed, restoreFailureMessage(SignInError.InvalidResponse))
        assertEquals(R.string.errors_token_storage_failed, restoreFailureMessage(SignInError.StorageFailed))
        assertEquals(R.string.errors_unknown_error, restoreFailureMessage(SignInError.Unknown))
    }
}
