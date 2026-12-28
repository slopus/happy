package com.slopus.happy.ui.connection

import android.app.Application
import android.content.res.Configuration
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalResources
import androidx.compose.ui.semantics.SemanticsActions
import androidx.compose.ui.semantics.SemanticsNode
import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasAnyAncestor
import androidx.compose.ui.test.hasTestTag
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onFirst
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.TextLayoutResult
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Density
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.height
import androidx.compose.ui.unit.width
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.connection.OnboardingChatJson
import com.slopus.happy.connection.StepCopy
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.start.StartSpec
import java.util.Locale
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/**
 * The computer's card, and the screen it opens, with real text: what the agent wrote and what the app says where it
 * wrote nothing, one height in every phase, and nothing cut in any language at the largest text.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class ComputerCardTest {
    @get:Rule val rule = createComposeRule()

    private val all = listOf(
        SetupStepCard.Phase.Pending, SetupStepCard.Phase.Working, SetupStepCard.Phase.Waiting, SetupStepCard.Phase.Done("Paired Sam's MacBook Pro"),
        SetupStepCard.Phase.Done(), SetupStepCard.Phase.Skipped, SetupStepCard.Phase.Continued,
    )
    private val computers = "Get Happy on your computer"

    /** The card in [locale] and at [scale], [width] wide; every phase of [card] in turn, with what each measures. */
    private fun everyPhase(cards: List<SetupStepCard>, width: Int = 264, scale: Float = 1f, locale: String = "en", check: (SetupStepCard) -> Unit) {
        var card by mutableStateOf(cards.first())
        rule.setHappyContent {
            val context = LocalContext.current
            val configuration = Configuration(LocalConfiguration.current).apply { setLocale(Locale.forLanguageTag(locale)) }
            CompositionLocalProvider(
                LocalContext provides context.createConfigurationContext(configuration),
                LocalConfiguration provides configuration,
                LocalResources provides context.createConfigurationContext(configuration).resources,
                LocalDensity provides Density(LocalDensity.current.density, scale),
            ) { Box(Modifier.width(width.dp)) { SetupStepCardView(card, StartSpec.lightText, onAction = {}) } }
        }
        for (next in cards) {
            card = next
            rule.waitForIdle()
            check(next)
        }
    }

    private fun computer(copy: StepCopy? = null, subject: String? = null) = SetupStepCard("a1", "computer", subject = subject, custom = copy)

    /** Whether any of [node]'s text is missing from what it draws. */
    private fun cut(node: SemanticsNode): Boolean {
        val layouts = mutableListOf<TextLayoutResult>()
        node.config[SemanticsActions.GetTextLayoutResult].action!!.invoke(layouts)
        // Not hasVisualOverflow: a text narrower than the room it was laid out in says that too.
        return layouts.single().let { all ->
            all.didOverflowHeight || (0 until all.lineCount).any { all.isLineEllipsized(it) || all.getLineRight(it) - all.getLineLeft(it) > all.layoutInput.constraints.maxWidth + 1 }
        }
    }

    /** Whether [node]'s text had every line it wanted: no limit on them, and room to spare. Its lines, asked again, can break elsewhere than drawn. */
    private fun whole(node: SemanticsNode): Boolean {
        val layouts = mutableListOf<TextLayoutResult>()
        node.config[SemanticsActions.GetTextLayoutResult].action!!.invoke(layouts)
        return layouts.single().let { it.layoutInput.maxLines == Int.MAX_VALUE && it.size.height < it.layoutInput.constraints.maxHeight }
    }

    private fun texts(tag: String) = rule.onAllNodes((hasTestTag(tag) or hasAnyAncestor(hasTestTag(tag))) and SemanticsMatcher.keyIsDefined(SemanticsActions.GetTextLayoutResult), useUnmergedTree = true).fetchSemanticsNodes()

    private fun oneHeight(copy: StepCopy?, width: Int = 335, scale: Float = 1f, locale: String = "en"): Dp {
        val heights = LinkedHashMap<String, Dp>()
        val cards = all.map { computer(copy, "Sam's MacBook Pro").copy(phase = it) } + computer(copy).copy(acts = false) + computer(copy).copy(acts = false, trouble = true)
        everyPhase(cards, width = width, scale = scale, locale = locale) {
            heights["${it.phase} ${it.acts} ${it.trouble}"] = rule.node(SetupStepCardTags.card("a1")).bounds.height
        }
        heights.forEach { (name, height) -> assertDp(name, heights.values.first(), height) }
        return heights.values.first()
    }

    // 16, the 40 tile, 10, three 21 lines, 12, the two 44 actions 2 apart, 16.
    @Test fun theCardIsOneHeightInEveryPhase() = assertDp("height", 16 + 40 + 10 + 63 + 12 + 90 + 16, oneHeight(null))
    @Test fun itIsWithAShortBody() = assertDp("height", 16 + 40 + 10 + 21 + 12 + 90 + 16, oneHeight(StepCopy(body = "Short.")))
    @Test fun itIsWithMarkdown() {
        oneHeight(StepCopy(
            title = "Bring Happy to the computer you work on", body = "Two steps: install, scan.",
            bodyMarkdown = "**Two steps**, from [happy.engineering](https://happy.engineering):\n\n1. Install it\n2. Scan its code",
        ))
    }
    @Test fun itIsAtTheLargestText() { oneHeight(null, width = 284, scale = 2f, locale = "de") }

    /** What [tag]'s node says, after its glyph. */
    private fun said(tag: String) = texts(tag).map { it.config[SemanticsProperties.Text].joinToString("") }.last()

    @Test fun theComputerOfferOnlyContinuesOnThisPhone() {
        val asked = mutableListOf<SetupStepAction>()
        rule.setHappyContent { Box(Modifier.width(315.dp)) { SetupStepCardView(computer(StepCopy(primaryLabel = "Old action")), StartSpec.lightText, onAction = { asked += it }) } }
        rule.onNodeWithText("Old action").assertDoesNotExist()
        rule.onNodeWithText("Continue here").performClick()
        rule.node(SetupStepCardTags.SECONDARY).assertDoesNotExist()
        assertEquals(listOf(SetupStepAction.Primary), asked)
    }

    @Test fun theResultIsNoBiggerThanAnyOtherSteps() = everyPhase(listOf(computer(subject = "Alex's MacBook").copy(phase = SetupStepCard.Phase.Done("")), computer().copy(phase = SetupStepCard.Phase.Skipped)), width = 335) {
        val foot = rule.node(SetupStepCardTags.FOOT).bounds
        val result = rule.node(SetupStepCardTags.RESULT).bounds
        assertDp("foot", 90, foot.height)
        assertDp("result", 44, result.height)
        assertDp("centred", foot.top + 23.dp, result.top)
        assertDp("width", foot.width, result.width)
    }

    /** Nothing on the card is cut, in any language, on a 360 dp phone at the largest text. */
    private fun nothingIsCut(locale: String) = everyPhase(all.map { computer(subject = "Alexandra's MacBook Pro (Work)").copy(phase = it) }, width = 360 - 40 - 36, scale = 2f, locale = locale) { card ->
        val foot = rule.node(SetupStepCardTags.FOOT).bounds
        for (tag in listOf(SetupStepCardTags.TITLE, SetupStepCardTags.FOOT)) for (node in texts(tag)) assertEquals("$locale ${card.phase} $tag", false, cut(node))
        for (node in texts(SetupStepCardTags.BODY)) assertEquals("$locale ${card.phase} body", true, whole(node))
        if (card.phase == SetupStepCard.Phase.Pending) assertEquals(locale, true, rule.node(SetupStepCardTags.SECONDARY).bounds.bottom <= foot.bottom + 0.5.dp)
    }

    @Test fun nothingIsCutInEnglish() = nothingIsCut("en")
    @Test fun nothingIsCutInRussian() = nothingIsCut("ru")
    @Test fun nothingIsCutInPolish() = nothingIsCut("pl")
    @Test fun nothingIsCutInFrench() = nothingIsCut("fr")
    @Test fun nothingIsCutInGerman() = nothingIsCut("de")
    @Test fun nothingIsCutInItalian() = nothingIsCut("it")
    @Test fun nothingIsCutInJapanese() = nothingIsCut("ja")

    @Test fun otherStepsKeepSkipAndTheirWords() {
        val card = SetupStepCard("a1", "teammates")
        everyPhase(listOf(card, card.copy(phase = SetupStepCard.Phase.Skipped), card.copy(phase = SetupStepCard.Phase.Done("Invited two")))) {
            when (it.phase) {
                SetupStepCard.Phase.Pending -> rule.onNodeWithText("Skip").assertExists()
                SetupStepCard.Phase.Skipped -> rule.node(SetupStepCardTags.STATUS).assertTextEquals("Skipped")
                else -> {
                    rule.node(SetupStepCardTags.STATUS).assertTextEquals("Done")
                    rule.onNodeWithText("Invited two").assertExists()
                }
            }
            assertDp("foot", 44, rule.node(SetupStepCardTags.FOOT).bounds.height)
        }
    }

    @Test fun theAgentsBodyShowsInFullAsMarkdownOrPlain() {
        val long = "Let agents work on your files and apps. ".repeat(7).trim()
        val lists = StepCopy(body = "One\n- a\n- b", bodyMarkdown = "Some **bold** and *slanted* words\n\n- first\n- second\n\n1. one\n2. two\n3. three\n4. four")
        everyPhase(listOf(computer(StepCopy(body = long)), computer(StepCopy(body = "**as written**")), computer(lists), SetupStepCard("a1", "teammates", custom = lists))) { card ->
            for (node in texts(SetupStepCardTags.BODY)) assertEquals(false, cut(node))
            when {
                card.custom == lists -> {
                    val words = texts(SetupStepCardTags.BODY).map { it.config[SemanticsProperties.Text].joinToString("") }
                    assertEquals(listOf("Some bold and slanted words", "•", "first", "•", "second", "1.", "one", "2.", "two", "3.", "three", "4.", "four"), words)
                    val bold = texts(SetupStepCardTags.BODY).first().config[SemanticsProperties.Text].single()
                    assertEquals(listOf("bold"), bold.spanStyles.filter { it.item.fontWeight == FontWeight.SemiBold }.map { bold.text.substring(it.start, it.end) })
                }
                // No Markdown sent: plain text, its marks and all.
                else -> rule.node(SetupStepCardTags.BODY).assertTextEquals(card.custom!!.body!!)
            }
        }
    }

    /** What happy-cluster sends for one card, as it is on the wire. */
    private val sent = """{"title":"Get Happy","body":"Your agents run there.","body_markdown":"Your *agents* run [there](https://example.com/a).",
        "screen_body":"1. Open it\n2. Sign in","screen_body_markdown":"1. Open it\n2. Sign in","waiting_title":"Going on there",
        "waiting_body":"Finish on it, then come back.","waiting_body_markdown":"Finish on it, **then** come back."}"""

    private fun read(copy: String) = OnboardingChatJson.chat(
        Json.parseToJsonElement(
            """{"status":"waiting","cursor":"c","awaiting":"a1","server":{"id":"s","name":"n","url":"https://n.example.com/"},
                "input":{"kind":"step","step":"computer"},
                "items":[{"id":"a1","role":"agent","text":"Hi","created_at":"t","offers_step":"computer","offers_copy":$copy}]}""",
        ) as JsonObject,
    ).items.single().offersCopy

    @Test fun onlyWebAddressesOpenHoweverTheyAreWritten() {
        val markdown = "Go happy://settings or <happy://settings> or intent://x#Intent;end or javascript:alert(1) or tel:123 or mailto:a@b.co or " +
            "[a](intent://x) or [b][r] or https://example.com/a or <http://example.com/b> or [c](https://example.com/c)\n\n- happy://list\n\n1. intent://list\n\n[r]: happy://reference"
        rule.setHappyContent { Box(Modifier.width(315.dp)) { SetupStepCardView(computer(StepCopy(body = "x", bodyMarkdown = markdown)), StartSpec.lightText, onAction = {}) } }
        val links = texts(SetupStepCardTags.BODY).flatMap { node -> node.config[SemanticsProperties.Text].flatMap { it.getLinkAnnotations(0, it.length) } }.map { (it.item as LinkAnnotation.Clickable).tag }
        assertEquals(emptyList<String>(), links.filterNot { it.startsWith("https://example.com/") || it.startsWith("http://example.com/") })
        assertEquals("the written link is one", true, "https://example.com/c" in links)
    }

    @Test fun aLinkInTheBodyOpensAndPressesNothingElse() {
        val asked = mutableListOf<SetupStepAction>()
        val copy = StepCopy(body = "Get it here or there", bodyMarkdown = "Get it [here](https://happy.engineering/x) or [there](happy://settings)")
        rule.setHappyContent { Box(Modifier.width(315.dp)) { SetupStepCardView(computer(copy), StartSpec.lightText, onAction = { asked += it }) } }
        val words = texts(SetupStepCardTags.BODY).single().config[SemanticsProperties.Text].single()
        // Only a web address is a link.
        val links = words.getLinkAnnotations(0, words.length)
        assertEquals(listOf("https://happy.engineering/x"), links.map { (it.item as LinkAnnotation.Clickable).tag })
        rule.runOnIdle { (links.single().item as LinkAnnotation.Clickable).let { it.linkInteractionListener!!.onClick(it) } }
        val opened = shadowOf(ApplicationProvider.getApplicationContext<Application>()).nextStartedActivity
        assertEquals("https://happy.engineering/x", opened.dataString)
        assertEquals(emptyList<SetupStepAction>(), asked)
    }
}
