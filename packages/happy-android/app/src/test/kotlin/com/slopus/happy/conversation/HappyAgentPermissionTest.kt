package com.slopus.happy.conversation

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** Read only and Workspace write are retired: what an older computer still says reads as Auto. */
class HappyAgentPermissionTest {
    private fun mode(permission: String) =
        Mode.parse(Json.parseToJsonElement("""{"providerId":"claude","modelId":"opus","effort":"high","serviceTier":null,"permissionMode":"$permission"}"""))

    @Test fun `only auto and full access are offered`() {
        assertEquals(listOf("auto", "full_access"), HappyAgentPermission.MODES)
    }

    @Test fun `a retired mode reads as auto and the others as themselves`() {
        assertTrue(HappyAgentPermission.isRetired("read_only"))
        assertTrue(HappyAgentPermission.isRetired("workspace_write"))
        assertFalse(HappyAgentPermission.isRetired("auto"))
        assertEquals("auto", HappyAgentPermission.normalized("read_only"))
        assertEquals("auto", HappyAgentPermission.normalized("workspace_write"))
        assertEquals("full_access", HappyAgentPermission.normalized("full_access"))
    }

    @Test fun `a message's or draft's retired mode is auto`() {
        assertEquals("auto", mode("read_only")?.permissionMode)
        assertEquals("auto", mode("workspace_write")?.permissionMode)
        assertEquals("full_access", mode("full_access")?.permissionMode)
        assertEquals("anything but Full access is Auto", "auto", mode("ask")?.permissionMode)
        assertEquals("auto", HappyAgentPermission.read(null))
    }

    @Test fun `a catalog default on a retired mode is auto`() {
        val config = Json.parseToJsonElement("""{"config":{"defaults":{"providerId":"claude","modelId":"opus","permissionMode":"workspace_write"}}}""").jsonObject
        assertEquals("auto", ConversationApi.defaultModeOf(config)?.permissionMode)
    }
}
