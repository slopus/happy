package com.slopus.happy.ui.conversation

import android.content.Intent
import android.content.pm.ResolveInfo
import android.content.pm.ServiceInfo
import androidx.browser.customtabs.CustomTabsIntent
import androidx.browser.customtabs.CustomTabsService
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.PreviewFixture
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import kotlinx.coroutines.CompletableDeferred
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PreviewActionTest {
    @get:Rule val rule = createComposeRule()

    @Test fun launchIsPinnedToACustomTabsBrowser() {
        lateinit var context: android.content.Context
        rule.setHappyContent { context = LocalContext.current }
        val browser = "com.android.chrome"
        val service = ResolveInfo().apply {
            serviceInfo = ServiceInfo().apply {
                packageName = browser
                name = "FakeCustomTabsService"
                applicationInfo = android.content.pm.ApplicationInfo().apply { packageName = browser }
            }
        }
        shadowOf(context.packageManager).addResolveInfoForIntent(
            Intent(CustomTabsService.ACTION_CUSTOM_TABS_CONNECTION).setPackage(browser), service,
        )
        val url = "${PreviewFixture.origin}_happy/launch#${PreviewFixture.token}"
        rule.runOnIdle { openPreviewTab(context, url, dark = false) }
        val intent = shadowOf(context.applicationContext as android.app.Application).nextStartedActivity
        assertEquals(browser, intent.`package`)
        assertTrue(intent.hasExtra(CustomTabsIntent.EXTRA_SESSION))
        assertEquals(url, intent.dataString)
    }

    @Test fun tappingFromHistoryChecksOnceAndMintsAFreshLinkEveryTime() {
        val fixture = PreviewFixture
        val row = fixture.row()
        val requests = mutableListOf<String>()
        val opened = mutableListOf<String>()
        val ready = CompletableDeferred<Unit>()
        val actions = ConversationRowActions(MessageCallbacks(), onRetryFailure = {}, loadMedia = { ByteArray(0) })
        rule.setHappyContent {
            val scope = rememberCoroutineScope()
            val opener = remember {
                PreviewOpener(scope, { method, path, body, _ ->
                    requests += "$method $path"
                    assertNull(body)
                    ready.await()
                    fixture.response(if (method == "GET") fixture.status else fixture.launch.replace("_Z-", if (opened.isEmpty()) "_Z-" else "_Y-"))
                }, { true }, opened::add)
            }
            CompositionLocalProvider(LocalPreviews provides opener) {
                ConversationRowView(row, userMessageBubblePalette(null, false), actions)
            }
        }
        val box = rule.node("conversation.preview").bounds
        assertDp("left", 16, box.left)
        assertDp("right", 395, box.right)
        assertDp("height", 50, box.bottom - box.top)
        assertEquals(0, requests.size)
        rule.onNodeWithText("Open preview · 5173").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("Opening…").performClick()
        rule.waitForIdle()
        assertEquals(1, requests.size)
        ready.complete(Unit)
        rule.waitForIdle()
        rule.onNodeWithText("Open preview · 5173").performClick()
        rule.waitForIdle()
        val path = "/v0/previews/${fixture.ID}"
        val pair = listOf("GET $path/status", "POST $path/launch")
        assertEquals(pair + pair, requests)
        val first = "${fixture.origin}_happy/launch#${fixture.token}"
        assertEquals(listOf(first, first.replace("_Z-", "_Y-")), opened)
    }
}
