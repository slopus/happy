package com.slopus.happy.agent

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.decodeFromJsonElement

/** Only the metadata displayed in settings. No secret values are decoded or fetched. */
@Serializable
internal data class CloudSecretMetadata(
    val id: String,
    val name: String,
    val description: String? = null,
    val owner: String? = null,
    /** What a change names in `If-Match`. */
    val version: String? = null,
)

/** Where the person may move a cloud secret: to the server's (`secrets.manage`), and back to their own (that and `secrets.own`). */
internal data class CloudSecretMoves(val toServer: Boolean, val toMine: Boolean)

internal suspend fun AgentClient.cloudSecretMoves(): CloudSecretMoves = withContext(Dispatchers.IO) {
    val granted = (metadataObject("/v0/permissions")["granted"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.content }.toSet()
    CloudSecretMoves(toServer = "secrets.manage" in granted, toMine = "secrets.manage" in granted && "secrets.own" in granted)
}

/**
 * Gives [secret] to [owner] (`team` for the server's, or `me`), keeping its
 * values (`PATCH /v0/cluster/secrets/:id` with only `owner`). A refusal is
 * an [AgentApiException] whose message is the server's own words.
 */
internal suspend fun AgentClient.moveCloudSecret(secret: CloudSecretMetadata, owner: String): CloudSecretMetadata = withContext(Dispatchers.IO) {
    val body = buildJsonObject {
        put("owner", owner)
        put("mutationId", AgentClient.newId())
    }
    val headers = secret.version?.let { mapOf("If-Match" to it) } ?: emptyMap()
    val answer = decode(JsonObject.serializer(), "PATCH", "/v0/cluster/secrets/${AgentClient.escape(secret.id)}", body, headers)
    answer["secret"]?.let { runCatching { AgentClient.json.decodeFromJsonElement<CloudSecretMetadata>(it) }.getOrNull() } ?: secret.copy(owner = owner)
}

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
