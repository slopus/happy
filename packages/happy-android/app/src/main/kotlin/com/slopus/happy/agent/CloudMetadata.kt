package com.slopus.happy.agent

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement

/** Only the metadata displayed in settings. No secret values are decoded or fetched. */
@Serializable
internal data class CloudSecretMetadata(
    val id: String,
    val name: String,
    val description: String? = null,
    val owner: String? = null,
)

internal suspend fun AgentClient.cloudSecretMetadata(): List<CloudSecretMetadata> = withContext(Dispatchers.IO) {
    val path = "/v0/cluster/secrets?limit=100"
    val secrets = mutableListOf<CloudSecretMetadata>()
    val cursors = mutableSetOf<String>()
    var cursor: String? = null
    do {
        ensureActive()
        val page = metadataObject(path + (cursor?.let { "&cursor=${AgentClient.escape(it)}" } ?: ""))
        secrets += page.rows<CloudSecretMetadata>("secrets")
        cursor = page.string("nextCursor")
        check(cursor == null || cursors.add(cursor)) { "Repeated secrets cursor" }
    } while (cursor != null)
    secrets
}

private suspend fun AgentClient.metadataObject(path: String): JsonObject = decode(JsonObject.serializer(), "GET", path)

private inline fun <reified T> JsonObject.rows(key: String): List<T> = (getValue(key) as JsonArray).mapNotNull {
    runCatching { AgentClient.json.decodeFromJsonElement<T>(it) }.getOrNull()
}
