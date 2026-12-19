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

    @Test fun anInputAloneReadsAsAReadDoesAndSaysWhetherItTakesWords() {
        fun input(json: String) = Json.parseToJsonElement(json) as JsonObject
        val both = input("""{"kind":"options","options":[{"id":"fix_bug","label":"Fix a bug"},{"id":"review_prs","label":"Review open PRs"}],"text":{"placeholder":"Something else? Type it"}}""")
        assertEquals(
            ChatInput.Options(listOf(ChatOption("fix_bug", "Fix a bug"), ChatOption("review_prs", "Review open PRs")), placeholder = "Something else? Type it"),
            OnboardingChatJson.input(both),
        )
        assertTrue(OnboardingChatJson.takesWords(both))
        // A text object with no placeholder still takes words; the field then has its own.
        val bare = input("""{"kind":"options","options":[{"id":"skip","label":"Skip"}],"text":{}}""")
        assertNull((OnboardingChatJson.input(bare) as ChatInput.Options).placeholder)
        assertTrue(OnboardingChatJson.takesWords(bare))
        // Options alone, a step's card, the looks and nothing take none.
        val alone = input("""{"kind":"options","options":[{"id":"skip","label":"Skip"}]}""")
        assertNull((OnboardingChatJson.input(alone) as ChatInput.Options).placeholder)
        assertFalse(OnboardingChatJson.takesWords(alone))
        assertFalse(OnboardingChatJson.takesWords(input("""{"kind":"options","options":[],"text":null}""")))
        assertFalse(OnboardingChatJson.takesWords(input("""{"kind":"step","step":"computer"}""")))
        assertFalse(OnboardingChatJson.takesWords(input("""{"kind":"theme"}""")))
        assertFalse(OnboardingChatJson.takesWords(input("""{"kind":"none"}""")))
        assertFalse(OnboardingChatJson.takesWords(null))
        assertEquals(ChatInput.None, OnboardingChatJson.input(null))
        // A text input, and whatever reads as one: a kind this app doesn't know, a step with no id.
        assertTrue(OnboardingChatJson.takesWords(input("""{"kind":"text","placeholder":"e.g. acme"}""")))
        assertTrue(OnboardingChatJson.takesWords(input("""{"kind":"date"}""")))
        assertTrue(OnboardingChatJson.takesWords(input("""{"kind":"step"}""")))
    }
}
