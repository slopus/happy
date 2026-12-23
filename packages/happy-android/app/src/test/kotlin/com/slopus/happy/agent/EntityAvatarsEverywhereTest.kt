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
        assertEquals(EntityIcon("/v0/artifacts/r1/image", "t", EntityIconLook.Catalog("rocket", "#1a73e8"), "#8ab4f8"), artifact.avatar)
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
        assertEquals(false, botCanEdit(json("""{"id":"b1","canRename":true,"canEdit":false}""")))
        assertEquals(true, botCanEdit(json("""{"id":"b1","editable":true}""")))
        assertEquals(false, botCanEdit(json("""{"id":"b1"}""")))
    }
}
