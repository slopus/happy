package com.slopus.happy.content

import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.chat.strings
import com.slopus.happy.quests.QUESTS_FEATURE_FLAG
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/*
 * A task on a Happy Cloud server may have content: a document, a todo list,
 * an artifact, and whatever comes after them. It stays the ordinary task it is, its ID its
 * agent's, and says so in `about: { kind, id, format }`. Not the `rich_document`
 * and `todo` artifacts, which stay as they are under `/v0/artifacts`
 * ([com.slopus.happy.artifacts]).
 */

/** The flag that turns documents and todo lists that are tasks on, among `GET /v0/config`'s `featureFlags`. */
const val DOCUMENTS_FEATURE_FLAG = "documents"

/** The flag that turns artifacts that tasks hold on: agents' alone to make, so no config offers them ([ContentOffer.kinds]). */
const val TASK_ARTIFACTS_FEATURE_FLAG = "task_artifacts"

/**
 * The kinds of content this app can show, each in the [format] it was
 * written for. The one list of them: how each looks and what page shows it is
 * [com.slopus.happy.ui.content.look]'s, and how it is read and kept its own
 * module's ([com.slopus.happy.documents], [com.slopus.happy.todos], [com.slopus.happy.artifacts]). A server
 * may have others, and newer formats: their tasks are the plain tasks they are.
 * [flag] alone, among the config's `featureFlags`, turns a kind on: a server
 * may have any of them without the others.
 */
enum class ContentKind(val wire: String, val format: Long, val flag: String) {
    Document("document", 1, DOCUMENTS_FEATURE_FLAG), TodoList("todo_list", 1, DOCUMENTS_FEATURE_FLAG),
    /** Its task's name, picture and owner are all of it: it has no routes of its own, so nothing is ever asked for it. */
    Quest("quest", 1, QUESTS_FEATURE_FLAG),
    /** The task holds it, under its own routes and never in the catalog ([com.slopus.happy.artifacts.ArtifactSource.Task]). */
    Artifact("artifact", 1, TASK_ARTIFACTS_FEATURE_FLAG);

    companion object {
        /** The kind of `{ kind, format }`; null for one this app doesn't know, or not in that format. */
        fun of(said: JsonElement?): ContentKind? {
            val o = said.obj ?: return null
            val format = o["format"].long ?: return null
            return entries.firstOrNull { it.wire == o["kind"].str && it.format == format }
        }
    }
}

/** What a server offers of what this app knows: the kinds a task's content shows as, each by its own flag ([on]), and the [kinds] it makes, in its order. */
data class ContentOffer(val on: Set<ContentKind>, val kinds: List<ContentKind> = emptyList()) {
    companion object {
        /** Of `GET /v0/config`'s `config`. */
        fun of(config: JsonObject): ContentOffer {
            val flags = config["featureFlags"].strings.orEmpty()
            val on = ContentKind.entries.filterTo(LinkedHashSet()) { it.flag in flags }
            return ContentOffer(on, config[KINDS].arr.orEmpty().mapNotNull(ContentKind::of).filter { it in on }.distinct())
        }

        /** The config's list of the kinds offered, each `{ kind, format }`. */
        const val KINDS = "taskContentKinds"
    }
}
