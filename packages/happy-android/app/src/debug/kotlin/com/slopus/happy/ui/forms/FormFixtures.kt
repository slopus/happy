package com.slopus.happy.ui.forms

import com.slopus.happy.forms.AnsweredBy
import com.slopus.happy.forms.FormAnswerer
import com.slopus.happy.forms.FormDevice
import com.slopus.happy.forms.FormOrder
import com.slopus.happy.forms.FormOutcome
import com.slopus.happy.forms.FormReply
import com.slopus.happy.forms.FormRequest
import com.slopus.happy.forms.FormResponse
import com.slopus.happy.forms.FormSource
import com.slopus.happy.forms.FormStatus
import com.slopus.happy.forms.FormWire
import com.slopus.happy.forms.PendingSummary
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.update
import kotlinx.serialization.json.JsonObject

/**
 * Debug builds only: forms in the contract's own JSON (docs/genui-forms.md
 * 4.1), read through [FormWire] as the server's would be, and a source that
 * answers them in memory as Steve on this Android phone.
 */
object FormFixtures {
    const val AGENT = "a-deploy"

    /** Every fixture at [now]: four waiting, and four already settled for the transcript. */
    fun all(now: Long): List<FormRequest> = listOf(
        join(now), handbook(now), question(now), secret(now),
        settled("frm_done_join", "Let “Deploy bot” use joy?", now - 3_600_000, """"status":"answered","outcome":"approved","origin":"system","security":true,"kind":"join_computer","actions":[{"id":"approve","label":"Approve","style":"primary"},{"id":"deny","label":"Deny","style":"destructive"}],"response":{"action":"approve","values":{},"by":"person","answeredBy":{"userId":"u-steve","name":"Steve"},"answeredAt":${now - 3_540_000},"device":{"deviceId":"d1","platform":"ios","appVersion":"2026.12.5","name":"Steve’s iPhone"}}"""),
        settled("frm_done_timeout", "Run the database migration on prod?", now - 3_000_000, """"status":"expired","outcome":"expired","origin":"system","security":true,"kind":"permission","expiresAt":${now - 2_880_000},"onTimeout":{"action":"deny"},"response":{"action":"deny","values":{},"by":"timeout","answeredAt":${now - 2_880_000}}"""),
        settled("frm_done_question", "Which branch should the release go out from?", now - 2_400_000, """"status":"answered","outcome":"answered","origin":"agent","kind":"question","actions":[{"id":"send","label":"Send","style":"primary"}],"response":{"action":"send","values":{"branch":"main"},"by":"person","answeredBy":{"userId":"u-ada","name":"Ada"},"answeredAt":${now - 2_300_000},"device":{"deviceId":"d2","platform":"desktop","appVersion":"2026.12.4"}}"""),
        settled("frm_done_cancel", "Pick a name for the new bot", now - 1_800_000, """"status":"canceled","outcome":"canceled","origin":"agent","kind":"question","resolution":{"reason":"The person replied in the chat."}"""),
    )

    fun pendingOnly(now: Long) = all(now).filter { it.pending }

    fun big(now: Long) = listOf(bigHandbook(now), bigQuestion(now))

    private fun form(json: String): FormRequest = FormWire.form(FormWire.parse(json) as JsonObject) ?: error("bad fixture")

    private fun settled(id: String, title: String, at: Long, rest: String) =
        form("""{"id":"$id","agentId":"$AGENT","title":"$title","createdAt":$at,$rest}""")

    /** Joining a private computer: Happy's own, security, critical, blocking, 2 minutes then denied. */
    fun join(now: Long) = form(
        """
        {"id":"frm_join","agentId":"$AGENT","toolCallId":"call_join","origin":"system","security":true,
         "kind":"join_computer","category":"security","severity":"critical","urgency":"urgent","blocking":true,
         "topLabel":"Security · Computer access","topLabelKey":"security.computer_access",
         "title":"Let “Deploy bot” use core?",
         "bodyMarkdown":"**core** is Kirill’s private computer. Deploy bot will be able to run commands, read and write files in its workspace, and reach the network from there.",
         "document":null,
         "actions":[{"id":"approve","label":"Approve","style":"primary"},{"id":"deny","label":"Deny","style":"destructive"}],
         "createdAt":${now - 18_000},"expiresAt":${now + 102_000},"onTimeout":{"action":"deny","values":null},
         "audience":{"kind":"users","userIds":["u-steve"]},"canAnswer":true,"status":"pending","route":"server_action",
         "serverAction":{"type":"join_computer","params":{"computerName":"core"}},"version":"1"}
        """,
    )

    /** A handbook review from before edits took effect by themselves: read, with nothing to apply. */
    fun handbook(now: Long) = form(
        """
        {"id":"frm_handbook","agentId":"$AGENT","toolCallId":"call_hb","origin":"system","security":false,
         "kind":"handbook_apply","category":"development","severity":"normal","urgency":"normal","blocking":false,
         "topLabel":"Handbook · Review","title":"Apply 1 handbook page?",
         "bodyMarkdown":"**Releasing Happy iOS & Android** — the agent proposes a step for Android emulators.\n\n```diff\n--- a/releasing-mobile.md\n+++ b/releasing-mobile.md\n@@ -12,4 +12,6 @@\n ## Before the build\n-Use any Mac mini.\n+Use the Mac mini with the fewest agents on it.\n+Delete emulators you created once the work is accepted.\n Check the version and build numbers.\n```",
         "document":${buttons("apply" to "Approve & Apply" to "primary", "dismiss" to "Dismiss" to "secondary")},
         "actions":[{"id":"apply","label":"Approve & Apply","style":"primary"},{"id":"dismiss","label":"Dismiss","style":"secondary"}],
         "createdAt":${now - 240_000},"audience":{"kind":"permission","permission":"handbook.apply"},"canAnswer":true,
         "status":"pending","route":"server_action","serverAction":{"type":"handbook_apply","params":{}}}
        """,
    )

    /** An agent's multiple-choice question; its own words claim nothing it can't be. */
    fun question(now: Long) = form(
        """
        {"id":"frm_question","agentId":"$AGENT","toolCallId":"call_q","origin":"agent","security":false,
         "kind":"question","category":"development","severity":"normal","urgency":"normal","blocking":true,
         "topLabel":"Development · Question","title":"Should CI retry flaky tests?",
         "bodyMarkdown":"LoginTest failed twice this week on the splash race. I fixed the race; retries would hide the next one.",
         "document":${questionDocument()},
         "actions":[{"id":"send","label":"Send","style":"primary"}],
         "createdAt":${now - 600_000},"expiresAt":${now + 1_800_000},"onTimeout":{"action":"default","values":{"retries":"none"}},
         "canAnswer":true,"status":"pending","route":"tool_result"}
        """,
    )

    /** A secret request: Happy's own, security, write-only. */
    fun secret(now: Long) = form(
        """
        {"id":"frm_secret","agentId":"$AGENT","toolCallId":"call_secret","origin":"system","security":true,
         "kind":"secret","category":"security","severity":"normal","urgency":"normal","blocking":true,
         "topLabel":"Security · Secret needed","title":"Add SENTRY_AUTH_TOKEN for Deploy bot",
         "bodyMarkdown":"Needed to upload the Android build’s symbols. Stored as a team secret on this server.",
         "actions":[{"id":"save","label":"Save secret","style":"primary"},{"id":"decline","label":"Decline","style":"secondary"}],
         "createdAt":${now - 120_000},"canAnswer":true,"status":"pending","route":"tool_result"}
        """,
    )

    /** A large handbook review: three pages, each with a long diff. */
    fun bigHandbook(now: Long): FormRequest {
        fun page(name: String, n: Int): String {
            val lines = (1..n).joinToString("\\n") { i -> if (i % 3 == 0) "-Old step $i of $name." else if (i % 3 == 1) "+New step $i of $name, said more plainly." else " Context line $i." }
            return "**$name**\\n\\n```diff\\n--- a/$name.md\\n+++ b/$name.md\\n@@ -1,$n +1,$n @@\\n$lines\\n```"
        }
        val body = listOf(page("Releasing Happy iOS & Android", 18), page("Computers: Macs only for iOS", 14), page("Talking to Users", 12)).joinToString("\\n\\n")
        return form(
            """
            {"id":"frm_big_handbook","agentId":"$AGENT","origin":"system","security":false,"kind":"handbook_apply","category":"development",
             "topLabel":"Handbook · Review","title":"Apply 3 handbook pages?",
             "bodyMarkdown":"The agent rewrote three pages after this week’s releases. Each change is below; nothing applies until you approve.\n\n$body",
             "actions":[{"id":"apply","label":"Approve & Apply","style":"primary"},{"id":"dismiss","label":"Dismiss","style":"secondary"}],
             "createdAt":${now - 200_000},"canAnswer":true,"status":"pending","route":"server_action"}
            """,
        )
    }

    /** A large agent question: seven options and a text area. */
    fun bigQuestion(now: Long) = form(
        """
        {"id":"frm_big_question","agentId":"$AGENT","origin":"agent","kind":"question","category":"development","blocking":true,
         "topLabel":"Question · Agent waiting","title":"How should the release notes be written?",
         "bodyMarkdown":"I have the changelog for 2026.12.6: 41 commits, 9 user-visible changes. Pick a style and tell me anything to leave out.",
         "document":{"genuiRender":1,"root":"root","elements":{
           "root":{"type":"box","props":{"gap":"blocks"},"children":["style","notes","actions"]},
           "style":{"type":"input","props":{"name":"style","kind":"select","label":"Style","required":true,"layout":"list","options":[
             {"value":"short","label":"Short bullets","description":"One line per change"},
             {"value":"story","label":"A short story","description":"What changed and why, in prose"},
             {"value":"grouped","label":"Grouped by area","description":"Chat, Home, Settings…"},
             {"value":"store","label":"Store-ready","description":"Fits the App Store’s 4,000 characters"},
             {"value":"internal","label":"Internal only","description":"With commit links"},
             {"value":"both","label":"Store and internal","description":"Two versions"},
             {"value":"skip","label":"Skip the notes this time"}]}},
           "notes":{"type":"input","props":{"name":"notes","kind":"multiline","label":"Anything to leave out?","placeholder":"e.g. the voice call fixes"}},
           "actions":{"type":"box","props":{"role":"actions","direction":"row","gap":"inline","justify":"end"},"children":["send"]},
           "send":{"type":"button","props":{"label":"Send","action":{"type":"submit","values":{}},"variant":"primary"}}
         }},
         "actions":[{"id":"send","label":"Send","style":"primary"}],
         "createdAt":${now - 100_000},"expiresAt":${now + 900_000},"onTimeout":{"action":"default","values":{"style":"short"}},
         "canAnswer":true,"status":"pending","route":"tool_result"}
        """,
    )

    /** A form as someone who can't answer it sees it. */
    fun readOnly(now: Long) = join(now).copy(id = "frm_readonly", canAnswer = false)

    private fun buttons(vararg buttons: Pair<Pair<String, String>, String>): String {
        val elements = buttons.joinToString(",") { (idLabel, variant) ->
            val (id, label) = idLabel
            val (v, tone) = if (variant == "secondary-danger") "secondary" to ""","tone":"danger"""" else variant to ""
            """"$id":{"type":"button","props":{"label":"$label","action":{"type":"submit","values":{}},"variant":"$v"$tone}}"""
        }
        val ids = buttons.joinToString(",") { "\"${it.first.first}\"" }
        return """{"genuiRender":1,"root":"actions","elements":{"actions":{"type":"box","props":{"role":"actions","direction":"row","gap":"inline","wrap":true,"justify":"end"},"children":[$ids]},$elements}}"""
    }

    private fun questionDocument() = """
        {"genuiRender":1,"root":"root","elements":{
          "root":{"type":"box","props":{"gap":"blocks"},"children":["retries","actions"]},
          "retries":{"type":"input","props":{"name":"retries","kind":"select","label":"Retries","required":true,"layout":"list",
            "options":[{"value":"none","label":"No, keep CI as it is","description":"Failures stay visible"},
                       {"value":"once","label":"Retry once","description":"Only tests marked flaky"},
                       {"value":"all","label":"Retry every failure twice"}]}},
          "actions":{"type":"box","props":{"role":"actions","direction":"row","gap":"inline","justify":"end"},"children":["send"]},
          "send":{"type":"button","props":{"label":"Send","action":{"type":"submit","values":{}},"variant":"primary"}}
        }}
    """.trimIndent()
}

/** The forms in memory: an answer is taken after a moment, as Steve on this phone. */
class FixtureFormSource(initial: List<FormRequest>, private val clock: () -> Long = System::currentTimeMillis) : FormSource {
    /** A form the server raised just now, as `form.created` brings it. */
    fun arrive(form: FormRequest) {
        forms0.update { it + form }
        summaries0.value = summarise(forms0.value)
    }

    private val forms0 = MutableStateFlow(initial)
    private val summaries0 = MutableStateFlow(summarise(initial))
    override val forms: StateFlow<List<FormRequest>> = forms0
    override val summaries: StateFlow<Map<String, PendingSummary>> = summaries0

    override suspend fun answer(formId: String, answerId: String, action: String, values: JsonObject, secret: String?): FormReply {
        delay(700)
        val form = forms0.value.firstOrNull { it.id == formId } ?: return FormReply.Refused("No such form")
        if (!form.pending) return FormReply.Closed(form)
        val answered = form.copy(
            status = FormStatus.Answered,
            outcome = when (action) {
                "approve" -> FormOutcome.Approved
                "deny", "reject", "decline" -> FormOutcome.Denied
                "apply" -> FormOutcome.Applied
                "dismiss" -> FormOutcome.Dismissed
                else -> FormOutcome.Answered
            },
            response = FormResponse(action, values, AnsweredBy.Person, FormAnswerer("u-steve", "Steve"), clock(), FormDevice("fixture", "android", "2026.12.6")),
        )
        forms0.update { list -> list.map { if (it.id == formId) answered else it } }
        summaries0.value = summarise(forms0.value)
        return FormReply.Taken(answered)
    }

    private fun summarise(forms: List<FormRequest>) = forms.map { it.agentId }.distinct().mapNotNull { FormOrder.summary(forms, it) }.associateBy { it.agentId }
}
