package com.slopus.happy.connection

import com.slopus.happy.genui.Action
import com.slopus.happy.genui.GenUi
import com.slopus.happy.genui.IconName
import com.slopus.happy.genui.RenderDocument
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/** The Gen UI is presentation only. Each press is bound to an option by position, never by text. */
@ConsistentCopyVisibility
data class OnboardingQuestion internal constructor(
    val awaiting: String,
    val document: RenderDocument,
    private val rows: Map<String, ChatOption>,
) {
    fun permits(action: Action) = rows.values.any { action == Action.Message(it.label) }
    fun option(key: String, action: Action) = rows[key]?.takeIf { action == Action.Message(it.label) }
}

/** Accept the compiler's box → list → press → row → plain label structure. Check the
 * original JSON before the tolerant Gen UI reader drops unknown children or fields. */
internal fun questionUi(body: JsonObject, input: ChatInput): OnboardingQuestion? {
    if (body.word("status") != "waiting" || input !is ChatInput.Options) return null
    val awaiting = body.word("awaiting")?.takeIf { it.isNotBlank() } ?: return null
    val options = input.options
    if (options.isEmpty() || options.distinctBy { it.id }.size != options.size) return null
    val raw = body["question_ui"] as? JsonObject ?: return null
    val root = raw.word("root") ?: return null
    val elements = raw["elements"] as? JsonObject ?: return null
    if (raw.containsKey("viewers") || elements.size > 4000) return null
    val remaining = elements.toMutableMap()
    fun take(key: String, type: String): Pair<JsonObject, List<String>>? {
        val element = remaining.remove(key) as? JsonObject ?: return null
        if (key.isEmpty() || element.word("type") != type || "slots" in element) return null
        val props = element["props"] as? JsonObject ?: return null
        val children = element["children"] ?: return props to emptyList()
        if (children !is JsonArray) return null
        return props to children.map { (it as? JsonPrimitive)?.takeIf { p -> p.isString }?.content ?: return null }
    }
    val (box, list) = take(root, "box") ?: return null
    if (box.isNotEmpty() || list.size != 1) return null
    val (layout, presses) = take(list.single(), "box") ?: return null
    if (layout.word("divide") != "full" || "direction" in layout || presses.size != options.size) return null
    val rows = mutableMapOf<String, ChatOption>()
    for ((key, option) in presses.zip(options)) {
        if (option.id.isEmpty() || option.label.isEmpty()) return null
        val (press, row) = take(key, "press") ?: return null
        val text = JsonPrimitive(option.label)
        if (press.word("role") != "item" || press.word("group") != root || row.size != 1 ||
            press["action"] != JsonObject(mapOf("type" to JsonPrimitive("message"), "text" to text))) return null
        val (style, parts) = take(row.single(), "box") ?: return null
        if (style.word("direction") != "row" || style.word("role") != "item" || parts.size !in 2..3) return null
        if (parts.size == 3) {
            val (icon, children) = take(parts.first(), "icon") ?: return null
            if (children.isNotEmpty() || icon.word("role") != "leading" || IconName.of(icon.word("name")) == null) return null
        }
        val labels = take(parts[parts.size - 2], "box")?.second ?: return null
        val (label, empty) = take(labels.singleOrNull() ?: return null, "text") ?: return null
        if (empty.isNotEmpty() || label.word("role") != "item" ||
            label["spans"] != JsonArray(listOf(JsonObject(mapOf("text" to text))))) return null
        val (chevron, tail) = take(parts.last(), "icon") ?: return null
        if (chevron.word("name") != "chevron-right" || tail.isNotEmpty()) return null
        rows[key] = option
    }
    if (remaining.isNotEmpty()) return null
    val document = GenUi.document(raw)
    if (document.root != root || document.elements.size != elements.size) return null
    return OnboardingQuestion(awaiting, document.copy(fallback = null), rows)
}

private fun JsonObject.word(key: String) = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
