package com.slopus.happy.vaults

import com.slopus.happy.agent.AgentClient
import com.slopus.happy.agent.AgentEvent
import com.slopus.happy.agent.FakeAgent
import com.slopus.happy.connection.RequestCategory
import com.slopus.happy.connection.Transport
import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.Problem
import com.slopus.happy.search.SearchHit
import com.slopus.happy.ui.connection.searchHitTitle
import com.slopus.happy.ui.vaults.newName
import kotlinx.coroutines.flow.emptyFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream

/**
 * An artifact made in a vault while vaults had apps: on Happy Cloud a file
 * like any other, under its whole name, downloaded as a zip and never opened;
 * on a local daemon still an app.
 */
class VaultPlainArtifactsTest {
    private val calls = ArrayList<String>()
    private val item = """{"id":"a1","vaultId":"v1","surfaceId":"v1","name":"launch.artifact","kind":"artifact","latestVersion":3,"size":90,"artifact":{"type":"html","entry":"index.html"},"version":"v5"}"""
    private var refusal = 400
    private val server = object : Transport by FakeAgent() {
        override suspend fun request(method: String, path: String, credential: String, body: ByteArray?, headers: Map<String, String>, category: RequestCategory): TransportResponse {
            calls += "$method $path"
            fun answer(status: Int, text: String) = TransportResponse(status, mapOf("content-type" to "application/json"), text.toByteArray())
            return when {
                path.endsWith("/zip") -> TransportResponse(200, mapOf("content-type" to "application/zip"), "PK".toByteArray())
                method == "POST" && path == "/v0/vault-uploads" -> answer(201, """{"upload":{"id":"up1","size":4,"received":0}}""")
                method == "PUT" -> answer(200, """{"upload":{"id":"up1","size":4,"received":4,"status":"complete"}}""")
                method == "POST" && (path.endsWith("/files") || path.endsWith("/versions")) -> answer(refusal, """{"error":"Vaults no longer hold apps.","code":"invalid_request"}""")
                "/items?" in path -> answer(200, """{"items":[$item]}""")
                path.endsWith("/trash") -> answer(200, """{"items":[{"item":$item,"path":"/Apps/launch.artifact"}]}""")
                method != "GET" || path.endsWith("/files/a1") -> answer(200, """{"file":$item,"path":"/launch.artifact"}""")
                else -> answer(404, """{"error":"Not found","code":"not_found"}""")
            }
        }
    }
    private val cloud = VaultClient(AgentClient(server, "t", cloud = true))
    private val local = VaultClient(AgentClient(server, "t"))

    private fun source(name: String) = object : VaultUploadSource {
        override val name = name
        override val size = 4L
        override fun open() = ByteArrayInputStream(ByteArray(4))
    }

    @Test
    fun everyWayItIsReadItIsAFile() = runBlocking {
        val created = AgentEvent(null, "vault.file.created", Json.parseToJsonElement("""{"file":$item}""").jsonObject)
        val event = Vaults(AgentClient(server, "t", cloud = true), flowOf(created), this).events.first() as VaultEvent.Created
        val read = cloud.children("v1", null).items.single()
        for (entry in listOf(read, cloud.location("v1", "a1", folder = false).item, cloud.trash("v1").items.single().item, cloud.delete(read), event.item)) {
            assertTrue(entry.isFile && entry.zipped && !entry.isArtifact)
            assertNull(entry.artifact)
            assertEquals("launch.artifact", entry.shownName)
            assertEquals(VaultPreviewKind.Other, VaultPreview.kind(entry))
        }
        // One an earlier build kept in a folder too.
        assertTrue(cloud.here(VaultItem.parse(Json.parseToJsonElement(item))!!).zipped)
        // A name that says HTML doesn't make it one: its bytes are still a zip's.
        assertEquals(VaultPreviewKind.Other, VaultPreview.kind(read.copy(name = "launch.html")))
        assertEquals("/Apps/launch.artifact", cloud.shownPath("/Apps/launch.artifact"))
        assertTrue(calls.none { "/v0/surfaces" in it || "/artifact/" in it })
    }

    @Test
    fun itIsDownloadedAsAZip() = runBlocking {
        val entry = cloud.children("v1", null).items.single()
        assertEquals("launch.artifact.zip", VaultDownloads.name(entry))
        assertEquals("application/zip", VaultDownloads.mediaType(entry))
        val out = ByteArrayOutputStream()
        VaultDownloads.write(cloud, entry, null, entry.size, out)
        assertArrayEquals("PK".toByteArray(), out.toByteArray())
        assertEquals("GET /v0/vaults/v1/files/a1/versions/3/zip", calls.last())
    }

    @Test
    fun itsWholeNameIsChanged() = runBlocking {
        val entry = cloud.children("v1", null).items.single()
        assertEquals("site.artifact", newName(entry, "site.artifact"))
        assertEquals("site", newName(entry, "site"))
        // An ordinary file still can't take the name.
        assertNull(newName(vaultItem("f1", "v1", "a.txt"), "a.artifact"))
    }

    /** New, and a new version of one: failed for good, with the server's words, whatever is tapped and whichever 4xx it says. */
    @Test
    fun anUploadOfOneFailsAndIsNotSentAgain() = runBlocking {
        for (status in listOf(400, 403, 410, 422)) {
            refusal = status
            calls.clear()
            withTimeout(10_000) {
                val uploads = VaultUploads(cloud, this, {}, retryMs = 0)
                val ids = listOf(uploads.add("v1", null, source("launch.artifact")), uploads.replace(cloud.children("v1", null).items.single(), source("launch.artifact")))
                val failed = uploads.tasks.first { tasks -> tasks.size == 2 && tasks.all { it.status == VaultUploads.Status.Failed } }
                assertTrue("$status", failed.all { it.refused && it.kind == VaultItem.FILE })
                if (status != 403) assertEquals(setOf<Problem?>(Problem.Said("Vaults no longer hold apps.")), failed.map { it.problem }.toSet())
                ids.forEach(uploads::retry)
                // The vault is read again and still the person's: nothing of it goes.
                uploads.access(setOf("v1"))
                assertTrue(uploads.tasks.value.all { it.status == VaultUploads.Status.Failed })
                assertEquals("$status", 2, calls.count { it.startsWith("POST /v0/vaults/v1/files") })
                ids.forEach(uploads::cancel)
            }
        }
    }

    @Test
    fun searchFindsAFile() {
        val found = """{"type":"vault_file","key":"vault_file:a1","rank":1,"vaultId":"v1","surfaceId":"v1","fileId":"a1","name":"launch.artifact","path":"/launch.artifact","kind":"artifact"}"""
        val here = SearchHit.parse(Json.parseToJsonElement(found), cloud = true) as SearchHit.VaultFile
        assertEquals("file" to "launch.artifact", here.kind to searchHitTitle(here))
        val daemons = SearchHit.parse(Json.parseToJsonElement(found)) as SearchHit.VaultFile
        assertEquals("artifact" to "launch", daemons.kind to searchHitTitle(daemons))
    }

    @Test
    fun aLocalDaemonsIsStillAnApp() = runBlocking {
        val entry = local.children("v1", null).items.single()
        assertTrue(entry.isArtifact)
        assertFalse(entry.zipped)
        assertEquals("html", entry.artifact?.type)
        assertEquals("launch", entry.shownName)
        assertEquals(VaultPreviewKind.App, VaultPreview.kind(entry))
        assertEquals("launch.artifact", VaultDownloads.name(entry))
        assertEquals("site.artifact", newName(entry, "site"))
        assertEquals("/Apps/launch", local.shownPath("/Apps/launch.artifact"))
        val uploads = VaultUploads(local, this, {}, retryMs = 0)
        val id = uploads.add("v1", null, source("new.artifact"))
        assertEquals(VaultItem.ARTIFACT, uploads.tasks.value.single().kind)
        uploads.cancel(id)
        assertNull(Vaults(AgentClient(server, "t"), emptyFlow(), this).uploads.tasks.value.firstOrNull())
    }
}
