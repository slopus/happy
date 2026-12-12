package com.slopus.happy.conversation

import com.slopus.happy.conversation.ConfigurationChange.Field
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Test

/** A configuration record as its lines read it (desktop's `happyAgentConfigurationChanges`). */
class ConfigurationChangesTest {
    private val sol = ModelChoice("openai", "OpenAI", "codex", "openai/gpt-6.2-sol", "GPT-6.2 Sol", listOf("medium", "high"), "medium", listOf("fast"), listOf(ServiceTierOption(null, "Regular"), ServiceTierOption("fast", "Priority")))
    private val opus = ModelChoice("claude", "Anthropic", "claude", "anthropic/opus-5-5", "Opus 5.5", listOf("high"), "high", emptyList())
    private val catalog = ModeCatalog(listOf(sol, opus), null)

    private fun setup(
        providerId: String = "openai",
        modelId: String = "openai/gpt-6.2-sol",
        effort: String = "medium",
        serviceTier: String? = null,
        permissionMode: String = "auto",
        providerType: String? = null,
        account: Block.Configuration.Account? = null,
    ) = Block.Configuration.Setup(providerId, providerType, account, modelId, effort, serviceTier, permissionMode)

    private fun changes(before: Block.Configuration.Setup?, after: Block.Configuration.Setup, catalog: ModeCatalog? = this.catalog) =
        ConfigurationChanges.of(Block.Configuration(before, after, null), catalog)

    @Test fun `Persistent effort is named in the change`() {
        val before = setup(modelId = "openai/gpt-6.3-astra", effort = "high")
        assertEquals(listOf(ConfigurationChange(Field.Effort, "High", "Persistent")), changes(before, before.copy(effort = "persistent")))
    }

    @Test fun `the first record says nothing`() {
        assertEquals(emptyList<ConfigurationChange>(), changes(null, setup()))
    }

    @Test fun `each field is a line in desktop's order, named by the catalog`() {
        val before = setup(effort = "medium", serviceTier = null, permissionMode = "auto")
        val after = setup(providerId = "claude", modelId = "anthropic/opus-5-5", effort = "xhigh", serviceTier = "fast", permissionMode = "full_access")
        assertEquals(
            listOf(
                ConfigurationChange(Field.Model, "GPT-6.2 Sol", "Opus 5.5"),
                ConfigurationChange(Field.Provider, "OpenAI", "Anthropic"),
                ConfigurationChange(Field.Effort, "Medium", "Extra high"),
                ConfigurationChange(Field.Permissions, "auto", "full_access"),
                // The tier's label on its model, else the tier: the line words Default and Fast.
                ConfigurationChange(Field.Speed, "Regular", "fast"),
            ),
            changes(before, after),
        )
    }

    @Test fun `an unknown model or provider keeps its id, an unknown effort its value`() {
        assertEquals(
            listOf(
                ConfigurationChange(Field.Model, "x/one", "x/two"),
                ConfigurationChange(Field.Provider, "p1", "p2"),
                ConfigurationChange(Field.Effort, "turbo", "High"),
            ),
            changes(setup(providerId = "p1", modelId = "x/one", effort = "turbo"), setup(providerId = "p2", modelId = "x/two", effort = "high"), catalog = null),
        )
    }

    @Test fun `a switch between known families says it in the model's line alone`() {
        val before = setup(providerType = "codex")
        val after = setup(providerId = "claude", modelId = "anthropic/opus-5-5", providerType = "claude")
        assertEquals(listOf(ConfigurationChange(Field.Model, "GPT-6.2 Sol", "Opus 5.5")), changes(before, after))
    }

    @Test fun `another account of the same family is an account line`() {
        val a = Block.Configuration.Account("a1", "Work")
        val b = Block.Configuration.Account("a2", "Personal")
        assertEquals(
            listOf(ConfigurationChange(Field.Account, "Work", "Personal")),
            changes(setup(providerType = "codex", account = a), setup(providerId = "openai-2", providerType = "codex", account = b)),
        )
        // Without both labels it only says it changed.
        assertEquals(
            listOf(ConfigurationChange(Field.Account, null, null)),
            changes(setup(providerType = "codex", account = a), setup(providerId = "openai-2", providerType = "codex", account = b.copy(label = null))),
        )
    }

    @Test fun `retired permission modes read as Auto`() {
        assertEquals(emptyList<ConfigurationChange>(), changes(setup(permissionMode = "workspace_write"), setup(permissionMode = "auto")))
        assertEquals(listOf(ConfigurationChange(Field.Permissions, "full_access", "auto")), changes(setup(permissionMode = "full_access"), setup(permissionMode = "read_only")))
    }

    @Test fun `a record from the wire is one row per change, keyed by field`() {
        val message = Message.decode(
            Json.parseToJsonElement(
                """{"id":"s1","role":"service","createdAt":1,"content":[{"type":"configuration",""" +
                    """"before":{"providerId":"openai","modelId":"openai/gpt-6.2-sol","effort":"medium","serviceTier":null,"permissionMode":"auto"},""" +
                    """"after":{"providerId":"openai","providerType":"codex","account":{"id":"a1","label":"Work"},"modelId":"openai/gpt-6.2-sol","effort":"high","serviceTier":"fast","permissionMode":"auto"},""" +
                    """"beforeMessageId":"m0"}],"metadata":{}}""",
            ),
            "s1",
        )
        val rows = ConversationRowBuilder.build(message, "a1", null, false, catalog = catalog)
        assertEquals(listOf("s1:change:effort", "s1:change:speed"), rows.map { it.key })
        assertEquals(ConfigurationChange(Field.Speed, "Regular", "Priority"), (rows[1] as ConversationRow.Change).change)
        assertEquals("m0", (message.content.single() as Block.Configuration).beforeMessageId)
    }
}
