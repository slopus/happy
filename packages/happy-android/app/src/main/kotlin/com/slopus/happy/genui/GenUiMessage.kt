package com.slopus.happy.genui

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyUrls
import java.net.URI
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull

/**
 * One picture a `gen_ui` card showed (the presentation's `images`): the
 * render document names it `media/<n>`, and its bytes are the call's media
 * item [index] (`GET /v0/agents/:agent/tool-calls/:call/media/:n`).
 */
@Immutable
data class GenUiPicture(
    val file: String,
    val index: Int,
    val mimeType: String,
    val size: Long?,
    val width: Int?,
    val height: Int?,
    val thumbhash: String?,
    /** It holds more than one frame. */
    val animated: Boolean = false,
) {
    companion object {
        private val FILE = Regex("media/(0|[1-9][0-9]{0,3})")

        /** Whether [file] names a stored file, `media/<n>`. */
        fun isFile(file: String): Boolean = FILE.matches(file)

        /** The presentation's `images`, each by its file; an entry that doesn't name `media/<n>` is left out. */
        fun list(value: JsonElement?): Map<String, GenUiPicture> =
            (value as? JsonArray).orEmpty().mapNotNull { item ->
                val o = item as? JsonObject ?: return@mapNotNull null
                val file = (o["file"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return@mapNotNull null
                val index = FILE.matchEntire(file)?.groupValues?.get(1)?.toInt() ?: return@mapNotNull null
                fun number(key: String) = (o[key] as? JsonPrimitive)?.takeIf { !it.isString }?.contentOrNull?.toDoubleOrNull()
                GenUiPicture(
                    file, index,
                    (o["mimeType"] as? JsonPrimitive)?.contentOrNull.orEmpty(),
                    number("size")?.toLong(), number("width")?.toInt(), number("height")?.toInt(),
                    (o["thumbhash"] as? JsonPrimitive)?.takeIf { it.isString }?.content,
                    (o["animated"] as? JsonPrimitive)?.booleanOrNull == true,
                )
            }.associateBy { it.file }
    }
}

/** Direct results have no artifact authority; their only files are the pictures the call showed. */
object GenUiMessage {
    /** The tool whose card the server records with its call, so its secret form saves through the call (API.md "Inline cards"). */
    const val REQUEST_SECRET = "request_secret"

    /**
     * [value]'s render document. A picture must be one the call showed
     * ([pictures], `media/<n>`); a document naming any other file keeps
     * only its fallback, so no unresolved path reaches the renderer.
     */
    fun document(value: JsonElement?, pictures: Set<String> = emptySet()): RenderDocument {
        val obj = value as? JsonObject
        val version = (obj?.get("genuiRender") as? JsonPrimitive)?.intOrNull
        val fallback = (obj?.get("fallback") as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() } ?: "Gen UI"
        val elements = obj?.get("elements") as? JsonObject
        if (obj == null || version != 1 || (elements?.size ?: 0) > 4000) {
            return RenderDocument(fallback, null, emptyMap(), emptyMap())
        }
        if (obj.toString().toByteArray(Charsets.UTF_8).size > 4 * 1024 * 1024) return RenderDocument(fallback, null, emptyMap(), emptyMap())
        val document = GenUi.document(obj).copy(fallback = fallback)
        val files = document.elements.values.filterIsInstance<Element.Image>().map { it.file } + document.viewers.values.flatten().map { it.file } +
            document.elements.values.filterIsInstance<Element.Input>().flatMap { input -> input.options.mapNotNull { it.image?.file } }
        if (files.any { it !in pictures }) {
            return RenderDocument(fallback, null, emptyMap(), emptyMap())
        }
        return document
    }

    /**
     * Whether direct Gen UI runs [action]: `message`, `copy`, an `open` of a
     * plain https address or a Happy link ([happyLink]), `billing`, and
     * `plugin` where the host allows opening plugin pages ([plugins]), and
     * `open_link` where the server's links are on ([links]).
     * `secret`, `cluster_secret` and `tool` never: a recorded inline card's
     * `cluster_secret` is its host's to enable.
     */
    fun enables(action: Action, plugins: Boolean = false, links: Boolean = false): Boolean = when (action) {
        is Action.Message, is Action.Copy, is Action.Billing -> true
        is Action.Plugin -> plugins
        is Action.OpenLink -> links
        is Action.Open -> safeHttps(action.url) || happyLink(action.url)
        else -> false
    }

    /** A credential-free https address with a host, no whitespace, controls or backslashes. */
    fun safeHttps(url: String): Boolean = runCatching {
        val parsed = URI(url)
        url.startsWith("https://", ignoreCase = true) && url.none { it.isWhitespace() || it.isISOControl() || it == '\\' } &&
            parsed.scheme.equals("https", ignoreCase = true) && !parsed.host.isNullOrEmpty() && parsed.rawUserInfo == null
    }.getOrDefault(false)

    /**
     * A Happy link a card may open (GEN_UI.md "Actions and links", by
     * happyLinks' grammar): an artifact (with `?version`), agent, workspace,
     * project, surface, user, a workspace's service, an agent's or
     * workspace's file, or a settings page. Never an instance link,
     * `happy-file:` or anything malformed.
     */
    fun happyLink(url: String): Boolean {
        if (!url.startsWith("happy://")) return false
        val parsed = HappyUrls.parse(url) ?: return false
        return parsed.instanceId == null && parsed.link !is HappyLink.Channel
    }
}
