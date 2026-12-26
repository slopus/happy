package com.slopus.happy.agent

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** A bot's `avatar` read as tasks' are (`capabilities.entityPictures`). */
class EntityIconsTest {
    private fun bot(avatar: JsonObject?) = buildJsonObject {
        put("id", "b1")
        if (avatar != null) put("avatar", avatar)
    }

    @Test fun aBotsCatalogIconIsItsTintedIcon() {
        val icon = EntityIcon.bot(bot(buildJsonObject { put("kind", "icon"); put("source", "catalog"); put("name", "rocket"); put("color", "#1a73e8"); put("thumbhash", "h") }))
        assertEquals(EntityIcon("/v0/entity-icons/rocket.png?color=%231a73e8", "h", EntityIconLook.Catalog("rocket", "#1a73e8")), icon)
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
        assertEquals(EntityIcon("/v0/entity-icons/art/ocean.png", "h", EntityIconLook.Art("ocean")), art)
        assertEquals(EntityIconLook.Emoji("👍🏽"), EntityIcon.bot(bot(buildJsonObject { put("kind", "emoji"); put("emoji", "👍🏽") }))?.look)
        val icon = EntityIcon.of("/v0/tasks/t1/avatar", buildJsonObject { put("kind", "icon"); put("source", "catalog"); put("name", "rocket"); put("color", "#1a73e8"); put("darkColor", "#8ab4f8") })
        assertEquals("#8ab4f8", icon?.darkColor)
        assertNull(EntityIcon.of("/v0/tasks/t1/avatar", buildJsonObject { put("kind", "icon"); put("source", "catalog"); put("name", "rocket") }))
    }

    /** One copy of a built-in icon is kept, however many wear it: all read it where the picker does. */
    @Test fun aBuiltInIconIsReadAtOneAddressWhateverWearsIt() {
        fun catalog(color: String) = buildJsonObject { put("kind", "icon"); put("source", "catalog"); put("name", "rocket"); put("color", color); put("thumbhash", "h") }
        val task = EntityIcon.of(EntityIcon.taskPath("t1"), catalog("#1a73e8"))!!
        assertEquals(EntityIconLook.Catalog("rocket", "#1a73e8").path, task.path)
        assertEquals(task.path, EntityIcon.of(EntityIcon.channelPath("c1"), catalog("#1A73E8"))!!.path)
        assertEquals("/v0/entity-icons/rocket.png?color=%231a73e8&size=128&theme=dark", EntityIcon.themed(EntityIcon.sized(task.path, 100), true))
        // Another colour is another picture.
        assertNotEquals(task.path, EntityIcon.of(EntityIcon.taskPath("t1"), catalog("#d93025"))!!.path)
        // A Space's, which it reads itself; kept and read again, any is as it was.
        val space = com.slopus.happy.spaces.Space("s1", "html", "Board", "u1", "v", 1, null, avatar = com.slopus.happy.spaces.Space.Avatar("icon", "h", "catalog", "rocket", "#1a73e8"))
        assertEquals(task.path, space.icon?.path)
        assertEquals(task, EntityIcon.of(EntityIcon.taskPath("t1"), task.toJson()))
    }

    /** A team's own icon is its wearer's, at an address that changes with its picture and colour, so an old copy is never drawn as the new one. */
    @Test fun aCustomIconsAddressChangesWithIt() {
        fun custom(hash: String?, color: String) = EntityIcon.of("/v0/tasks/t1/avatar", buildJsonObject { put("kind", "icon"); put("source", "custom"); put("color", color); hash?.let { put("thumbhash", it) } })!!.path
        val path = custom("h", "#188038")
        assertTrue(path, Regex("/v0/tasks/t1/avatar\\?v=[0-9a-f]{12}").matches(path))
        assertEquals("$path&size=64", EntityIcon.sized(path, 64))
        assertEquals(path, custom("h", "#188038"))
        assertEquals(4, setOf(path, custom("h2", "#188038"), custom("h", "#d93025"), custom(null, "#188038")).size)
        assertEquals(custom("h", "#aabbcc"), custom("h", "#AABBCC"))
        // A picture and an emoji stay at their wearer's.
        assertEquals("/v0/tasks/t1/avatar", EntityIcon.of("/v0/tasks/t1/avatar", buildJsonObject { put("kind", "image"); put("thumbhash", "h") })?.path)
        assertEquals("/v0/tasks/t1/avatar", EntityIcon.of("/v0/tasks/t1/avatar", buildJsonObject { put("kind", "emoji"); put("emoji", "🦊") })?.path)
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
