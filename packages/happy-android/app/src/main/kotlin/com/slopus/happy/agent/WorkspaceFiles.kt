package com.slopus.happy.agent

import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.RequestCategory
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull

/**
 * A Happy Agent workspace's folder, read through the agent API (API.md
 * "Files"; desktop's `happyAgentClient.ts` `workspaceFileTreeRead`). Paths are workspace-relative
 * except [At.Context]'s absolute paths. Bytes move on the [RequestCategory.File] clients.
 */
class WorkspaceFiles(private val client: AgentClient, private val io: CoroutineDispatcher = Dispatchers.IO) {
    /**
     * Whose folder is read: a workspace on a computer, or on Happy Cloud,
     * which has no workspaces, a conversation's root agent on the computer
     * it is on (`/v0/agents/:id/file-tree`, desktop's `happyAgentCloudFileTreeRead`).
     */
    sealed interface At {
        /** The routes' path before `/file-tree` and `/file`. */
        val root: String
        /** What every one of its reads asks besides. */
        val query: List<String>

        data class Workspace(val id: String) : At {
            override val root get() = "/v0/workspaces/${AgentClient.escape(id)}"
            override val query get() = emptyList<String>()
        }

        data class Agent(val agentId: String, val computerId: String) : At {
            override val root get() = "/v0/agents/${AgentClient.escape(agentId)}"
            override val query get() = listOf("computerId=${AgentClient.escape(computerId)}")
        }

        /** Cloud's task storage is independent of any attached computer. */
        data class Context(val agentId: String) : At {
            override val root get() = "/v0/agents/${AgentClient.escape(agentId)}"
            override val query get() = emptyList<String>()
        }
    }

    /** A Happy Cloud conversation with no computer attached: no folder to read, so nothing is asked. */
    class NoCompute : Exception()

    /** One entry of a directory listing: a file or a folder (symlinks read as files, as desktop's do). */
    data class Entry(val name: String, val path: String, val directory: Boolean, val size: Long)

    /** One page of a directory, by name; [nextCursor] reads the rest. */
    data class Page(val entries: List<Entry>, val nextCursor: String?)

    /** A file's bytes as the agent read them, and the hash a write would be guarded by. */
    class File(val bytes: ByteArray, val hash: String)

    /** The agent refused to send a file over its size limit (413). */
    class TooLarge : Exception()

    /**
     * `GET /v0/workspaces/:id/file-tree`: one directory level ([path] empty
     * for the root), a page of up to 500 at a time. `.git` and entries that
     * are neither files nor folders are left out, as desktop leaves them.
     */
    suspend fun tree(workspaceId: String, path: String, cursor: String? = null): Page = tree(At.Workspace(workspaceId), path, cursor)

    suspend fun tree(at: At, path: String, cursor: String? = null): Page {
        if (at is At.Context) require(client.cloud && (path == ContextFiles.ROOT || ContextFiles.valid(path)))
        val query = buildList {
            addAll(at.query)
            if (path.isNotEmpty()) add("path=${AgentClient.escape(path)}")
            if (cursor != null) add("cursor=${AgentClient.escape(cursor)}")
            add("limit=500")
        }.joinToString("&")
        val body = obj(client.send("GET", "${at.root}/file-tree?$query").text) ?: throw invalid()
        val entries = runCatching {
            body["entries"]!!.jsonArray.mapNotNull { element ->
                val entry = element.jsonObject
                val name = entry.string("name") ?: return@mapNotNull null
                val type = entry.string("type")
                if (name == ".git" || type == "other" || type == null) return@mapNotNull null
                val child = entry.string("path") ?: return@mapNotNull null
                if (at is At.Context && (type != "file" && type != "directory" || !ContextFiles.valid(child) ||
                        child.substringBeforeLast('/') != path || child.substringAfterLast('/') != name)) return@mapNotNull null
                Entry(name, child, type == "directory", (entry["size"] as? JsonPrimitive)?.longOrNull ?: 0)
            }
        }.getOrElse { throw invalid() }
        return Page(entries, body.string("nextCursor"))
    }

    /** `GET /v0/workspaces/:id/file` (or [At.Agent]'s): the file's bytes; [TooLarge] past the agent's limit. */
    suspend fun read(workspaceId: String, path: String): File = read(At.Workspace(workspaceId), path)

    suspend fun read(at: At, path: String): File {
        if (at is At.Context) require(client.cloud && ContextFiles.valid(path))
        val body = obj(fileResponse(at, path).text) ?: throw invalid()
        val content = body.string("content") ?: throw invalid()
        val bytes = withContext(io) { runCatching { java.util.Base64.getMimeDecoder().decode(content) }.getOrNull() } ?: throw invalid()
        return File(bytes, body.string("hash").orEmpty())
    }

    private suspend fun fileResponse(at: At, path: String) = try {
        client.send("GET", "${at.root}/file?${(at.query + "path=${AgentClient.escape(path)}").joinToString("&")}", category = RequestCategory.File)
    } catch (e: AgentApiException) {
        if (e.status == 413) throw TooLarge() else throw e
    }

    private fun invalid() = AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)

    private fun obj(text: String): JsonObject? = runCatching { AgentClient.json.parseToJsonElement(text) as? JsonObject }.getOrNull()
}
