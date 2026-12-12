package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.CustomProvider
import com.slopus.happy.agent.EndpointModel
import com.slopus.happy.agent.EndpointModelList
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * The custom endpoint form filled in as River AI's owner would, its models
 * read from the endpoint and one picked, or the key turned away; written
 * only when HAPPY_SHOTS_DIR is set.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = "w411dp-h1500dp-xxhdpi")
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class CustomEndpointShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)

    private val river = listOf(
        "GLM-5.3", "Qwen/Qwen3.5-9B", "Qwen/Qwen3.8-27B-FP8", "deepseek-ai/DeepSeek-V4.1-Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017",
        "moonshotai/Kimi-K3", "moonshotai/Kimi-K3.1-Pro", "nvidia/NVIDIA-Nemotron-3.5-Super-VL-120B-A12B-NVFP4", "zai-org/GLM-5.3-Flash",
    )

    private fun form(name: String, read: EndpointModelList, pick: String?) {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent { CloudCustomScreen(SecretPhase.Editing, onSubmit = {}, onRetry = {}, onBack = {}, readModels = { _, _ -> read }) }
        fun field(problem: CustomProvider.Problem) = rule.onNodeWithTag(CloudProvidersTags.customField(problem))
        field(CustomProvider.Problem.Name).performTextInput("River AI")
        field(CustomProvider.Problem.BaseUrl).performTextInput("https://api.river.ai/v1")
        field(CustomProvider.Problem.ApiKey).performTextInput("rk-live-0000000000000000")
        rule.onNodeWithTag(CloudProvidersTags.LOAD_MODELS).performClick()
        rule.waitForIdle()
        if (pick != null) rule.onNodeWithTag(CloudProvidersTags.model(pick)).performClick()
        rule.waitForIdle()
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun riversModelsPicked() = form("custom-endpoint-river", EndpointModelList.Models(river.map { EndpointModel(it) }), "moonshotai/Kimi-K3.1-Pro")

    @Test fun theKeyTurnedAway() = form(
        "custom-endpoint-refused",
        EndpointModelList.Refused("unauthorized", "The endpoint refused the API key (HTTP 401). Check the key and try again."),
        null,
    )
}
