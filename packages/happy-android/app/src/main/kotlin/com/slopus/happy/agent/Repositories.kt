package com.slopus.happy.agent

import com.slopus.happy.autocomplete.MentionRepository
import com.slopus.happy.chat.arr
import com.slopus.happy.chat.obj
import com.slopus.happy.chat.str
import kotlinx.serialization.json.JsonObject

/**
 * A Happy Cloud server's git repositories (happy-cluster deploy/README.md, "Repositories"):
 * only what a mention names one by. Their settings are the web app's.
 */
object Repositories {
    /** The repositories the person can see, in the server's order, by name. */
    suspend fun mentions(client: AgentClient): List<MentionRepository> =
        requireNotNull(client.decode<JsonObject>("GET", "/v0/repositories")["repositories"].arr).mapNotNull { it.obj?.let(::mention) }

    /** [value] by its ID, name, and host and path, which hold no credentials; never its URL, which may. */
    internal fun mention(value: JsonObject): MentionRepository? {
        val id = value["id"].str?.ifBlank { null } ?: return null
        val name = value["name"].str?.ifBlank { null } ?: return null
        val place = listOfNotNull(value["host"].str?.ifBlank { null }, value["path"].str?.trim('/')?.ifBlank { null }).joinToString("/")
        return MentionRepository(id, name, place.ifEmpty { null })
    }
}
