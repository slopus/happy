package com.slopus.happy.artifacts

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.decode
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.num
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import com.slopus.happy.connection.AgentConnectionException
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.TransportResponse
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

/** The artifact was deleted: its tombstone stays, but its versions and files no longer read (API.md). */
class ArtifactGoneException : Exception("artifact deleted")

/** The artifact was answered and can't be shown: a version this app can't read, or a file past what it takes. Asking again won't change it. */
class ArtifactUnreadableException : Exception("artifact unreadable")

/**
 * The artifact routes a device token may use (API.md "Artifacts"), as iOS's
 * `AgentClient` reads them: a version's manifest, one file whole or a range
 * of it, and the catalog's pages. What is read is of an [ArtifactSource];
 * what is made, renamed or deleted is the catalog's alone.
 */
open class ArtifactClient(private val client: AgentClient) {
    /** One version, null for the latest. A 404 is [ArtifactGoneException]. */
    open suspend fun version(source: ArtifactSource, number: Int?): ArtifactVersion {
        val answer = try {
            client.decode<JsonObject>("GET", "${source.route}/versions/${number?.toString() ?: "latest"}")
        } catch (e: AgentApiException) {
            if (e.status == 404 || e.status == 410) throw ArtifactGoneException()
            // A tombstone's versions may be refused another way: its entry says it was deleted.
            if (e.status in 400..499 && runCatching { isDeleted(artifact(source)) }.getOrDefault(false)) throw ArtifactGoneException()
            throw e
        }
        return ArtifactVersion.parse(answer["version"].obj) ?: throw ArtifactUnreadableException()
    }

    /** One page of the catalog, at most [limit] artifacts, from [pageCursor]. */
    open suspend fun catalog(pageCursor: String? = null, limit: Int = ArtifactCatalogFeed.PAGE_SIZE): JsonObject =
        client.decode("GET", "/v0/artifacts?limit=$limit" + (pageCursor?.let { "&pageCursor=${AgentClient.escape(it)}" } ?: ""))

    /** One page of an artifact's versions, newest first, and the next page's cursor (`GET .../versions`). */
    open suspend fun versions(source: ArtifactSource, pageCursor: String? = null, limit: Int = 50): Pair<List<ArtifactVersion>, String?> {
        val answer = try {
            client.decode<JsonObject>("GET", "${source.route}/versions?limit=$limit" + (pageCursor?.let { "&pageCursor=${AgentClient.escape(it)}" } ?: ""))
        } catch (e: AgentApiException) {
            if (e.status == 404) throw ArtifactGoneException()
            throw e
        }
        return answer["versions"].arr.orEmpty().mapNotNull { ArtifactVersion.parse(it.obj) } to answer["nextPageCursor"].str
    }

    /**
     * Deletes the artifact, leaving its tombstone (`POST /v0/artifacts/:id/delete`):
     * it names the version it deletes (`If-Match`), and one that lost a race
     * reads the newer version and deletes that. Already deleted is done.
     */
    open suspend fun delete(artifactId: String) {
        val path = "/v0/artifacts/${AgentClient.escape(artifactId)}"
        repeat(2) { attempt ->
            val version = artifact(ArtifactSource.Catalog(artifactId))["version"].str ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
            try {
                client.send("POST", "$path/delete", JsonObject(emptyMap()), headers = mapOf("If-Match" to version))
                return
            } catch (e: AgentApiException) {
                if (e.status != 409 || attempt == 1) throw e
            }
        }
    }

    /**
     * Makes an empty todo list, document or calendar ([CollaborativeType])
     * named [title] (`POST /v0/artifacts`, API.md "Collaborative
     * artifacts"); [id] is the retry key, so a repeat answers the artifact
     * made the first time. Answers the artifact object.
     */
    open suspend fun create(type: String, title: String, id: String = AgentClient.newId()): JsonObject =
        client.decode<JsonObject>("POST", "/v0/artifacts", buildJsonObject {
            put("id", id)
            put("type", type)
            put("title", title)
            put("mutationId", AgentClient.newId())
        })["artifact"].obj ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)

    /** Renames the artifact, its next minor version (`PATCH /v0/artifacts/:id` with `title`); answers the artifact. */
    open suspend fun rename(artifactId: String, title: String): JsonObject {
        val mutationId = AgentClient.newId()
        return matching(artifactId) { version ->
            client.decode("PATCH", "/v0/artifacts/${AgentClient.escape(artifactId)}", buildJsonObject {
                put("title", title)
                put("mutationId", mutationId)
            }, headers = mapOf("If-Match" to version))
        }
    }

    /** Sets the artifact's picture from [image] (PNG, JPEG or WebP), making no version (`PUT .../image`); answers the artifact. */
    open suspend fun setImage(artifactId: String, image: ByteArray): JsonObject {
        val mutationId = AgentClient.newId()
        val data = java.util.Base64.getEncoder().encodeToString(image)
        return matching(artifactId) { version ->
            client.decode("PUT", "/v0/artifacts/${AgentClient.escape(artifactId)}/image", buildJsonObject {
                put("data", data)
                put("mutationId", mutationId)
            }, headers = mapOf("If-Match" to version))
        }
    }

    /**
     * Puts [change] as the artifact's avatar, an icon, art or emoji as JSON, or takes it away with
     * null (`capabilities.entityAvatarsEverywhere`), over its version; answers the artifact.
     */
    open suspend fun setAvatar(artifactId: String, change: com.slopus.happy.agent.EntityAvatarChange?): JsonObject {
        if (change is com.slopus.happy.agent.EntityAvatarChange.Image) return setImage(artifactId, change.jpeg)
        return matching(artifactId) { version ->
            val answer = com.slopus.happy.agent.EntityAvatarChange.send(client, artifactImagePath(artifactId), change, mapOf("If-Match" to version))
            AgentClient.json.parseToJsonElement(answer.text) as? JsonObject ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
        }
    }

    /** Takes the artifact's picture away (`DELETE .../image`); answers the artifact. */
    open suspend fun removeImage(artifactId: String): JsonObject {
        val mutationId = AgentClient.newId()
        return matching(artifactId) { version ->
            client.decode("DELETE", "/v0/artifacts/${AgentClient.escape(artifactId)}/image", buildJsonObject { put("mutationId", mutationId) }, headers = mapOf("If-Match" to version))
        }
    }

    /**
     * [call] with the artifact's current `version`, read first; one that
     * lost a race (`409`) goes once more with the version the refusal names.
     */
    private suspend fun matching(artifactId: String, call: suspend (version: String) -> JsonObject): JsonObject {
        var version = artifact(ArtifactSource.Catalog(artifactId))["version"].str ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
        repeat(2) { attempt ->
            try {
                return call(version)["artifact"].obj ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
            } catch (e: AgentApiException) {
                if (e.status != 409 || attempt == 1) throw e
                version = e.body.obj?.get("currentVersion").str ?: artifact(ArtifactSource.Catalog(artifactId))["version"].str ?: throw e
            }
        }
        throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
    }

    /** One artifact as its route has it (`GET /v0/artifacts/:id`): a catalog entry, or what a task's says of itself. */
    open suspend fun artifact(source: ArtifactSource): JsonObject =
        client.decode<JsonObject>("GET", source.route)["artifact"].obj
            ?: throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)

    /** One file of a numbered version, whole or one [range] of it (a `Range` header). Each segment of [path] is escaped on its own. */
    open suspend fun file(source: ArtifactSource, version: Int, path: String, range: String? = null): TransportResponse {
        val escaped = path.split('/').joinToString("/") { AgentClient.escape(it) }
        return client.send(
            "GET",
            "${source.route}/versions/$version/files/$escaped",
            headers = range?.let { mapOf("Range" to it) } ?: emptyMap(),
            category = RequestCategory.File,
        )
    }

    /** A file's still preview (`GET .../previews/<path>`), a picture's first frame or a recording's poster within 640: whole, being small. */
    open suspend fun preview(source: ArtifactSource, version: Int, path: String): ByteArray {
        val escaped = path.split('/').joinToString("/") { AgentClient.escape(it) }
        val response = client.send("GET", "${source.route}/versions/$version/previews/$escaped", category = RequestCategory.Picture)
        if (response.status !in 200..299) throw AgentApiException(response.status, "not_found", "No preview")
        return response.body
    }

    /** The whole file, read a range of [chunk] at a time; [progress] hears how much of how much is here after each. */
    suspend fun bytes(
        source: ArtifactSource,
        version: Int,
        path: String,
        limit: Long = Long.MAX_VALUE,
        chunk: Int = RANGE_CHUNK,
        progress: ((done: Long, total: Long) -> Unit)? = null,
    ): ByteArray {
        val out = java.io.ByteArrayOutputStream()
        read({ range -> file(source, version, path, range?.let { "bytes=${it.first}-${it.last}" }) }, chunk) { piece, total ->
            if (total > limit) throw ArtifactUnreadableException()
            out.write(piece)
            progress?.invoke(out.size().toLong(), total)
        }
        return out.toByteArray()
    }

    companion object {
        /** A catalog entry that is a tombstone (API.md: `status: deleted`, or a `deletedAt`). */
        fun isDeleted(artifact: JsonObject): Boolean =
            artifact["status"].str == "deleted" || artifact["deletedAt"].num != null

        /** One answer holds at most 8 MiB (`HttpResponseParser`), so a whole file is read in ranges of this size. */
        const val RANGE_CHUNK = 4 * 1024 * 1024

        /** The ranges a file read for another app is read in, so its ring moves on a file of a few megabytes. */
        const val PROGRESS_CHUNK = 512 * 1024

        /**
         * Reads a file a range at a time through [fetch] (null: the whole
         * file, for one that is empty). [each] takes the pieces in order,
         * with the file's whole length. A server that ignores ranges answers
         * the first with the whole file.
         */
        suspend fun read(fetch: suspend (LongRange?) -> TransportResponse, chunk: Int = RANGE_CHUNK, each: suspend (piece: ByteArray, total: Long) -> Unit) {
            var offset = 0L
            var total = Long.MAX_VALUE
            while (offset < total) {
                currentCoroutineContext().ensureActive()
                val response = try {
                    fetch(offset until offset + chunk)
                } catch (e: AgentApiException) {
                    if (e.status == 416 && offset == 0L) {
                        val whole = fetch(null)
                        each(whole.body, whole.body.size.toLong())
                        return
                    }
                    throw e
                }
                if (response.status == 200 && offset == 0L) {
                    each(response.body, response.body.size.toLong())
                    return
                }
                val length = length(response.headers["content-range"])
                if (response.status != 206 || response.body.isEmpty() || length == null) {
                    throw AgentConnectionException(AgentConnectionException.Reason.InvalidResponse)
                }
                if (offset == 0L) total = length
                each(response.body, total)
                offset += response.body.size
            }
        }

        /** The whole length in a `Content-Range` such as `bytes 0-1/28560`. */
        fun length(contentRange: String?): Long? = contentRange?.substringAfterLast('/', "")?.trim()?.toLongOrNull()
    }
}
