package com.slopus.happy.content

import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.chat.strings
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/*
 * A task on a Happy Cloud server may have content: a document, a todo list,
 * and whatever comes after them. It stays the ordinary task it is, its ID its
 * agent's, and says so in `about: { kind, id, format }`. Not the `rich_document`
 * and `todo` artifacts, which stay as they are under `/v0/artifacts`
 * ([com.slopus.happy.artifacts]).
 */

/** The flag that turns tasks with content on, among `GET /v0/config`'s `featureFlags`. */
const val DOCUMENTS_FEATURE_FLAG = "documents"

/**
 * The kinds of content this app can show, each in the [format] it was
 * written for. The one list of them: how each looks and what page shows it is
 * [com.slopus.happy.ui.content.look]'s, and how it is read and kept its own
 * module's ([com.slopus.happy.documents], [com.slopus.happy.todos]). A server
 * may have others, and newer formats: their tasks are the plain tasks they are.
 */
enum class ContentKind(val wire: String, val format: Long) {
    Document("document", 1), TodoList("todo_list", 1);

    companion object {
        /** The kind of `{ kind, format }`; null for one this app doesn't know, or not in that format. */
        fun of(said: JsonElement?): ContentKind? {
            val o = said.obj ?: return null
            val format = o["format"].long ?: return null
            return entries.firstOrNull { it.wire == o["kind"].str && it.format == format }
        }
    }
}

/** What a server offers: whether tasks have content at all, and the [kinds] it makes that this app knows, in its order. */
data class ContentOffer(val on: Boolean, val kinds: List<ContentKind> = emptyList()) {
    companion object {
        /** Of `GET /v0/config`'s `config`. */
        fun of(config: JsonObject): ContentOffer {
            if (config["featureFlags"].strings?.contains(DOCUMENTS_FEATURE_FLAG) != true) return ContentOffer(false)
            return ContentOffer(true, config[KINDS].arr.orEmpty().mapNotNull(ContentKind::of).distinct())
        }

        /** The config's list of the kinds offered, each `{ kind, format }`. */
        const val KINDS = "taskContentKinds"
    }
}
