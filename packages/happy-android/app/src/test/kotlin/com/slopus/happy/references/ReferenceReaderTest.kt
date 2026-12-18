package com.slopus.happy.references

import com.slopus.happy.agent.AgentApiException
import com.slopus.happy.agent.AgentCatalog
import com.slopus.happy.agent.AgentEvent
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertSame
import org.junit.Test

/**
 * A connection's references as its messages need them read (iOS Store's
 * `readArtifacts`, `readUsers`, desktop's agent titles): each title, name
 * and agent once, a 404 as missing, a failure asked again, and a title and
 * summary read following its artifact's events. Its work runs in the test's `backgroundScope`, which
 * `advanceUntilIdle` leaves alone, so each step is `runCurrent`.
 */
@OptIn(ExperimentalCoroutinesApi::class)
class ReferenceReaderTest {
    private class Fake {
        val artifacts = HashMap<String, String>()
        val asked = ArrayList<String>()
        val people = ArrayList<List<String>>()
        var names: Map<String, String> = emptyMap()
        var failing = false
        /** Whether a read of these people fails. */
        var peopleFail: (List<String>) -> Boolean = { false }
        val agents = HashMap<String, String>()
        val agentErrors = HashMap<String, Exception>()
        val agentsAsked = ArrayList<String>()

        fun artifact(id: String): JsonObject {
            asked += id
            if (failing) throw IllegalStateException("offline")
            val body = artifacts[id] ?: throw AgentApiException(404, "not_found", "gone")
            return Json.parseToJsonElement(body) as JsonObject
        }

        fun users(ids: List<String>): Map<String, String> {
            people += ids
            if (peopleFail(ids)) throw IllegalStateException("offline")
            return names.filterKeys { it in ids }
        }

        fun agent(id: String): JsonObject {
            agentsAsked += id
            agentErrors[id]?.let { throw it }
            val body = agents[id] ?: throw AgentApiException(404, "not_found", "gone")
            return Json.parseToJsonElement(body) as JsonObject
        }
    }

    private fun TestScope.reader(
        fake: Fake,
        catalog: MutableStateFlow<AgentCatalog> = MutableStateFlow(AgentCatalog(loaded = true)),
        events: MutableSharedFlow<AgentEvent> = MutableSharedFlow(),
        directory: MutableStateFlow<Map<String, String>> = MutableStateFlow(emptyMap()),
    ) =
        StandardTestDispatcher(testScheduler).let { dispatcher ->
            ReferenceReader(backgroundScope, catalog, events, { fake.artifact(it) }, { fake.users(it) }, { fake.agent(it) }, directory, io = dispatcher, compute = dispatcher)
        }

    @Test
    fun anArtifactAMessageNamesIsReadOnceForItsTitle() = runTest {
        val fake = Fake().apply { artifacts["r1"] = """{"id":"r1","title":"Q3 revenue report","type":"markdown","latestVersion":2}""" }
        val reader = reader(fake)
        runCurrent()
        val text = "See <happy-artifact id=\"r1\"/> and <happy-artifact id=\"gone\"/>."
        reader.read(text)
        reader.read(text)
        runCurrent()
        assertEquals(References.Artifact.Active("Q3 revenue report", "markdown", 2), reader.references.value.artifacts["r1"])
        assertEquals("a 404 is an artifact nobody can open", References.Artifact.Missing, reader.references.value.artifacts["gone"])
        reader.read(text)
        runCurrent()
        assertEquals(listOf("r1", "gone"), fake.asked)
        assertEquals("See [Q3 revenue report](happy://artifacts/r1) and an unavailable artifact.", HappyReferences.markdown(text, reader.references.value))
    }

    @Test
    fun aReadThatFailedIsAskedAgainByTheNextMessage() = runTest {
        val fake = Fake().apply { failing = true; artifacts["r1"] = """{"title":"Plan"}""" }
        val reader = reader(fake)
        runCurrent()
        reader.read("<happy-artifact id=\"r1\"/>")
        runCurrent()
        assertEquals(null, reader.references.value.artifacts["r1"])
        fake.failing = false
        reader.read("<happy-artifact id=\"r1\"/>")
        runCurrent()
        assertEquals(References.Artifact.Active("Plan", "", 1), reader.references.value.artifacts["r1"])
        assertEquals(listOf("r1", "r1"), fake.asked)
    }

    @Test
    fun aTitleReadFollowsItsArtifactsEvents() = runTest {
        val fake = Fake().apply { artifacts["r1"] = """{"title":"Draft","type":"markdown","latestVersion":1}""" }
        val events = MutableSharedFlow<AgentEvent>()
        val reader = reader(fake, events = events)
        runCurrent()
        reader.read("<happy-artifact id=\"r1\"/>")
        runCurrent()
        assertEquals(1, reader.references.value.summaries["r1"]?.latestVersion)
        fake.artifacts["r1"] = """{"title":"Launch page","type":"markdown","latestVersion":3}"""
        events.emit(AgentEvent("c1", "artifact.updated", Json.parseToJsonElement("""{"artifactId":"r1","changes":{"title":"Launch page","latestVersion":3}}""") as JsonObject))
        // One no message named is not kept.
        events.emit(AgentEvent("c2", "artifact.updated", Json.parseToJsonElement("""{"artifactId":"other","changes":{"title":"x"}}""") as JsonObject))
        runCurrent()
        assertEquals(mapOf("r1" to References.Artifact.Active("Launch page", "markdown", 3)), reader.references.value.artifacts)
        assertEquals("a new version is read again, for its card's preview", listOf("r1", "r1"), fake.asked)
        assertEquals(3, reader.references.value.summaries["r1"]?.latestVersion)
        events.emit(AgentEvent("c3", "artifact.deleted", Json.parseToJsonElement("""{"artifactId":"r1"}""") as JsonObject))
        runCurrent()
        assertEquals(References.Artifact.Deleted("Launch page"), reader.references.value.artifacts["r1"])
        assertEquals(null, reader.references.value.summaries["r1"])
    }

    @Test
    fun peopleAreReadByNameAndOnesTheComputerDoesntKnowSaySo() = runTest {
        val fake = Fake().apply { names = mapOf("u1" to "Steve", "u2" to "") }
        val catalog = MutableStateFlow(AgentCatalog(userId = "u1", loaded = true))
        val reader = reader(fake, catalog)
        runCurrent()
        val text = "<happy-user id=\"u1\"/> and <happy-user id=\"u2\"/> and <happy-user id=\"u3\"/>"
        reader.read(text)
        runCurrent()
        assertEquals(listOf(listOf("u1", "u2", "u3")), fake.people)
        assertEquals("@Steve and an unavailable user and an unavailable user", HappyReferences.plain(text, reader.references.value))
        assertEquals(References.View.Mention("@Steve", me = true), reader.references.value.view(HappyReferences.Reference("user", "u1")))
        // Not asked again: named, or known not to be.
        reader.read(text)
        runCurrent()
        assertEquals(1, fake.people.size)
    }

    @Test
    fun theCatalogsConversationsAndTheAppsWords() = runTest {
        val bot = buildJsonObject {
            put("id", "b1")
            put("name", "Chef")
            put("agent", buildJsonObject { put("id", "ab") })
        }
        val catalog = MutableStateFlow(AgentCatalog(loaded = true))
        val reader = reader(Fake(), catalog)
        runCurrent()
        val before = reader.references.value
        // A change that names nothing new keeps the same reading, so no row is built again.
        catalog.value = catalog.value.copy(cursor = "c9")
        runCurrent()
        assertSame(before, reader.references.value)
        catalog.value = catalog.value.copy(bots = mapOf("b1" to bot))
        runCurrent()
        assertEquals("[Chef](happy://agents/ab)", HappyReferences.markdown("<happy-agent id=\"ab\"/>", reader.references.value))
        reader.setWords(ReferenceWords.English.copy(unavailableKinds = mapOf("agent" to "un agente no disponible")))
        runCurrent()
        assertEquals("un agente no disponible", HappyReferences.markdown("<happy-agent id=\"zz\"/>", reader.references.value))
    }

    @Test
    fun aPersonsLinkInAChannelMessageReadsUnderTheirName() = runTest {
        val fake = Fake().apply { names = mapOf("fwlq5qerpk1emw6qquhhifei" to "Alex") }
        val reader = reader(fake)
        runCurrent()
        val text = "[Alex](happy://users/fwlq5qerpk1emw6qquhhifei) can you review the press kit?"
        reader.read(HappyReferences.linkTags(text, null))
        runCurrent()
        assertEquals(listOf(listOf("fwlq5qerpk1emw6qquhhifei")), fake.people)
        assertEquals("Alex", reader.references.value.users["fwlq5qerpk1emw6qquhhifei"])
    }

    @Test
    fun aNameReadBeforeTheTeamCameFillsInWhenItDoes() = runTest {
        val directory = MutableStateFlow<Map<String, String>>(emptyMap())
        val reader = reader(Fake(), directory = directory)
        runCurrent()
        val text = HappyReferences.linkTags("[Alex](happy://users/u1) can you review the press kit?", null)
        reader.read(text)
        runCurrent()
        assertEquals(References.View.Mention("@…", me = false), reader.references.value.view(HappyReferences.Reference("user", "u1")))
        directory.value = mapOf("u1" to "Alex")
        runCurrent()
        assertEquals(References.View.Mention("@Alex", me = false), reader.references.value.view(HappyReferences.Reference("user", "u1")))
    }

    @Test
    fun aMemberTheReaderSharesNothingWithReadsUnderTheirName() = runTest {
        // Not among the bootstrap's teammates, but the server's: a member and an external user.
        val fake = Fake().apply { names = mapOf("u9" to "Bo", "ext_k2m4" to "Cy") }
        val reader = reader(fake, directory = MutableStateFlow(mapOf("u1" to "Ann")))
        runCurrent()
        val text = HappyReferences.linkTags("[Ann](happy://users/u1), [Bo](happy://users/u9) and [Cy](happy://users/ext_k2m4)", null)
        reader.read(text)
        runCurrent()
        assertEquals("a teammate isn't asked for", listOf(listOf("u9", "ext_k2m4")), fake.people)
        assertEquals(References.View.Mention("@Bo", me = false), reader.references.value.view(HappyReferences.Reference("user", "u9")))
        assertEquals(References.View.Mention("@Cy", me = false), reader.references.value.view(HappyReferences.Reference("user", "ext_k2m4")))
        assertEquals("@Ann, @Bo and @Cy", HappyReferences.plain(text, reader.references.value))
    }

    @Test
    fun aBatchThatFailedTakesNobodyForMissingEvenWhenAnotherAnswered() = runTest {
        val ids = (1..150).map { "u$it" }
        val fake = Fake().apply {
            names = mapOf("u1" to "Ann", "u120" to "Bo")
            peopleFail = { batch -> "u101" in batch }
        }
        val reader = reader(fake)
        runCurrent()
        val text = ids.joinToString(" ") { "<happy-user id=\"$it\"/>" }
        reader.read(text)
        runCurrent()
        assertEquals(listOf(ids.take(100), ids.drop(100)), fake.people)
        val now = reader.references.value
        assertEquals(References.View.Mention("@Ann", me = false), now.view(HappyReferences.Reference("user", "u1")))
        assertEquals("the answered batch left u2 out", References.View.Text("an unavailable user"), now.view(HappyReferences.Reference("user", "u2")))
        assertEquals(References.View.Mention("@…", me = false), now.view(HappyReferences.Reference("user", "u120")))
        assertEquals(References.View.Mention("@…", me = false), now.view(HappyReferences.Reference("user", "u150")))
        assertEquals(ids.take(100).toSet() - "u1", now.missingUsers)
        // The failed batch alone is asked again, and named this time.
        fake.peopleFail = { false }
        reader.read(text)
        runCurrent()
        assertEquals(ids.drop(100), fake.people.last())
        assertEquals(References.View.Mention("@Bo", me = false), reader.references.value.view(HappyReferences.Reference("user", "u120")))
        assertEquals(References.View.Text("an unavailable user"), reader.references.value.view(HappyReferences.Reference("user", "u150")))
    }

    @Test
    fun anIdTheServerAnsweredWithoutReadsAsUnavailable() = runTest {
        val fake = Fake().apply { names = mapOf("u1" to "Ann") }
        val reader = reader(fake)
        runCurrent()
        val text = HappyReferences.linkTags("[Ann](happy://users/u1) and [Gone](happy://users/u-gone)", null)
        reader.read(text)
        runCurrent()
        assertEquals("@Ann and an unavailable user", HappyReferences.plain(text, reader.references.value))
        assertEquals("an unavailable user", HappyReferences.markdown(HappyReferences.linkTags("[Gone](happy://users/u-gone)", null), reader.references.value))
    }

    @Test
    fun anAgentTheCatalogDoesntHoldIsReadByItsId() = runTest {
        val fake = Fake().apply {
            agents["a-open"] = """{"id":"a-open","title":"Launch plan","workspaceId":"w1"}"""
            agentErrors["a-private"] = AgentApiException(403, "no_access", "private")
            agentErrors["a-refused"] = AgentApiException(403, "forbidden", "no")
            agentErrors["a-offline"] = IllegalStateException("offline")
        }
        val reader = reader(fake)
        runCurrent()
        val text = listOf("a-open", "a-private", "a-gone", "a-refused", "a-offline").joinToString(" | ") { "<happy-agent id=\"$it\"/>" }
        reader.read(text)
        reader.read(text)
        runCurrent()
        assertEquals(listOf("a-open", "a-private", "a-gone", "a-refused", "a-offline"), fake.agentsAsked)
        val now = reader.references.value
        assertEquals(References.View.Link("Launch plan"), now.view(HappyReferences.Reference("agent", "a-open")))
        assertEquals("one the reader may see opens its conversation", References.Entity("Launch plan", "a-open"), now.entity(HappyReferences.Reference("agent", "a-open")))
        // There, but not the reader's: tappable words that never say deleted, and open no conversation.
        assertEquals(References.View.Link("an agent you don't have access to", noAccess = true), now.view(HappyReferences.Reference("agent", "a-private")))
        assertEquals(null, now.entity(HappyReferences.Reference("agent", "a-private")))
        assertEquals(References.View.Text("an unavailable agent"), now.view(HappyReferences.Reference("agent", "a-gone")))
        assertEquals(
            "[Launch plan](happy://agents/a-open) | [an agent you don't have access to](happy://agents/a-private) | an unavailable agent | an unavailable agent | an unavailable agent",
            HappyReferences.markdown(text, now),
        )
        assertEquals("Launch plan | an agent you don't have access to | an unavailable agent | an unavailable agent | an unavailable agent", HappyReferences.plain(text, now))
        // A link reads the same, and is the app's to handle (it says so), not a conversation to open.
        assertEquals("[an agent you don't have access to](happy://agents/a-private)", HappyReferences.markdown("[x](happy://agents/a-private)", now))
        assertEquals(HappyReferences.Reference("agent", "a-private"), now.resolve("happy://agents/a-private") { true })
        assertEquals(HappyReferences.Reference("agent", "a-open"), now.resolve("happy://agents/a-open") { true })
        // Read again by the next message: only what wasn't answered as there, private or missing.
        fake.agentErrors.clear()
        fake.agents["a-refused"] = """{"id":"a-refused","title":""}"""
        reader.read(text)
        runCurrent()
        assertEquals(listOf("a-refused", "a-offline"), fake.agentsAsked.drop(5))
        assertEquals(References.View.Link("Untitled agent"), reader.references.value.view(HappyReferences.Reference("agent", "a-refused")))
        assertEquals(References.View.Text("an unavailable agent"), reader.references.value.view(HappyReferences.Reference("agent", "a-offline")))
    }

    @Test
    fun anAgentTheCatalogHoldsIsNeverReadByItsId() = runTest {
        val bot = buildJsonObject {
            put("id", "b1")
            put("name", "Chef")
            put("agent", buildJsonObject { put("id", "ab") })
        }
        val fake = Fake()
        val reader = reader(fake, MutableStateFlow(AgentCatalog(loaded = true, bots = mapOf("b1" to bot))))
        runCurrent()
        reader.read("<happy-agent id=\"ab\"/>")
        runCurrent()
        assertEquals(emptyList<String>(), fake.agentsAsked)
        reader.setWords(ReferenceWords.English.copy(noAccessAgent = "un agente al que no tienes acceso"))
        fake.agentErrors["p1"] = AgentApiException(403, "no_access", "private")
        reader.read("<happy-agent id=\"p1\"/>")
        runCurrent()
        assertEquals(References.View.Link("un agente al que no tienes acceso", noAccess = true), reader.references.value.view(HappyReferences.Reference("agent", "p1")))
    }

    @Test
    fun aMentionInTheReadersOwnBotChatReadsUnderTheNameOfSomeoneWithNoPartInIt() = runTest {
        // The reader's Chief of Staff: theirs alone, and the team directory knows only them.
        val chief = buildJsonObject {
            put("id", "b-chief")
            put("name", "Chief of Staff")
            put("agent", buildJsonObject { put("id", "a-chief") })
        }
        val catalog = MutableStateFlow(AgentCatalog(userId = "me", loaded = true, bots = mapOf("b-chief" to chief)))
        val fake = Fake().apply { names = mapOf("u9" to "Bo", "ext_k2m4" to "Cy") }
        val reader = reader(fake, catalog, directory = MutableStateFlow(mapOf("me" to "Kirill")))
        runCurrent()
        val builder = com.slopus.happy.conversation.ConversationRowBuilder().apply {
            references = reader.references.value
            named = reader::read
            here = { true }
        }
        val reply = com.slopus.happy.conversation.Message(
            "m1", "agent", 1,
            listOf(com.slopus.happy.conversation.Block.Text("Asked [Bo](happy://users/u9) and <happy-user id=\"ext_k2m4\"/> for <happy-user id=\"me\"/>.")),
        )
        // As drawn: the row's Markdown, a mention under its live name.
        fun text() = ((builder.rows(reply, "a-chief", null, false).single() as com.slopus.happy.conversation.ConversationRow.Text).blocks.single() as com.slopus.happy.chat.markdown.MarkdownBlock.Text)
            .content.joinToString("") { it.text }
        assertEquals("Asked @… and @… for @Kirill.", text())
        runCurrent()
        assertEquals("people with no part in the chat are asked for by ID, an external user among them", listOf(listOf("u9", "ext_k2m4")), fake.people)
        builder.references = reader.references.value
        assertEquals("Asked @Bo and @Cy for @Kirill.", text())
    }

    @Test
    fun aDmsPeopleAreReadIntoTheConnectionsNamesAndAFailedReadIsAskedAgain() = runTest {
        val fake = Fake().apply { names = mapOf("u9" to "Bo"); peopleFail = { true } }
        val shared = MutableStateFlow<Map<String, String>>(emptyMap())
        val dispatcher = StandardTestDispatcher(testScheduler)
        val reader = ReferenceReader(
            backgroundScope, MutableStateFlow(AgentCatalog(loaded = true)), MutableSharedFlow(), { fake.artifact(it) }, { fake.users(it) }, { fake.agent(it) },
            MutableStateFlow(mapOf("u1" to "Ann")), users = shared, io = dispatcher, compute = dispatcher,
        )
        runCurrent()
        // The teammate isn't asked for; the other person's read fails, and leaves them unnamed but not gone.
        reader.readPeople(listOf("u1", "u9"))
        runCurrent()
        assertEquals(listOf(listOf("u9")), fake.people)
        assertEquals(emptyMap<String, String>(), shared.value)
        assertEquals(emptySet<String>(), reader.references.value.missingUsers)
        fake.peopleFail = { false }
        reader.readPeople(listOf("u1", "u9"))
        runCurrent()
        assertEquals(mapOf("u9" to "Bo"), shared.value)
        // Named now: not asked again.
        reader.readPeople(listOf("u9"))
        runCurrent()
        assertEquals(2, fake.people.size)
    }
}
