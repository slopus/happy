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
        assertEquals(EntityIcon("/v0/bots/b1/avatar", "h"), EntityIcon.bot(bot(buildJsonObject { put("kind", "image"); put("thumbhash", "h"); put("source", "upload") })))
        assertNull(EntityIcon.bot(bot(null)))
    }

    @Test fun artAndEmojiAndADarkTone() {
        val art = EntityIcon.bot(bot(buildJsonObject { put("kind", "art"); put("name", "ocean"); put("thumbhash", "h") }))
        assertEquals(EntityIcon("/v0/bots/b1/avatar", "h", EntityIconLook.Art("ocean")), art)
        assertEquals(EntityIconLook.Emoji("👍🏽"), EntityIcon.bot(bot(buildJsonObject { put("kind", "emoji"); put("emoji", "👍🏽") }))?.look)
        val icon = EntityIcon.of("/v0/tasks/t1/avatar", buildJsonObject { put("kind", "icon"); put("source", "catalog"); put("name", "rocket"); put("color", "#1a73e8"); put("darkColor", "#8ab4f8") })
        assertEquals("#8ab4f8", icon?.darkColor)
        assertNull(EntityIcon.of("/v0/tasks/t1/avatar", buildJsonObject { put("kind", "icon"); put("source", "catalog"); put("name", "rocket") }))
    }

    @Test fun tilePaths() {
        assertEquals("/v0/entity-icons/art/ocean.png?size=64", EntityIcon.sized(EntityIconLook.Art("ocean").path, 50))
        assertEquals("/v0/tasks/t1/avatar?size=128&theme=dark", EntityIcon.themed(EntityIcon.sized("/v0/tasks/t1/avatar", 100), true))
        assertEquals("/v0/tasks/t1/avatar?size=128", EntityIcon.themed(EntityIcon.sized("/v0/tasks/t1/avatar", 100), false))
    }

    @Test fun theCatalogsDarkTonesAndEmoji() {
        val catalog = EntityIconCatalog.of(kotlinx.serialization.json.Json.parseToJsonElement(
            """{"icons":["rocket"],"colors":["#1a73e8","#d93025"],"darkColors":["#8ab4f8"],"art":["ocean"],"emoji":[{"emoji":"🚀","name":"rocket","category":"travel","keywords":["launch"]}]}""",
        ) as JsonObject)
        assertEquals("#8ab4f8", catalog.darkOf("#1a73e8"))
        // A colour the server gives no dark tone falls back to itself where it's drawn.
        assertNull(catalog.darkOf("#d93025"))
        assertEquals(listOf(EntityArt("ocean")), catalog.art)
        // Art in sections (`artSections`), the names still in `art`'s order.
        assertEquals(
            listOf(EntityArt("dune", "Nature"), EntityArt("ocean", "Nature"), EntityArt("neon", "City")),
            EntityIconCatalog.of(kotlinx.serialization.json.Json.parseToJsonElement(
                """{"icons":[],"colors":[],"art":["dune","ocean","neon"],"artSections":[{"id":"nature","title":"Nature","names":["dune","ocean"]},{"id":"city","title":"City","names":["neon"]}]}""",
            ) as JsonObject).art,
        )
        assertEquals(true, catalog.emoji.single().matches("launch"))
        assertEquals(false, catalog.emoji.single().matches("pizza"))
        // An older server's catalog: no tones, art or emoji.
        assertEquals(EntityIconCatalog(listOf("rocket"), listOf("#1a73e8")), EntityIconCatalog.of(kotlinx.serialization.json.Json.parseToJsonElement("""{"icons":["rocket"],"colors":["#1a73e8"]}""") as JsonObject))
    }

    @Test fun aRenditionIsTheSmallestServedAtLeastAsBig() {
        assertEquals("/v0/bots/b1/avatar?size=128", EntityIcon.sized(EntityIcon.botPath("b1"), 100))
    }
}
