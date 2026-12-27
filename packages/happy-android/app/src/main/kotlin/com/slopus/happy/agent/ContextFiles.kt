package com.slopus.happy.agent

import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.media.ContentRange
import java.io.OutputStream

/** A Cloud task's read-only folder. Cluster resolves the conversation, including a subtask, to its owner. */
class ContextFiles(private val client: AgentClient, private val agentId: String) {
    companion object {
        const val ROOT = "/context"
        private const val CHUNK = 4L * 1024 * 1024
        private val strongTag = Regex("\"[!#-~]*\"")

        /** Only Markdown destinations are escaped. Tree entries and navigation paths are already decoded. */
        fun link(url: String): String? {
            if (!url.startsWith("$ROOT/") || url.length > HappyUrls.MAX_LENGTH || '?' in url || '#' in url) return null
            val relative = HappyUrls.decodePath(url.removePrefix("$ROOT/")) ?: return null
            return if (HappyUrls.validPath(relative)) "$ROOT/$relative" else null
        }

        fun valid(path: String): Boolean = path.startsWith("$ROOT/") && HappyUrls.validPath(path.removePrefix("$ROOT/"))
    }

    init {
        require(client.cloud && agentId.isNotBlank() && agentId != "." && agentId != "..")
    }

    /** A paged directory, restricted to its immediate children even on a malformed reply. */
    suspend fun tree(path: String, cursor: String?): WorkspaceFiles.Page {
        require(path == ROOT || valid(path))
        return WorkspaceFiles(client).tree(WorkspaceFiles.At.Context(agentId), path, cursor)
    }

    /** Keep the original bytes for PDF rendering and export. Bound each transport response even for large downloads. */
    suspend fun download(path: String, out: OutputStream) {
        require(valid(path))
        val route = "/v0/agents/${AgentClient.escape(agentId)}/file?path=${AgentClient.escape(path)}&download=true"
        var offset = 0L
        var total: Long? = null
        var tag: String? = null
        while (true) {
            val end = minOf(total ?: Long.MAX_VALUE, offset + CHUNK) - 1
            val headers = buildMap {
                put("Range", "bytes=$offset-$end")
                tag?.let { put("If-Range", it) }
            }
            val response = try {
                client.send("GET", route, headers = headers, category = RequestCategory.File)
            } catch (e: AgentApiException) {
                if (offset == 0L && e.status == 416 && e.contentRange == "bytes */0") return
                throw e
            }
            // On a changed If-Range validator the server can return the new file in full. Never append it.
            if (offset == 0L && response.status == 200) return out.write(response.body)
            if (response.status != 206) invalid()
            val range = response.headers["content-range"]?.let(ContentRange::parse) ?: invalid()
            val size = range.total ?: invalid()
            val etag = response.headers["etag"]
            if (range.start != offset || range.end > end || range.end >= size || range.end - offset + 1 != response.body.size.toLong() ||
                total != null && (total != size || tag != etag)) invalid()
            if (range.end + 1 < size) tag = etag?.takeIf(strongTag::matches) ?: invalid()
            out.write(response.body)
            offset = range.end + 1
            if (offset == size) return
            total = size
        }
    }

    private fun invalid(): Nothing = throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
}
