package com.slopus.happy.ui.connection

import android.content.Intent
import android.net.Uri
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.AppGraph
import com.slopus.happy.connection.CloudAccount
import com.slopus.happy.connection.EmailSignIn
import com.slopus.happy.connection.HappyCloud
import com.slopus.happy.connection.desktopLink
import com.slopus.happy.connection.desktopPreview
import com.slopus.happy.connection.jwt
import com.slopus.happy.connection.tenantId
import com.slopus.happy.connection.tenantOrigin
import com.slopus.happy.testing.SoftwareKeys
import com.slopus.happy.ui.HappyApp
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.connect.DeepLinks
import com.slopus.happy.ui.node
import java.util.concurrent.CopyOnWriteArrayList
import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** The real navigation stack and auth services, with only the HTTP boundary replaced. */
@OptIn(ExperimentalTestApi::class)
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class DesktopFlowTest {
    @get:Rule val rule = createComposeRule()
    private val asked = CopyOnWriteArrayList<String>()
    private val http = OkHttpClient.Builder().addInterceptor { chain ->
        val request = chain.request()
        val path = request.url.encodedPath
        asked += path
        val body = when (path) {
            "/v2/auth/email/verify" -> """{"id_token":"${jwt(CloudAccount.CLIENT_ID)}"}"""
            "/v1/session" -> """{"access_token":"${jwt(HappyCloud.api!!.value)}","expires_in":3600}"""
            "/v1/me" -> """{"account":{"id":"1","email":"sam@example.test"}}"""
            "/v1/servers" -> """{"servers":[{"id":"$tenantId","name":"acme","url":"${tenantOrigin.value}"},{"id":"2","name":"team","url":"https://team.happy-clusters.com"}]}"""
            "/v1/servers/$tenantId/token" -> """{"access_token":"${jwt(tenantOrigin.value)}","expires_in":3600}"""
            "/v0/desktop-signin/preview" -> desktopPreview(System.currentTimeMillis() + 120_000)
            "/v0/desktop-signin/approve" -> """{"approved":true}"""
            else -> "{}"
        }
        Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("test").body(body.toResponseBody()).build()
    }.build()
    private val graph = AppGraph(ApplicationProvider.getApplicationContext(), "android/test", "http://127.0.0.1:9", SoftwareKeys(), databaseName = null, cloudHttp = http)
    private fun open(link: String = desktopLink) = assertTrue(DeepLinks.offer(Intent(Intent.ACTION_VIEW, Uri.parse(link))))
    private fun await(text: String) = rule.waitUntilAtLeastOneExists(hasText(text, substring = true), 15_000)
    private fun login() = runBlocking { assertEquals(EmailSignIn.SignedIn, graph.cloudAccount!!.verifyEmail("sam@example.test", "123456")) }

    @After fun clear() { DeepLinks.pending.value?.let(DeepLinks::consume) }

    @Test fun coldLinkReturnsFromLoginToTheChosenTenantAndRequiresApproval() {
        open()
        rule.setContent { HappyApp(graph) }
        await("Continue with email")
        login()
        await("@acme")
        assertTrue(asked.none { it.contains("desktop-signin") })
        rule.onNodeWithText("@acme", substring = true).performClick()
        await("Lab Mac")
        rule.onNodeWithTag(DesktopSignInTags.COMPUTER).assertTextContains("Lab Mac")
        rule.onNodeWithTag(DesktopSignInTags.ACCOUNT).assertTextContains("Sam")
        rule.onNodeWithTag(DesktopSignInTags.SERVER).assertTextContains("@acme")
        assertDp("approval height", 50, rule.node(CloudTags.PRIMARY).bounds.height)
        assertDp("approval width", 280, rule.node(CloudTags.PRIMARY).bounds.width)
        assertEquals(1, asked.count { it.endsWith("/preview") })
        assertTrue(asked.none { it.endsWith("/approve") })
        rule.onNodeWithText("Approve").performClick()
        await("Sign-in approved")
        assertEquals(1, asked.count { it.endsWith("/approve") })
        // Nothing on this phone yet, and now signed in to Happy Cloud: on to its servers, not the first screen again.
        rule.onNodeWithText("Continue").performClick()
        rule.waitUntilAtLeastOneExists(hasTestTag(CloudTags.CREATE), 15_000)
        rule.onNodeWithText("Sign-in approved").assertDoesNotExist()
        assertEquals(1, asked.count { it.endsWith("/approve") })
    }

    @Test fun warmLinksCanReplaceAnOfferAndCancelWithoutApproval() {
        login()
        rule.setContent { HappyApp(graph) }
        await("Use Happy Cloud")
        open()
        await("@acme")
        rule.onNodeWithText("@acme", substring = true).performClick()
        await("Lab Mac")
        open(desktopLink + "=")
        await("This code is invalid")
        rule.onNodeWithText("OK").performClick()
        await("Use Happy Cloud")
        open()
        await("@acme")
        rule.onNodeWithText("Cancel").performClick()
        await("Use Happy Cloud")
        assertTrue(asked.none { it.endsWith("/approve") })
    }
}
