package com.slopus.happy.pages

import androidx.compose.runtime.Immutable
import com.slopus.happy.artifacts.ArtifactSummary
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.long
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull

/**
 * One page: an artifact placed in the server's one shared tree of pages, at the top of the
 * sidebar (happy-cluster's docs/sidebar-folders-mentions-presence.md §2). [parentId] is the page
 * it sits under, null at the top level.
 */
@Immutable
data class PageNode(val artifactId: String, val parentId: String?, val addedBy: String? = null, val addedAt: Long = 0)

/** The tree as the server holds it: its pages in tree order, parents first, at [revision]. */
@Immutable
data class PageTree(val revision: Long, val nodes: List<PageNode>) {
    companion object {
        /** `{ "pages": { "revision", "nodes" } }`, as a read or a change's answer carries it; null for anything else. */
        fun parse(body: JsonElement?): PageTree? {
            val pages = body.obj?.get("pages").obj ?: return null
            val revision = pages["revision"].long ?: return null
            val nodes = pages["nodes"].arr ?: return null
            return PageTree(revision, nodes.mapNotNull { entry ->
                val node = entry.obj ?: return@mapNotNull null
                val parent = node["parentId"]
                PageNode(
                    node["artifactId"].str ?: return@mapNotNull null,
                    if (parent == null || parent is JsonNull) null else parent.str ?: return@mapNotNull null,
                    node["addedBy"].str,
                    node["addedAt"].long ?: 0,
                )
            })
        }
    }
}

/** A change to the tree made here: [Put] adds a page or moves it with its pages, [Remove] takes one out. */
sealed interface PageChange {
    val artifactId: String

    /** Under [parentId] (null: the top level), right after its page [afterId], or first for null. */
    data class Put(override val artifactId: String, val parentId: String?, val afterId: String?) : PageChange

    data class Remove(override val artifactId: String) : PageChange
}

/** The tree's pure arithmetic, as desktop's pages store does it, so a change shows before the server answers. */
object Pages {
    /** Pages nest this many levels at most (§2.1). */
    const val DEPTH = 8

    private fun childrenOf(nodes: List<PageNode>): LinkedHashMap<String?, MutableList<PageNode>> {
        val children = LinkedHashMap<String?, MutableList<PageNode>>()
        for (node in nodes) children.getOrPut(node.parentId) { ArrayList() } += node
        return children
    }

    /** The tree flat again, parents first; a page whose parent isn't in it is left out. */
    private fun flatten(children: Map<String?, List<PageNode>>): List<PageNode> {
        val out = ArrayList<PageNode>()
        fun walk(parentId: String?) {
            for (node in children[parentId].orEmpty()) {
                out += node
                walk(node.artifactId)
            }
        }
        walk(null)
        return out
    }

    /** [nodes] without [artifactId]'s page, its pages moved up into its place (§2.1). */
    fun without(nodes: List<PageNode>, artifactId: String): List<PageNode> {
        val node = nodes.firstOrNull { it.artifactId == artifactId } ?: return nodes
        val children = childrenOf(nodes)
        val moved = children.remove(artifactId).orEmpty().map { it.copy(parentId = node.parentId) }
        val siblings = children[node.parentId].orEmpty()
        val at = siblings.indexOf(node)
        children[node.parentId] = (siblings.subList(0, at) + moved + siblings.subList(at + 1, siblings.size)).toMutableList()
        return flatten(children)
    }

    /** [nodes] with [change] laid over them; one the tree can't hold (under itself, a parent not there) changes nothing. */
    fun apply(nodes: List<PageNode>, change: PageChange, now: Long): List<PageNode> {
        if (change is PageChange.Remove) return without(nodes, change.artifactId)
        change as PageChange.Put
        var at = change.parentId
        while (at != null) {
            if (at == change.artifactId) return nodes
            at = (nodes.firstOrNull { it.artifactId == at } ?: return nodes).parentId
        }
        val was = nodes.firstOrNull { it.artifactId == change.artifactId }
        val children = childrenOf(nodes)
        if (was != null) children[was.parentId]?.remove(was)
        val siblings = children.getOrPut(change.parentId) { ArrayList() }
        val after = change.afterId?.let { id -> siblings.indexOfFirst { it.artifactId == id }.takeIf { it >= 0 } ?: return nodes } ?: -1
        siblings.add(after + 1, PageNode(change.artifactId, change.parentId, was?.addedBy, was?.addedAt ?: now))
        return flatten(children)
    }

    /** How deep [artifactId]'s page sits, 0 at the top level; -1 for one not in the tree. */
    fun depthOf(nodes: List<PageNode>, artifactId: String): Int {
        var depth = -1
        var at: String? = artifactId
        while (at != null) {
            at = (nodes.firstOrNull { it.artifactId == at } ?: break).parentId
            depth++
        }
        return depth
    }

    /** Whether a new page fits under [parentId] (null: the top level) within [DEPTH] levels. */
    fun roomUnder(nodes: List<PageNode>, parentId: String?): Boolean = (if (parentId == null) 0 else depthOf(nodes, parentId) + 1) < DEPTH

    /**
     * The lines home shows: each page under its parent, indented by its depth, joined with its
     * artifact for its title and type; a folded page's pages are left out. A page whose
     * artifact isn't listed (yet) shows untitled.
     */
    fun lines(nodes: List<PageNode>, artifacts: Map<String, ArtifactSummary>, folded: Set<String>): List<PageLine> {
        val parents = nodes.mapNotNullTo(HashSet()) { it.parentId }
        val children = childrenOf(nodes)
        val out = ArrayList<PageLine>()
        fun walk(parentId: String?, depth: Int) {
            for (node in children[parentId].orEmpty()) {
                val artifact = artifacts[node.artifactId]
                val opens = node.artifactId in parents
                val shut = opens && node.artifactId in folded
                out += PageLine(node.artifactId, node.parentId, artifact?.title.orEmpty(), artifact?.type, depth, opens, shut)
                if (!shut) walk(node.artifactId, depth + 1)
            }
        }
        walk(null, 0)
        return out
    }
}

/** One page as home draws it: its artifact's [title] and [type], [depth] levels in, and whether it has pages and they are [folded]. */
@Immutable
data class PageLine(
    val artifactId: String,
    val parentId: String?,
    val title: String,
    val type: String?,
    val depth: Int,
    val hasPages: Boolean,
    val folded: Boolean,
)
