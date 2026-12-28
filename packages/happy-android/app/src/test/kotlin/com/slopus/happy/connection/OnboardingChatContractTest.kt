package com.slopus.happy.connection

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The onboarding chat's bodies with setup steps, open text, the theme input and a face, and from a server before them. */
class OnboardingChatContractTest {
    private fun chat(more: String, items: String = "") = OnboardingChatJson.chat(
        Json.parseToJsonElement(
            """{"status":"waiting","items":[$items],"cursor":"c1","awaiting":"a1",
                "server":{"id":"srv","name":"new-abc","url":"https://new-abc.happy-clusters.com/"},$more}""",
        ) as JsonObject,
    )

    @Test fun anAgentItemOffersAStepAndTheServersOwnItemSaysWhatItCameTo() {
        val read = chat(
            """"input":{"kind":"step","step":"plugins","focus":"github"},"text_open":true,"avatar":"founder"""",
            """{"id":"a1","role":"agent","text":"Connect GitHub.","option_id":null,"reply_to":null,"step":null,"offers_step":"plugins","offers_focus":"github","created_at":"t"},
               {"id":"u1","role":"user","text":"Connected GitHub as sam","option_id":null,"reply_to":null,"step":{"id":"plugins","outcome":"done"},"created_at":"t"},
               {"id":"u2","role":"user","text":"Skipped","step":{"id":"computer","outcome":"skipped"},"created_at":"t"}""",
        )
        assertEquals(ChatInput.Step("plugins", "github"), read.input)
        assertTrue(read.textOpen)
        assertTrue(read.steady)
        assertEquals(ChatAvatar.Founder, read.avatar)
        assertEquals("plugins" to "github", read.items[0].offersStep to read.items[0].offersFocus)
        assertNull(read.items[0].step)
        assertEquals(ChatStepResult("plugins", skipped = false), read.items[1].step)
        assertEquals(ChatStepResult("computer", skipped = true), read.items[2].step)
    }

    @Test fun aCardsWordsReadWithTheirMarkdownAndWithoutIt() {
        fun copy(words: String) = chat(
            """"input":{"kind":"step","step":"computer","copy":$words}""",
            """{"id":"a1","role":"agent","text":"Your computer.","offers_step":"computer","offers_copy":$words,"created_at":"t"}""",
        ).let {
            assertEquals((it.input as ChatInput.Step).copy, it.items.single().offersCopy)
            it.items.single().offersCopy
        }
        // A list reads the same as its Markdown: it is Markdown all the same.
        assertEquals(
            StepCopy(
                body = "1. one", bodyMarkdown = "1. one", screenBody = "Do this", screenBodyMarkdown = "Do **this**",
                waitingTitle = "Over there", waitingBody = "Finish", waitingBodyMarkdown = "*Finish*",
            ),
            copy("""{"body":"1. one","body_markdown":"1. one","screen_body":"Do this","screen_body_markdown":"Do **this**","waiting_title":"Over there","waiting_body":"Finish","waiting_body_markdown":"*Finish*"}"""),
        )
        // A server before them, and words of another kind.
        assertEquals(StepCopy(body = "Plain"), copy("""{"body":"Plain","body_markdown":7,"waiting_title":" "}"""))
        assertNull(copy("""{"body_markdown":""}"""))
    }

    @Test fun theThemeInputOffersOnlyTheLooksTheSettingTakes() {
        val named = chat(""""input":{"kind":"theme","themes":[{"id":"system","label":"System"},{"id":"dark","label":"Dark"},{"id":"midnight","label":"Midnight"}]}""")
        assertEquals(ChatInput.Theme(listOf(ChatLook("system", "System"), ChatLook("dark", "Dark"))), named.input)
        // No looks named, or none this app has: the standard ones.
        assertEquals(ChatInput.Theme(ChatLook.STANDARD), chat(""""input":{"kind":"theme"}""").input)
        assertEquals(ChatInput.Theme(ChatLook.STANDARD), chat(""""input":{"kind":"theme","themes":[{"id":"midnight","label":"Midnight"}]}""").input)
        assertEquals(listOf("system", "light", "dark"), ChatLook.STANDARD.map { it.id })
    }

    @Test fun optionsMayTakeWordsToo() {
        val both = chat(""""input":{"kind":"options","options":[{"id":"code","label":"Building software"}],"text":{"placeholder":"Or say it in your own words"}},"text_open":true""")
        assertEquals(ChatInput.Options(listOf(ChatOption("code", "Building software")), placeholder = "Or say it in your own words"), both.input)
        assertTrue(both.textOpen)
        // Words offered with no placeholder of their own.
        assertEquals(ChatInput.Options(listOf(ChatOption("code", "Building software"))), chat(""""input":{"kind":"options","options":[{"id":"code","label":"Building software"}],"text":{}},"text_open":true""").input)
        // Options alone: the server says so, and it is still one with the steps.
        val alone = chat(""""input":{"kind":"options","options":[{"id":"code","label":"Building software"}]},"text_open":false""")
        assertFalse(alone.textOpen)
        assertTrue(alone.steady)
    }

    @Test fun aServerBeforeTheStepsReadsAsItDid() {
        val old = chat(""""input":{"kind":"options","options":[{"id":"code","label":"Building software"}]}""", """{"id":"a1","role":"agent","text":"Hi","option_id":null,"created_at":"t"}""")
        assertFalse(old.textOpen)
        assertFalse(old.steady)
        assertNull(old.avatar)
        assertEquals(ChatInput.Options(listOf(ChatOption("code", "Building software"))), old.input)
        assertNull(old.items.single().offersStep)
        assertEquals(ChatInput.Text("e.g. acme"), chat(""""input":{"kind":"text","placeholder":"e.g. acme"}""").input)
        assertEquals(ChatInput.None, chat(""""input":{"kind":"none"}""").input)
        assertEquals(ChatInput.None, chat(""""input":null""").input)
    }

    @Test fun anInputKindThisAppDoesNotKnowIsAnsweredInWords() {
        assertEquals(ChatInput.Text(null), chat(""""input":{"kind":"date","min":"2027-01-01"}""").input)
        // A step with no id has no card to show.
        assertEquals(ChatInput.Text(null), chat(""""input":{"kind":"step"}""").input)
        assertNull(ChatAvatar.from("robot"))
        assertEquals(ChatAvatar.Happy, chat(""""input":null,"avatar":"happy"""").avatar)
    }

    @Test fun aMultipleInputIsTickedTogetherAndItsItemSaysWhichOnes() {
        val read = chat(
            """"input":{"kind":"options","multiple":true,"options":[{"id":"a","label":"Research"},{"id":"b","label":"Code"}],"text":{}},"text_open":true""",
            """{"id":"u1","role":"user","text":"Research, Code","option_ids":["a","b"],"reply_to":"a0","created_at":"t"}""",
        )
        assertEquals(ChatInput.Options(listOf(ChatOption("a", "Research"), ChatOption("b", "Code")), multiple = true), read.input)
        assertEquals(listOf("a", "b"), read.items.single().optionIds)
        assertNull(read.items.single().optionId)
        // Without it, one pick as before.
        assertFalse((chat(""""input":{"kind":"options","options":[{"id":"a","label":"Research"}]}""").input as ChatInput.Options).multiple)
    }

    @Test fun anOptionMayHaveAPictureByUrlOrByTheChatsOwnMedia() {
        val digest = "ab".repeat(32)
        val read = chat(
            """"input":{"kind":"options","options":[
                {"id":"a1","label":"Calm","image":{"media":"$digest","mime":"image/png","width":1024,"height":1024}},
                {"id":"a2","label":"Bright","image":{"url":"https://cdn.example.com/a2.png"}},
                {"id":"bad","label":"Odd","image":{"url":"http://example.com/x.png"}},
                {"id":"again","label":"Try again"}]}""",
        )
        val options = (read.input as ChatInput.Options).options
        assertEquals(ChatImage(null, digest, "image/png", 1024, 1024), options[0].image)
        assertEquals(ChatImage("https://cdn.example.com/a2.png", null), options[1].image)
        // A picture this app can't read leaves a plain option; a plain one stays plain.
        assertNull(options[2].image)
        assertNull(options[3].image)
        assertEquals("onboarding-chat/media/$digest", options[0].image?.key)
    }

    @Test fun anAgentItemsAttachmentsAreReadAndWhatCannotBeShownIsLeftOut() {
        val digest = "0f".repeat(32)
        val read = chat(
            """"input":null""",
            """{"id":"a1","role":"agent","text":"Done.","created_at":"t","attachments":[
                {"kind":"image","media":"$digest","mime":"image/png","width":512,"height":512},
                {"kind":"video","url":"https://cdn.example.com/tour.mp4","title":"A tour"},
                {"kind":"link","url":"https://happy.engineering/terms","title":"Terms of use\nand more"},
                {"kind":"file","url":"https://happy.engineering/terms.pdf","title":"Terms of use (PDF)"},
                {"kind":"link","url":"javascript:alert(1)"},
                {"kind":"image","media":"not-a-digest"},
                {"kind":"audio","url":"https://cdn.example.com/a.mp3"}]}""",
        )
        assertEquals(
            listOf(
                ChatAttachment.Image(ChatImage(null, digest, "image/png", 512, 512)),
                ChatAttachment.Video(ChatImage("https://cdn.example.com/tour.mp4", null), "A tour"),
                // One line of a title.
                ChatAttachment.Link("https://happy.engineering/terms", "Terms of use"),
                ChatAttachment.Link("https://happy.engineering/terms.pdf", "Terms of use (PDF)", file = true),
            ),
            read.items.single().attachments,
        )
    }

    @Test fun aVideoAtAYouTubeAddressIsYouTubesAndOneWithNoVideoIsALink() {
        val read = chat(
            """"input":null""",
            """{"id":"a1","role":"agent","text":"Watch.","created_at":"t","attachments":[
                {"kind":"video","url":"https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=90","title":"A tour"},
                {"kind":"video","url":"https://youtu.be/aqz-KE-bpKQ"},
                {"kind":"video","url":"https://www.youtube.com/@happy","title":"Our channel"},
                {"kind":"video","url":"https://cdn.example.com/tour.mp4"}]}""",
        )
        val (tour, plain, channel, recording) = read.items.single().attachments
        assertEquals(ChatAttachment.YouTube("dQw4w9WgXcQ", 90), (tour as ChatAttachment.Video).youtube)
        assertEquals("A tour", tour.title)
        assertEquals("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&start=90", tour.youtube?.embed)
        assertEquals("https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg", tour.youtube?.thumbnail)
        assertEquals("https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ?rel=0", (plain as ChatAttachment.Video).youtube?.embed)
        // YouTube with no video: its link, never a recording for our player.
        assertEquals(ChatAttachment.Link("https://www.youtube.com/@happy", "Our channel"), channel)
        assertNull((recording as ChatAttachment.Video).youtube)
    }
}
