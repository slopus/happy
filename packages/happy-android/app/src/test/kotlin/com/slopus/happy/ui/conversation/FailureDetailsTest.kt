package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import androidx.compose.foundation.layout.Column
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.FailureReason
import com.slopus.happy.conversation.FailureRequest
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.chat.MessageCallbacks
import com.slopus.happy.ui.chat.userMessageBubblePalette
import com.slopus.happy.ui.setHappyContent
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** A team endpoint's refusal: its card's Details say what was sent, and Copy takes them. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class FailureDetailsTest {
    @get:Rule val rule = createComposeRule()

    private val river = ConversationRow.Failure(
        "s1:failure", "s1",
        FailureReason.Said("The endpoint has no model named \"Kimi-K3.1-Pro\" (HTTP 404, model_not_found). Check the model name in the provider's settings."),
        retryable = true, resolved = false, kind = "provider_error",
        request = FailureRequest("https://api.river.ai/v1/responses", "Kimi-K3.1-Pro", 404, "model_not_found"),
    )

    @Test fun theCardSaysWhatWasSentAndCopiesIt() {
        rule.setHappyContent {
            val actions = ConversationRowActions(legacy = MessageCallbacks(), onRetryFailure = {}, loadMedia = { ByteArray(0) })
            Column { ConversationRowView(river, userMessageBubblePalette(null, false), actions) }
        }
        rule.onNodeWithText("Details").assertIsDisplayed()
        rule.onNodeWithText("Endpoint URL").assertIsDisplayed()
        rule.onNodeWithText("https://api.river.ai/v1/responses").assertIsDisplayed()
        rule.onNodeWithText("Model sent").assertIsDisplayed()
        rule.onNodeWithText("Kimi-K3.1-Pro").assertIsDisplayed()
        rule.onNodeWithText("404").assertIsDisplayed()
        rule.onNodeWithText("model_not_found").assertIsDisplayed()
        System.getenv("HAPPY_SHOTS_DIR")?.let(::File)?.let { dir ->
            dir.mkdirs()
            val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
            File(dir, "failure-details.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
        }
        rule.onNodeWithTag(ConversationRowTags.FAILURE_COPY).performClick()
        rule.onNodeWithText("Copied").assertIsDisplayed()
    }

    @Test fun anyOtherFailureHasNoDetails() {
        rule.setHappyContent {
            val actions = ConversationRowActions(legacy = MessageCallbacks(), onRetryFailure = {}, loadMedia = { ByteArray(0) })
            Column { ConversationRowView(river.copy(request = null), userMessageBubblePalette(null, false), actions) }
        }
        rule.onNodeWithTag(ConversationRowTags.FAILURE_DETAILS).assertDoesNotExist()
    }
}
