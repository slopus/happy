package com.slopus.happy.handbook

import androidx.compose.runtime.Immutable
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.bool
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonObject

/**
 * One folder of the team's handbook as `GET /v0/handbook` lists it
 * (happy-cluster `hc_handbook::folders::to_api`). A [private] one is the
 * reader's own tree, which nobody else sees.
 */
@Immutable
data class HandbookFolder(
    val id: String,
    val parentId: String?,
    val name: String,
    val order: String,
    val private: Boolean,
) {
    companion object {
        fun parse(json: JsonObject): HandbookFolder? {
            val id = json["id"].str ?: return null
            return HandbookFolder(id, json["parentId"].str, json["name"].str.orEmpty(), json["order"].str.orEmpty(), json["private"].bool == true)
        }
    }
}

/**
 * One page of the handbook (an item, `hc_handbook::items::View::to_api`):
 * where it stands, what it is about and its flags. An edit takes effect by
 * itself; [pending] is the rare page whose latest text agents don't follow
 * yet, and [publishError] the limit that keeps it so, by the server's code.
 */
@Immutable
data class HandbookItem(
    val id: String,
    val folderId: String?,
    val title: String,
    val description: String,
    val alwaysInContext: Boolean,
    val security: Boolean,
    val order: String,
    val private: Boolean,
    val pending: Boolean,
    val publishError: String?,
    val updatedAt: Long,
    /** The latest text's place in the page's edits, to read one agents don't follow yet. */
    val draftSeq: Long?,
    /** The latest revision agents follow; null where there is none. */
    val revision: Int?,
) {
    /** Whether agents follow something older than the page's latest text, or nothing of it. */
    val behind: Boolean get() = pending || publishError != null

    companion object {
        /** The [publishError] of the always-in-context pages, together over their limit. */
        const val CONTEXT_LIMIT = "handbook_budget"

        /** The [publishError] of the security documents, together over their limit. */
        const val SECURITY_LIMIT = "security_budget"

        fun parse(json: JsonObject): HandbookItem? {
            val id = json["id"].str ?: return null
            if (json["removedAt"].long != null) return null
            return HandbookItem(
                id = id,
                folderId = json["folderId"].str,
                title = json["title"].str.orEmpty(),
                description = json["description"].str.orEmpty(),
                alwaysInContext = json["alwaysInContext"].bool == true,
                security = json["security"].bool == true,
                order = json["order"].str.orEmpty(),
                private = json["private"].bool == true,
                pending = json["pending"].bool == true,
                publishError = json["publishError"].obj?.let { it["code"].str.orEmpty() },
                updatedAt = json["updatedAt"].long ?: 0L,
                draftSeq = json["draftSeq"].long,
                revision = json["applied"].obj?.get("revision").long?.toInt(),
            )
        }
    }
}

/** The handbook as the reader sees it: the team's folders and pages, and their own private tree. */
@Immutable
data class HandbookTree(val folders: List<HandbookFolder>, val items: List<HandbookItem>) {
    fun item(id: String): HandbookItem? = items.firstOrNull { it.id == id }

    companion object {
        const val PATH = "/v0/handbook"
        fun itemPath(id: String) = "$PATH/${AgentClient.escape(id)}"

        /** `{ folders, items }`; null when it isn't the handbook's answer. */
        fun parse(json: JsonObject): HandbookTree? {
            val folders = json["folders"].arr ?: return null
            val items = json["items"].arr ?: return null
            return HandbookTree(
                folders.mapNotNull { it.obj?.let(HandbookFolder::parse) },
                items.mapNotNull { it.obj?.let(HandbookItem::parse) },
            )
        }

        /** The events after which the list is read again. */
        fun changes(type: String): Boolean = type.startsWith("handbook.")
    }
}

/** One page as `GET /v0/handbook/:id` answers it: its Markdown, the latest text. */
@Immutable
data class HandbookText(val item: HandbookItem, val markdown: String) {
    companion object {
        fun parse(json: JsonObject): HandbookText? {
            val item = json["item"].obj?.let(HandbookItem::parse) ?: return null
            val markdown = json["markdown"].str ?: return null
            return HandbookText(item, markdown)
        }
    }
}

/**
 * One section of the handbook's home: pages in no folder ([Kind.Loose],
 * untitled), a team category, a top-level folder with every page under it
 * ([Kind.Category], titled with its name), or the reader's own private tree
 * ([Kind.Private]), last.
 */
@Immutable
data class HandbookSection(val key: String, val kind: Kind, val title: String, val items: List<HandbookItem>) {
    enum class Kind { Loose, Category, Private }

    companion object {
        /**
         * The home's sections, read down the screen: the pages in no
         * folder, then each top-level team folder in the server's order with
         * the pages of it and of the folders under it (depth first), then the
         * reader's private tree. A section with no page is left out. [query]
         * keeps the pages whose title or description holds it, ignoring case.
         */
        fun of(tree: HandbookTree, query: String = ""): List<HandbookSection> {
            val needle = query.trim()
            fun shown(item: HandbookItem) = needle.isEmpty() || item.title.contains(needle, ignoreCase = true) || item.description.contains(needle, ignoreCase = true)
            val children = tree.folders.groupBy { it.parentId }.mapValues { (_, list) -> list.sortedWith(compareBy({ it.order }, { it.id })) }
            val pages = tree.items.groupBy { it.folderId }.mapValues { (_, list) -> list.sortedWith(compareBy({ it.order }, { it.id })) }
            val known = tree.folders.mapTo(HashSet()) { it.id }
            fun under(folder: HandbookFolder, seen: MutableSet<String> = HashSet()): List<HandbookItem> {
                if (!seen.add(folder.id)) return emptyList()
                return pages[folder.id].orEmpty() + children[folder.id].orEmpty().flatMap { under(it, seen) }
            }
            val sections = ArrayList<HandbookSection>()
            // A page whose folder the reader can't see stands with the loose ones.
            val loose = tree.items.filter { it.folderId == null || it.folderId !in known }.sortedWith(compareBy({ it.order }, { it.id }))
            sections += HandbookSection("loose", Kind.Loose, "", loose.filter(::shown))
            val roots = children[null].orEmpty()
            for (folder in roots.filter { !it.private }) sections += HandbookSection(folder.id, Kind.Category, folder.name, under(folder).filter(::shown))
            for (folder in roots.filter { it.private }) sections += HandbookSection(folder.id, Kind.Private, folder.name, under(folder).filter(::shown))
            return sections.filter { it.items.isNotEmpty() }
        }
    }
}
