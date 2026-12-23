package com.slopus.happy.agent

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/** A bot's `avatar` read as tasks' are (`capabilities.entityPictures`). */
class EntityIconsTest {
    private fun bot(avatar: JsonObject?) = buildJsonObject {
        put("id", "b1")
        if (avatar != null) put("avatar", avatar)
    }

    @Test fun aBotsCatalogIconIsItsTintedIcon() {
        val icon = EntityIcon.bot(bot(buildJsonObject { put("kind", "icon"); put("source", "catalog"); put("name", "rocket"); put("color", "#1a73e8"); put("thumbhash", "h") }))
        assertEquals(EntityIcon("/v0/bots/b1/avatar", "h", EntityIconLook.Catalog("rocket", "#1a73e8")), icon)
    }

    @Test fun aBotsCustomIconKeepsItsColour() {
        val icon = EntityIcon.bot(bot(buildJsonObject { put("kind", "icon"); put("source", "custom"); put("color", "#188038") }))
        assertEquals(EntityIconLook.Custom("#188038"), icon?.look)
    }

    @Test fun aPictureFromBeforeKindsIsAPicture() {
        assertEquals(EntityIcon("/v0/bots/b1/avatar", "h"), EntityIcon.bot(bot(buildJsonObject { put("thumbhash", "h") })))
        assertEquals(EntityIcon("/v0/bots/b1/avatar", "h"), EntityIcon.bot(bot(buildJsonObject { put("kind", "image"); put("thumbhash", "h"); put("source", "upload") }))))
        assertNull(EntityIcon.bot(bot(null)))
    }

    @Test fun aRenditionIsTheSmallestServedAtLeastAsBig() {
        assertEquals("/v0/bots/b1/avatar?size=128", EntityIcon.sized(EntityIcon.botPath("b1"), 100))
    }
}
