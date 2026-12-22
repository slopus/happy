package com.slopus.happy.stickers

import com.slopus.happy.connection.TransportResponse
import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationApi
import com.slopus.happy.conversation.Mode
import com.slopus.happy.ui.stickers.StickerFixtures
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Stickers on the wire and in the picker (happy-cluster's docs/stickers.md §2, §4, §6). */
class StickersTest {
    private fun json(text: String): JsonElement = Json.parseToJsonElement(text)
    private val library = StickerFixtures.library

    @Test fun aFileWithTheFlagIsASticker() {
        val file = StickerFixtures.parsed(StickerFixtures.wand)
        assertTrue(file.animated)
        assertEquals("A magic wand throwing sparks", file.sticker?.description)
        assertEquals("p-happy", file.sticker?.packId)
        assertEquals(StickerFixtures.wand.image.digest, file.ref("m1", 0).item.digest)
    }

    @Test fun aFileWithoutItIsThePictureItWas() {
        val file = Block.parse(json("""{"type":"file","attachment":"abc","name":"a.webp","mimeType":"image/webp","size":1,"kind":"image","width":10,"height":10}""")) as Block.File
        assertNull(file.sticker)
        assertFalse(file.animated)
        assertNull(file.ref("m1", 0).item.digest)
    }

    @Test fun aSendIsTheStickerAndNoText() = runTest {
        var sent: JsonElement? = null
        val api = ConversationApi({ _, _, body, _ -> sent = body; TransportResponse(200, body = "{}".toByteArray()) })
        api.sendSticker("a1", "id-1", "s-wand", Mode("p", "m", "high", null, "auto"))
        val body = sent!!.jsonObject
        assertEquals(json("""[{"type":"sticker","stickerId":"s-wand"}]"""), body["content"])
        assertNull(body["text"])
    }

    @Test fun theServersOwnShapeParses() {
        // As happy-cluster writes it (`hc_agent::stickers`): what a sticker lacks is left out, never null.
        val sticker = """{"id":"s","packId":"p","emoji":["🎉"],"description":"Party","image":{"digest":"d1","url":"/v0/stickers/images/d1","width":512,"height":512,"thumbhash":"t","size":10,"animated":true,"durationMs":900}}"""
        val once = """{"id":"o","emoji":["👋"],"description":"One-off","image":{"digest":"d2","width":10,"height":20,"thumbhash":"t","size":1,"animated":false}}"""
        val read = StickerLibrary.parse(json("""{"packs":[{"id":"p","kind":"catalog","title":"Happy","added":true,"version":3,"stickers":[$sticker]}],"recent":[$once],"serverRecent":[]}""").jsonObject)
        assertEquals("/v0/stickers/images/d1", read.packs.single().stickers.single().image.url)
        assertNull(read.recent.single().packId)
        assertTrue(read.ownless)
        val empty = StickerLibrary.parse(json("""{"available":false,"packs":[],"recent":[],"serverRecent":[]}""").jsonObject)
        assertTrue(empty.isEmpty && empty.ownless)
        assertFalse(empty.available)
    }

    /** `available` is the server's word: the lists never stand in for it, nor contradict it. */
    @Test fun whetherThereAreAnyIsTheServersWord() {
        val pack = """{"id":"p","kind":"catalog","title":"Happy","added":true,"version":3,"stickers":[{"id":"s","emoji":["🎉"],"description":"Party","image":{"digest":"d1","width":1,"height":1}}]}"""
        fun available(field: String, packs: String = "[$pack]") = StickerLibrary.parse(json("""{$field"packs":$packs,"recent":[],"serverRecent":[]}""").jsonObject).available
        assertTrue(available(""""available":true,"""))
        assertFalse(available(""""available":false,"""))
        assertFalse("a server that doesn't say", available(""))
        assertFalse(available(""""available":"true","""))
        assertTrue(available(""""available":true,""", packs = "[]"))
    }

    @Test fun aStickerGoneIsItsOwnRefusal() {
        val gone = com.slopus.happy.agent.AgentApiException(400, "sticker_not_found", "You have no such sticker.")
        assertEquals(com.slopus.happy.messaging.MessagingRefusal.StickerGone, com.slopus.happy.messaging.ClusterMessaging.refusal(gone).refusal)
        assertEquals(
            com.slopus.happy.conversation.Problem.StickerGone,
            com.slopus.happy.conversation.Conversation.describe(com.slopus.happy.conversation.ConversationApiException(400, "sticker_not_found", "You have no such sticker.")),
        )
    }

    @Test fun thePickersReadParses() {
        val image = """{"digest":"d1","url":"/v0/stickers/images/d1","width":512,"height":256,"size":10,"animated":true}"""
        val read = StickerLibrary.parse(
            json("""{"packs":[{"id":"p","kind":"personal","title":"Mine","added":true,"version":1,"stickers":[{"id":"s","packId":"p","emoji":["🎉"],"description":"Party","image":$image},{"id":"broken"}]}],"recent":[],"serverRecent":[]}""").jsonObject,
        )
        assertEquals(listOf("s"), read.packs.single().stickers.map { it.id })
        assertTrue(read.packs.single().stickers.single().image.animated)
        assertFalse(read.ownless)
    }

    @Test fun onlyAPersonalPackIsTheMembersOwn() {
        assertTrue(library.ownless)
        assertTrue(StickerLibrary().ownless)
        assertTrue(StickerLibrary().isEmpty)
        assertFalse(library.copy(packs = library.packs + StickerPack("mine", StickerPack.PERSONAL, "My stickers", null, emptyList())).ownless)
    }

    @Test fun aPictureFromElsewhereIsReadFromTheServer() {
        val image = StickerImage.parse(json("""{"digest":"d1","url":"//evil.example/x","width":1,"height":1}"""))
        assertEquals("/v0/stickers/images/d1", image?.url)
    }

    @Test fun searchTakesAnEmojiOrWords() {
        assertEquals(listOf("s-wand", "s-ball"), library.search("🎉").map { it.id })
        assertEquals(listOf("s-cloud"), library.search("☁").map { it.id })
        assertEquals(listOf("s-robot"), library.search("HELLO robot").map { it.id })
        assertEquals(listOf("s-owl", "s-llama", "s-alien"), library.search("zoo").map { it.id })
        assertEquals(emptyList<Sticker>(), library.search("  "))
        assertEquals(emptyList<Sticker>(), library.search("submarine"))
    }

    @Test fun oneEmojiAloneOffersItsStickersRecentFirst() {
        assertEquals(listOf("s-robot", "s-llama"), library.forDraft("👋").map { it.id })
        assertEquals(listOf("s-robot", "s-llama"), library.forDraft(" 👋🏽 ").map { it.id })
        assertEquals(emptyList<Sticker>(), library.forDraft("👋👋"))
        assertEquals(emptyList<Sticker>(), library.forDraft("👋 hi"))
        assertEquals(emptyList<Sticker>(), library.forDraft(""))
    }

    @Test fun aStickerUsedLeadsTheRecentOnes() {
        assertEquals(listOf("s-robot", "s-wand", "s-owl", "s-ball"), library.used(StickerFixtures.robot).recent.map { it.id })
    }

    @Test fun itStandsInItsOwnShape() {
        assertEquals(180f to 90f, stickerSize(512.0, 256.0, 180f))
        assertEquals(90f to 180f, stickerSize(100.0, 200.0, 180f))
        assertEquals(180f to 180f, stickerSize(null, null, 180f))
    }

    @Test fun backspaceTakesAWholeEmojiOrMention() {
        assertEquals(1 to 5, EmojiKeyboard.erase("a👋🏽", 5, 5, emptyList()))
        assertEquals(2 to 4, EmojiKeyboard.erase("abcd", 2, 4, emptyList()))
        assertEquals(3 to 9, EmojiKeyboard.erase("hi @Grace", 9, 9, listOf(3..8)))
        assertNull(EmojiKeyboard.erase("a", 0, 0, emptyList()))
    }

    @Test fun theGroupsKeepWhatTheFontDraws() {
        val read = EmojiKeyboard.parse(listOf("people 😀 😃", "flags 🏁")) { it != "🏁" }
        assertEquals(listOf(EmojiCategory("people", listOf("😀", "😃"))), read)
    }
}
