package com.slopus.happy.ui.connection

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import com.slopus.happy.agent.CloudConnection
import com.slopus.happy.agent.PluginProvider
import com.slopus.happy.conversation.ModeCatalog
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import java.io.ByteArrayOutputStream

/**
 * The model picker's groups and a plugin's providers as a Happy Cloud server
 * sends them, the same data as iOS's fixture: ChatGPT's two connections,
 * OpenAI and xAI keys, River AI's endpoint, and Happy's and Acme's plugin
 * providers with their pictures ([picture]). Acme is in `/v0/config` with
 * two models ([config]) for the picker, and not added yet
 * ([pluginProviders], `added = false`) for Add's sheet.
 */
object PluginProviderFixtures {
    const val HAPPY_LOGO = "fixture-happy-logo"
    const val ACME_LOGO = "fixture-acme-logo"
    private const val HAPPY_THUMBHASH = "pk4GHwLLbHuOdoiLdWm3iHiPxP3I3I8M"
    private const val ACME_THUMBHASH = "oCoLHwoKqHl3iYhxjdVYh2h3ms/o+YwO"

    private const val CHATGPT = """{"id":"subscription:chatgpt","name":"ChatGPT","kind":"subscription"}"""
    private const val HAPPY = """{"id":"plugin:happy","name":"Happy","kind":"plugin","image":{"digest":"$HAPPY_LOGO","mime":"image/png","thumbhash":"$HAPPY_THUMBHASH"}}"""
    private const val ACME = """{"id":"plugin:acme","name":"Acme","kind":"plugin","image":{"digest":"$ACME_LOGO","mime":"image/png","thumbhash":"$ACME_THUMBHASH"}}"""
    private const val HAPPY_IMAGE = """{"digest":"$HAPPY_LOGO","mime":"image/png","thumbhash":"$HAPPY_THUMBHASH"}"""
    private const val ACME_IMAGE = """{"digest":"$ACME_LOGO","mime":"image/png","thumbhash":"$ACME_THUMBHASH"}"""

    private val HAPPY_MODELS = listOf(
        "openai/gpt-6.3-astra" to "GPT-6.3 Astra",
        "openai/gpt-6.2-sol" to "GPT-6.2 Sol",
        "openai/gpt-6.1-terra" to "GPT-6.1 Terra",
        "google/gemini-4-neon" to "Gemini 4 Neon",
        "xai/grok-4.7" to "Grok 4.7",
        "moonshotai/kimi-k3.1-pro" to "Kimi K3.1 Pro",
        "deepseek/deepseek-v5" to "DeepSeek V5",
    ).map { (id, name) -> "happy-inference/$id" to name }
    private val ACME_MODELS = listOf(
        "acme-inference/acme/rocket-2" to "Acme Rocket 2",
        "acme-inference/acme/anvil-mini" to "Acme Anvil Mini",
        "acme-inference/acme/turbo" to "Acme Turbo",
    )

    private fun definitions(models: List<Pair<String, String>>) = models.joinToString(",") { (id, name) ->
        if (id.endsWith("gemini-4-neon")) """"$id":{"name":"$name","contextWindow":1048576,"efforts":["auto"],"defaultEffort":"auto"}"""
        else """"$id":{"name":"$name","efforts":["low","medium","high"],"defaultEffort":"medium"}"""
    }

    private fun refs(models: List<Pair<String, String>>) = models.joinToString(",") { (id, _) -> """{"id":"$id","enabled":true}""" }

    /** `GET /v0/config`: every model the connections list, River AI's endpoint, and both plugins' providers. */
    val config: JsonObject = Json.parseToJsonElement(
        """{"config":{
        "defaults":{"providerId":"codex","modelId":"openai/gpt-6.3-astra","permissionMode":"auto"},
        "models":{
            "openai/gpt-6.3-astra":{"name":"GPT-6.3 Astra","efforts":["low","medium","high","xhigh"],"defaultEffort":"high"},
            "openai/gpt-6.2-sol":{"name":"GPT-6.2 Sol","efforts":["low","medium","high"],"defaultEffort":"medium"},
            "openai/gpt-6.1-terra":{"name":"GPT-6.1 Terra","efforts":["low","medium","high"],"defaultEffort":"low"},
            "xai/grok-4.7":{"name":"Grok 4.7","efforts":["low","high"],"defaultEffort":"high"},
            "river-ai/moonshotai/Kimi-K3.1-Pro":{"name":"Kimi K3.1 Pro","efforts":["medium"],"defaultEffort":"medium","wire":"moonshotai/Kimi-K3.1-Pro"},
            ${definitions(HAPPY_MODELS)},
            ${definitions(ACME_MODELS.take(2))}
        },
        "providers":{
            "river-ai":{"name":"River AI","type":"openai_compatible","enabled":true,"protocol":"openai_responses",
                "models":[{"id":"river-ai/moonshotai/Kimi-K3.1-Pro","enabled":true,"wire":"moonshotai/Kimi-K3.1-Pro"}],
                "group":{"id":"custom:river-ai","name":"River AI","kind":"api"}},
            "happy-inference":{"name":"Happy","type":"openai_compatible","enabled":true,"models":[${refs(HAPPY_MODELS)}],"group":$HAPPY},
            "acme-inference":{"name":"Acme","type":"openai_compatible","enabled":true,"models":[${refs(ACME_MODELS.take(2))}],"group":$ACME}
        }}}""",
    ).jsonObject

    private fun pluginModels(models: List<Pair<String, String>>) = models.joinToString(",") { (id, name) ->
        """{"id":"$id","name":"$name","contextWindow":${if (id.endsWith("gemini-4-neon")) 1048576 else 400000}}"""
    }

    private fun ids(models: List<Pair<String, String>>) = models.joinToString(",") { "\"${it.first}\"" }

    /** `GET /v0/cloud/providers`: the connections, and the plugins' providers, Acme not added yet unless [acmeAdded]. */
    fun cloudProviders(acmeAdded: Boolean = false): JsonObject = Json.parseToJsonElement(
        """{
        "providers":[
            {"id":"codex","name":"Team","scope":"team","source":"tenant","vendors":["codex"],"models":["openai/gpt-6.3-astra","openai/gpt-6.2-sol"],"enabled":true,
                "credentialCount":1,"credentials":[{"id":"c1","vendor":"codex","kind":"oauth","label":"Steve","enabled":true,"state":"ready"}],"group":$CHATGPT},
            {"id":"private","name":"Personal","scope":"private","source":"tenant","vendors":["codex"],"models":["openai/gpt-6.3-astra"],"enabled":true,
                "credentialCount":1,"credentials":[{"id":"c2","vendor":"codex","kind":"oauth","label":"Kirill","enabled":true,"state":"ready"}],"group":$CHATGPT},
            {"id":"openai","name":"OpenAI","scope":"team","source":"tenant","vendors":["openai"],"models":["openai/gpt-6.1-terra"],"enabled":true,
                "credentialCount":1,"credentials":[{"id":"k1","vendor":"openai","kind":"api_key","label":"Production key","enabled":true,"state":"ready"}],
                "group":{"id":"api:openai","name":"OpenAI","kind":"api"}},
            {"id":"grok","name":"Grok","scope":"team","source":"tenant","vendors":["grok"],"models":["xai/grok-4.7"],"enabled":true,
                "credentialCount":1,"credentials":[{"id":"k2","vendor":"grok","kind":"api_key","label":"xAI key","enabled":true,"state":"ready"}],
                "group":{"id":"api:xai","name":"xAI","kind":"api"}}
        ],
        "pluginProviders":[
            {"id":"happy-inference","name":"Happy","pluginId":"happy","pluginName":"Happy Inference","models":[${pluginModels(HAPPY_MODELS)}],
                "modelIds":[${ids(HAPPY_MODELS)}],"canManage":true,"image":$HAPPY_IMAGE,"group":$HAPPY},
            {"id":"acme-inference","name":"Acme","pluginId":"acme","pluginName":"Acme AI","models":[${pluginModels(ACME_MODELS)}],
                "modelIds":[${if (acmeAdded) ids(ACME_MODELS.take(2)) else ""}],"canManage":true,"image":$ACME_IMAGE,"group":$ACME}
        ]}""",
    ).jsonObject

    val connections: List<CloudConnection>
        get() = cloudProviders()["providers"]!!.jsonArray.mapNotNull { CloudConnection.parse(it.jsonObject) }

    fun pluginProviders(acmeAdded: Boolean = false): List<PluginProvider> =
        cloudProviders(acmeAdded)["pluginProviders"]!!.jsonArray.mapNotNull { PluginProvider.parse(it.jsonObject) }

    /** The picker's catalog on Happy Cloud: the connections, then River AI's endpoint and the plugins' providers. */
    val catalog: ModeCatalog get() = ModeCatalog.withConnections(ModeCatalog.parse(config), connections)

    /** A picture's bytes by its path: Happy's yellow square with a smile, Acme's red one with a white triangle. */
    fun picture(path: String): ByteArray {
        val bitmap = Bitmap.createBitmap(96, 96, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bitmap)
        fun paint(color: Long) = Paint(Paint.ANTI_ALIAS_FLAG).apply { this.color = color.toInt() }
        when (path.substringAfterLast('/')) {
            HAPPY_LOGO -> {
                canvas.drawRoundRect(RectF(0f, 0f, 96f, 96f), 21f, 21f, paint(0xFFFFD60A))
                val ink = paint(0xFF000000)
                canvas.drawCircle(34f, 39f, 7f, ink)
                canvas.drawCircle(62f, 39f, 7f, ink)
                val smile = paint(0xFF000000).apply { style = Paint.Style.STROKE; strokeWidth = 8f; strokeCap = Paint.Cap.ROUND }
                canvas.drawArc(RectF(27f, 37f, 69f, 72f), 20f, 140f, false, smile)
            }
            ACME_LOGO -> {
                canvas.drawColor(0xFFE5342B.toInt())
                canvas.drawPath(Path().apply { moveTo(48f, 19f); lineTo(78f, 75f); lineTo(18f, 75f); close() }, paint(0xFFFFFFFF))
            }
            else -> throw IllegalArgumentException(path)
        }
        return ByteArrayOutputStream().also { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }.toByteArray()
    }
}
