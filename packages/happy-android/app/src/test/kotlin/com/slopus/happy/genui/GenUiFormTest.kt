package com.slopus.happy.genui

import com.slopus.happy.conversation.Block
import com.slopus.happy.conversation.ConversationRow
import com.slopus.happy.conversation.ConversationRowBuilder
import com.slopus.happy.conversation.KeptConversation
import com.slopus.happy.conversation.Message
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Gen UI forms (happy-cluster docs/genui/FORMS.md): the compiled goldens'
 * inputs and `submit` actions, the checks a field passes before it is
 * sent, what the POST carries, what each answer means, and where the
 * call's form state and the person's answer reach the transcript.
 */
class GenUiFormTest {
    private fun fixture(name: String) = GenUi.parse(File("src/debug/assets/genui/fixtures/$name.json").readText())

    private fun inputs(name: String) = GenUiForms.inputs(fixture(name)).associate { (_, input) -> input.name to input }

    @Test fun theMixedGoldenHasEveryInputAsCompiled() {
        val form = fixture("18-form")
        assertTrue(GenUiForms.isForm(form))
        val inputs = GenUiForms.inputs(form)
        assertEquals(listOf("city", "start", "people", "food", "notes", "plus_one"), inputs.map { it.second.name })
        assertEquals("select", inputs.first().first)
        val byName = inputs.associate { it.second.name to it.second }
        val city = byName.getValue("city")
        assertEquals(InputKind.Select, city.kind)
        assertEquals(SelectLayout.List, city.layout)
        assertEquals(OtherOption("Other", "Somewhere else"), city.other)
        assertEquals(IconName.MapPin, city.options.first().icon)
        assertEquals(FormValue.Select(listOf("lisbon")), GenUiForms.initial(city))
        assertEquals(InputKind.Date, byName.getValue("start").kind)
        assertTrue(byName.getValue("start").required)
        assertEquals(2.0, byName.getValue("people").min)
        assertEquals(FormValue.Text("12"), GenUiForms.initial(byName.getValue("people")))
        val food = byName.getValue("food")
        assertTrue(food.multiple)
        assertEquals(SelectLayout.Chips, food.layout)
        assertEquals(2.0, food.max)
        assertEquals(2000, byName.getValue("notes").maxLength)
        assertEquals("Only the organisers see this.", byName.getValue("notes").help)
        assertEquals("We book a double room.", byName.getValue("plus_one").description)
        assertEquals(FormValue.Toggle(false), GenUiForms.initial(byName.getValue("plus_one")))
        // Two submits, one with fixed answers.
        assertEquals(Action.Submit(JsonObject(emptyMap())), (form.elements.getValue("button") as Element.Button).action)
        assertEquals(Action.Submit(JsonObject(mapOf("declined" to JsonPrimitive(true)))), (form.elements.getValue("button-2") as Element.Button).action)
    }

    @Test fun thePickGoldenSubmitsOnPickWithPictures() {
        val cover = inputs("19-form-pick").getValue("cover")
        assertTrue(cover.submitOnPick)
        assertEquals(SelectLayout.Cards, cover.layout)
        assertEquals("assets/coast.jpg", cover.options.first().image?.file)
        assertEquals("Waves under a cliff at sunrise", cover.options.first().image?.alt)
    }

    @Test fun theApproveGoldenCarriesSubmitsOnChipsAndButtons() {
        val form = fixture("20-form-approve")
        val chip = form.elements.getValue("choices.0") as Element.Button
        assertEquals(Action.Submit(JsonObject(mapOf("decision" to JsonPrimitive("credit")))), chip.action)
        assertEquals(ButtonVariant.Chip, chip.variant)
        assertEquals(Action.Message("Ask Ada for photos of the damage first"), (form.elements.getValue("choices.1") as Element.Button).action)
        assertEquals(280, inputs("20-form-approve").getValue("note").maxLength)
    }

    @Test fun anInputMissingWhatItNeedsIsSkippedAndAnUnknownLayoutIsAList() {
        fun input(props: String) = GenUi.element(Json.parseToJsonElement("""{"type":"input","props":$props}"""))
        assertNull("no name", input("""{"kind":"text","label":"A","required":false}"""))
        assertNull("bad name", input("""{"name":"Bad","kind":"text","label":"A","required":false}"""))
        assertNull("unknown kind", input("""{"name":"a","kind":"colour","label":"A","required":false}"""))
        assertNull("select without options", input("""{"name":"a","kind":"select","label":"A","required":false,"options":[],"multiple":false,"layout":"list"}"""))
        val wavy = input("""{"name":"a","kind":"select","label":"A","required":false,"options":[{"value":"x","label":"X"}],"multiple":false,"layout":"wavy"}""") as Element.Input
        assertEquals(SelectLayout.List, wavy.layout)
        val multiDropdown = input("""{"name":"a","kind":"select","label":"A","required":false,"options":[{"value":"x","label":"X"}],"multiple":true,"layout":"dropdown"}""") as Element.Input
        assertEquals(SelectLayout.List, multiDropdown.layout)
        val pickWithOther = input("""{"name":"a","kind":"select","label":"A","required":false,"options":[{"value":"x","label":"X"}],"multiple":false,"layout":"list","other":{"label":"Other"},"submitOnPick":true}""") as Element.Input
        assertFalse("submitOnPick never with other", pickWithOther.submitOnPick)
        // A submit with values that aren't an object is no action: drawn disabled.
        val bad = GenUi.element(Json.parseToJsonElement("""{"type":"button","props":{"label":"Go","action":{"type":"submit","values":[1]}}}""")) as Element.Button
        assertEquals(Action.Unsupported("submit"), bad.action)
        // Artifacts never run it: forms live in tool calls only.
        assertFalse(GenUiActions.enabled(Action.Submit(JsonObject(emptyMap())), GenUiHostKind.Cluster, true, GenUiCapabilities(true, true)))
    }

    @Test fun fieldsAreCheckedAsTheContractSays() {
        val byName = inputs("18-form")
        val start = byName.getValue("start")
        assertEquals(FieldError.Required, GenUiForms.check(start, FormValue.Text("")))
        assertEquals(FieldError.Date, GenUiForms.check(start, FormValue.Text("2027-02-30")))
        assertNull(GenUiForms.check(start, FormValue.Text("2027-03-02")))
        val people = byName.getValue("people")
        assertEquals(FieldError.Number, GenUiForms.check(people, FormValue.Text("twelve")))
        assertEquals(FieldError.BelowMin("2"), GenUiForms.check(people, FormValue.Text("1")))
        assertEquals(FieldError.AboveMax("40"), GenUiForms.check(people, FormValue.Text("41")))
        assertNull(GenUiForms.check(people, FormValue.Text("")))
        assertNull(GenUiForms.check(people, FormValue.Text("12.5")))
        val food = byName.getValue("food")
        assertEquals(FieldError.TooMany(2), GenUiForms.check(food, FormValue.Select(listOf("veg", "vegan", "gf"))))
        assertNull(GenUiForms.check(food, FormValue.Select(listOf("veg", "gf"))))
        val city = byName.getValue("city")
        assertEquals(FieldError.OtherEmpty, GenUiForms.check(city, FormValue.Select(emptyList(), otherPicked = true)))
        assertEquals(FieldError.TooLong(2000), GenUiForms.check(byName.getValue("notes"), FormValue.Text("x".repeat(2001))))
        val agree = Element.Input("agree", "I agree", InputKind.Toggle, required = true)
        assertEquals(FieldError.Required, GenUiForms.check(agree, FormValue.Toggle(false)))
        assertNull(GenUiForms.check(agree, FormValue.Toggle(true)))
        val email = Element.Input("email", "Email", InputKind.Email)
        assertEquals(FieldError.Email, GenUiForms.check(email, FormValue.Text("ada@")))
        assertNull(GenUiForms.check(email, FormValue.Text("ada@example.com")))
        val url = Element.Input("url", "Link", InputKind.Url)
        assertEquals(FieldError.Url, GenUiForms.check(url, FormValue.Text("example.com")))
        assertNull(GenUiForms.check(url, FormValue.Text("https://example.com/log")))
        val short = Element.Input("t", "Title", InputKind.Text, minLength = 5)
        assertEquals(FieldError.TooShort(5), GenUiForms.check(short, FormValue.Text("abc")))
    }

    @Test fun picksFollowTheOptionsOrderAndOtherReplacesASingleChoice() {
        val byName = inputs("18-form")
        val food = byName.getValue("food")
        var picked = FormValue.Select(emptyList())
        picked = GenUiForms.toggle(food, picked, "gf")
        picked = GenUiForms.toggle(food, picked, "veg")
        assertEquals(listOf("veg", "gf"), picked.selected)
        picked = GenUiForms.toggle(food, picked, "gf")
        assertEquals(listOf("veg"), picked.selected)
        val city = byName.getValue("city")
        val other = GenUiForms.toggle(city, GenUiForms.initial(city) as FormValue.Select, null)
        assertEquals(FormValue.Select(emptyList(), otherPicked = true), other)
        // The words stay for a return to Other, but aren't sent while an option is picked.
        val kyoto = GenUiForms.toggle(city, other.copy(other = "Porto"), "kyoto")
        assertEquals(FormValue.Select(listOf("kyoto"), otherPicked = false, other = "Porto"), kyoto)
        assertEquals(Json.parseToJsonElement("""{"selected":["kyoto"],"other":null}"""), GenUiForms.values(listOf(city), mapOf("city" to kyoto))["city"])
    }

    @Test fun thePostSendsEveryInputAndNeverTheFixedValues() {
        val inputs = GenUiForms.inputs(fixture("18-form")).map { it.second }
        val values = GenUiForms.values(
            inputs,
            mapOf(
                "city" to FormValue.Select(emptyList(), otherPicked = true, other = "Porto"),
                "start" to FormValue.Text("2027-03-02"),
                "notes" to FormValue.Text("  "),
            ),
        )
        val expected = Json.parseToJsonElement(
            """{"city":{"selected":[],"other":"Porto"},"start":"2027-03-02","people":"12","food":{"selected":[],"other":null},"notes":null,"plus_one":false}""",
        )
        assertEquals(expected, values)
        val body = GenUiForms.body("s1", "button-2", values)
        assertEquals(setOf("id", "element", "values"), body.keys)
        assertFalse("the server merges a submit's fixed values", "declined" in body.getValue("values").jsonObject)
        assertEquals("/v0/agents/a%201/tool-calls/c1/form", GenUiForms.path("a 1", "c1", com.slopus.happy.agent.AgentClient::escape))
    }

    private val submitted = """{"mode":"wait","state":"submitted","expiresAt":null,"submission":{"element":"button","values":{"note":"Sorry","decision":"approve"},"userId":"u1","at":1797000000000}}"""

    @Test fun answersMeanWhatTheContractSays() {
        val taken = GenUiForms.answer(200, Json.parseToJsonElement("""{"form":$submitted}""")) as FormAnswer.Taken
        assertEquals(FormState.Submitted, taken.form.state)
        assertEquals("button", taken.form.submission?.element)
        assertEquals(1797000000000, taken.form.submission?.at)
        val closed = GenUiForms.answer(409, Json.parseToJsonElement("""{"form":{"mode":"wait","state":"expired","expiresAt":1,"submission":null}}""")) as FormAnswer.Closed
        assertEquals(FormState.Expired, closed.form?.state)
        val invalid = GenUiForms.answer(422, Json.parseToJsonElement("""{"error":"invalid","fields":[{"name":"start","message":"Pick a day in 2027"}]}""")) as FormAnswer.Invalid
        assertEquals(mapOf("start" to "Pick a day in 2027"), invalid.fields)
        assertEquals(FormAnswer.Retry, GenUiForms.answer(503, null))
        assertEquals(FormAnswer.Retry, GenUiForms.answer(0, null))
        assertEquals(FormAnswer.Refused("forbidden"), GenUiForms.answer(403, Json.parseToJsonElement("""{"error":"forbidden"}""")))
        assertEquals(FormState.Unknown, GenUiForm.parse(Json.parseToJsonElement("""{"state":"paused"}"""))?.state)
        assertNull(GenUiForm.parse(JsonNull))
    }

    @Test fun aSubmittedFormShowsTheRecordedAnswers() {
        val form = GenUiForm.parse(Json.parseToJsonElement(submitted))!!
        val note = inputs("20-form-approve").getValue("note")
        assertEquals(FormValue.Text("Sorry"), GenUiForms.submitted(note, form.submission!!.values))
        val city = inputs("18-form").getValue("city")
        val values = Json.parseToJsonElement("""{"city":{"selected":[],"other":"Porto"}}""").jsonObject
        assertEquals(FormValue.Select(emptyList(), otherPicked = true, other = "Porto"), GenUiForms.submitted(city, values))
    }

    @Test fun theCallsFormAndTheAnswerReachTheTranscript() {
        val document = Json.parseToJsonElement(File("src/debug/assets/genui/fixtures/20-form-approve.json").readText())
        val call = Block.parse(
            Json.parseToJsonElement(
                """{"type":"tool_call","id":"c1","name":"gen_ui","status":"running","presentation":{"type":"gen_ui","document":$document},"form":$submitted}""",
            ),
        ) as Block.ToolCall
        val row = ConversationRowBuilder().rows(Message("m", "agent", 0, listOf(call)), "a1", null, false).single() as ConversationRow.GenUi
        assertEquals(FormState.Submitted, row.form?.state)
        assertTrue(row.document.drawable)
        // Kept on the phone with its form.
        val kept = Message.parse(KeptConversation.messageJson(Message("m", "agent", 0, listOf(call))))!!
        assertEquals(call.form, (kept.content.single() as Block.ToolCall).form)

        val answer = Message.parse(
            Json.parseToJsonElement(
                """{"id":"u","role":"user","createdAt":1,"status":"accepted","content":[{"type":"text","text":"Note: Sorry\nDecision: approve"}],""" +
                    """"metadata":{"genUiForm":{"toolCall":{"agentId":"a1","callId":"c1"},"status":"submitted","element":"button","values":{},"submittedBy":"u1","at":1}}}""",
            ),
        )!!
        val note = ConversationRowBuilder().rows(answer, "a1", null, false).single() as ConversationRow.SelfNote
        assertTrue(note.formAnswer)
        assertEquals("Note: Sorry\nDecision: approve", note.text)
        assertEquals(answer.genUiForm, Message.parse(KeptConversation.messageJson(answer))!!.genUiForm)
    }
}
