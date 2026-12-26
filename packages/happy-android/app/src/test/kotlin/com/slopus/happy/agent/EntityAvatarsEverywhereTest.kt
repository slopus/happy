package com.slopus.happy.agent

import com.slopus.happy.artifacts.ArtifactSummary
import com.slopus.happy.shares.AutomatonInfo
import com.slopus.happy.shares.HappyPreview
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** Every entity's `avatar`, read as tasks' are (`capabilities.entityAvatarsEverywhere`). */
class EntityAvatarsEverywhereTest {
    private fun json(text: String) = Json.parseToJsonElement(text) as JsonObject

    @Test fun anAutomatonsEmojiIsItsIconWithNoPicture() {
        val automaton = AutomatonInfo.parse(json("""{"id":"a1","name":"Nightly","avatar":{"kind":"emoji","emoji":"🚀"},"canEdit":false}"""))!!
        assertEquals(EntityIcon("/v0/automata/a1/avatar", null, EntityIconLook.Emoji("🚀")), automaton.icon)
        // No picture to read: an emoji is the phone's own.
        assertNull(automaton.picturePath)
        assertEquals(false, automaton.canEdit)
    }

    @Test fun anAutomatonsPictureFromBeforeEveryKindIsAPicture() {
        val automaton = AutomatonInfo.parse(json("""{"id":"a1","name":"Nightly","avatar":{"thumbhash":"h"}}"""))!!
        assertEquals(EntityIcon("/v0/automata/a1/avatar", "h"), automaton.icon)
        assertEquals("/v0/automata/a1/avatar", automaton.picturePath)
        assertNull(automaton.canEdit)
    }

    @Test fun anArtifactsAvatarIsKeptWithIt() {
        val artifact = ArtifactSummary.parse(json(
            """{"id":"r1","type":"markdown","title":"Plan","latestVersion":1,"image":{"thumbhash":"t"},"avatar":{"kind":"icon","source":"catalog","name":"rocket","color":"#1a73e8","darkColor":"#8ab4f8","thumbhash":"t"},"canEdit":true}""",
        ))!!
        assertEquals(EntityIcon("/v0/entity-icons/rocket.png?color=%231a73e8", "t", EntityIconLook.Catalog("rocket", "#1a73e8"), "#8ab4f8"), artifact.avatar)
        assertEquals(true, artifact.canEdit)
        // As kept on the phone, then read again.
        assertEquals(artifact, ArtifactSummary.parse(artifact.json()))
    }

    @Test fun anArtifactsArtIsAPutBody() {
        assertEquals(json("""{"kind":"art","name":"dune"}"""), EntityAvatarChange.body(EntityIconLook.Art("dune")))
        assertEquals(json("""{"kind":"emoji","emoji":"🦊"}"""), EntityAvatarChange.body(EntityIconLook.Emoji("🦊")))
        assertEquals("/v0/repositories/p%201/avatar", EntityIcon.repositoryPath("p 1"))
    }

    @Test fun aLinkPreviewsEmojiIsDrawnWithNothingRead() {
        val preview = HappyPreview.parse(json(
            """{"kind":"happy","url":"happy://x/agent/a1","happy":{"type":"agent","access":true,"title":"Nightly","image":{"avatar":{"kind":"emoji","emoji":"🦊"}}}}""",
        ))!!
        assertEquals(EntityIconLook.Emoji("🦊"), preview.image?.icon?.look)
        // A picture's preview is as it was.
        val picture = HappyPreview.parse(json(
            """{"kind":"happy","url":"happy://x/agent/a2","happy":{"type":"agent","access":true,"image":{"url":"/v0/automata/a2/avatar","thumbhash":"h","avatar":{"kind":"image","thumbhash":"h"}}}}""",
        ))!!
        assertEquals("/v0/automata/a2/avatar", picture.image?.url)
        assertNull(picture.image?.icon)
    }

    @Test fun aBotsCanEditIsTheServersWhereItSaysIt() {
        // The picture alone (the Chief of Staff after onboarding): Edit stands, its name reads only.
        val chief = json("""{"id":"b1","canRename":false,"canEdit":true}""")
        assertEquals(true, botCanEditPicture(chief))
        assertEquals(false, botCanRename(chief))
        assertEquals(true, botCanEdit(chief))
        // The name alone: Edit stands too; neither greys it.
        assertEquals(false, botCanEditPicture(json("""{"id":"b1","canRename":true,"canEdit":false}""")))
        assertEquals(true, botCanEdit(json("""{"id":"b1","canRename":true,"canEdit":false}""")))
        assertEquals(false, botCanEdit(json("""{"id":"b1","canRename":false,"canEdit":false,"editable":true}""")))
        // An older server's: no `canEdit`, its other flags say.
        assertEquals(true, botCanEdit(json("""{"id":"b1","editable":true}""")))
        assertEquals(false, botCanEdit(json("""{"id":"b1"}""")))
    }

    @Test fun anAutomatonsNameAndPictureFlags() {
        val automaton = AutomatonInfo.parse(json("""{"id":"a1","name":"Nightly","canEdit":false,"canRename":true}"""))!!
        assertEquals(false, automaton.canEdit)
        assertEquals(true, automaton.canRename)
    }

    @Test fun aSpacesAndAChannelsCanEdit() {
        val space = com.slopus.happy.spaces.Space("s1", "html", "Board", "u1", "v", 1, null, sharing = com.slopus.happy.spaces.Space.Sharing("server"))
        assertEquals(true, space.editable)
        assertEquals(false, space.copy(canEdit = false).editable)
        assertEquals(false, com.slopus.happy.messaging.Channel.parse(json("""{"id":"c1","kind":"channel","name":"general","canEdit":false}"""))!!.canEdit)
    }

    @Test fun theMembersSharedBotsAndAutomataInTheirAvatars() {
        val bot = com.slopus.happy.agent.TeamAgent.bot(json("""{"botId":"b1","name":"Release","avatar":{"kind":"emoji","emoji":"🚢"}}"""))!!
        assertEquals(EntityIconLook.Emoji("🚢"), bot.icon?.look)
        val automaton = com.slopus.happy.agent.TeamAgent.automaton(json("""{"automatonId":"a1","name":"Nightly","avatar":{"kind":"image","thumbhash":"h","url":"/v0/automata/a1/avatar","digest":"d"}}"""))!!
        assertEquals(EntityIcon("/v0/automata/a1/avatar", "h"), automaton.icon)
        assertNull(com.slopus.happy.agent.TeamAgent.automaton(json("""{"automatonId":"a2","name":"Bare","avatar":null}"""))!!.icon)
    }
}
