package com.slopus.happy.agent

import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** The Chief of Staff's name as the server calls it: bootstrap's `chiefOfStaff`, its renames, the fallbacks and the kept copy. */
class ChiefOfStaffNameTest {
    private fun catalog(bootstrap: JsonObject) =
        AgentCatalog().withBootstrap(AgentClient.json.decodeFromJsonElement(WireDesktopBootstrap.serializer(), bootstrap))

    private val chief = Wire.bot("chief", "Chief of Staff", Wire.agent("achief"), version = "02").with("systemKey", "chief_of_staff")
    private val researcher = Wire.bot("research", "Researcher", Wire.agent("aresearch"), orderKey = "2")

    private fun named(name: String, botId: String = "chief") = buildJsonObject { put("botId", botId); put("name", name) }

    @Test
    fun bootstrapNamesItAndTheFeedSaysItWithoutItsRow() {
        val home = catalog(Wire.bootstrap(bots = listOf(researcher)).with("chiefOfStaff", named("Happy")))
        assertEquals(AgentCatalog.ChiefOfStaff("chief", "Happy"), home.chiefOfStaff)
        assertEquals("Happy", home.chiefOfStaffName())
        assertEquals("Happy", AgentFeed.derive(home).chiefOfStaffName())
    }

    @Test
    fun anOlderServerFallsBackToTheChiefBotThenToNothing() {
        val older = catalog(Wire.bootstrap(bots = listOf(chief.with("name", "Jarvis"), researcher)))
        assertNull(older.chiefOfStaff)
        assertEquals("Jarvis", older.chiefOfStaffName())
        assertEquals("Jarvis", AgentFeed.derive(older).chiefOfStaffName())
        // Null, or no chief at all: the screens' generic words.
        val none = catalog(Wire.bootstrap(bots = listOf(researcher)).with("chiefOfStaff", JsonNull))
        assertNull(none.chiefOfStaffName())
        assertNull(AgentFeed.derive(none).chiefOfStaffName())
    }

    @Test
    fun itsBotUpdatedRenamesItAndAnOlderOneDoesNot() {
        val home = catalog(Wire.bootstrap(bots = listOf(chief.with("name", "Happy"), researcher)).with("chiefOfStaff", named("Happy")))
        assertEquals("02", home.chiefOfStaff?.version)
        val renamed = home.apply(Wire.event("c1", "bot.updated", Wire.updated("botId", "chief", "02", "03", buildJsonObject { put("name", "Ada") }))).catalog
        assertEquals("Ada", renamed.chiefOfStaffName())
        assertEquals("Ada", AgentFeed.derive(renamed).chiefOfStaffName())
        val stale = renamed.apply(Wire.event("c2", "bot.updated", Wire.updated("botId", "chief", "01", "02", buildJsonObject { put("name", "Old") }))).catalog
        assertEquals("Ada", stale.chiefOfStaffName())
        // Another bot's rename leaves it alone.
        val other = renamed.apply(Wire.event("c3", "bot.updated", Wire.updated("botId", "research", "01", "02", buildJsonObject { put("name", "Scholar") }))).catalog
        assertEquals("Ada", other.chiefOfStaffName())
    }

    @Test
    fun aRenameArrivesEvenWhereTheBotIsNotListed() {
        val home = catalog(Wire.bootstrap(bots = listOf(researcher)).with("chiefOfStaff", named("Happy")))
        val renamed = home.apply(Wire.event("c1", "bot.updated", Wire.updated("botId", "chief", "01", "02", buildJsonObject { put("name", "Ada") }))).catalog
        assertEquals("Ada", renamed.chiefOfStaffName())
    }

    @Test
    fun theNameIsKeptWithTheCatalog() {
        val home = catalog(Wire.bootstrap(bots = listOf(researcher)).with("chiefOfStaff", named("Happy")))
        val kept = AgentClient.json.decodeFromString(AgentCatalog.serializer(), AgentClient.json.encodeToString(AgentCatalog.serializer(), home))
        assertEquals("Happy", kept.chiefOfStaffName())
        // A cache written before this field reads as no name.
        val before = AgentClient.json.decodeFromString(AgentCatalog.serializer(), """{"loaded":true}""")
        assertNull(before.chiefOfStaff)
    }
}
