package com.slopus.happy.ui.components

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.StateRestorationTester
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.performTextReplacement
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode

/** A pasted pairing or sign-in link is a credential the person must still be able to read. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class PromptSecretLinkTest {
    @get:Rule val rule = createComposeRule()

    private val link = "https://link.happy.page/#1/signin?abc.def"

    private fun show(type: PromptInputType): StateRestorationTester {
        val restoration = StateRestorationTester(rule)
        restoration.setContent { HappyTheme { PromptModal(Prompt(title = "Enter Link", inputType = type, onResult = {}), onDismiss = {}) } }
        rule.node(PromptTags.INPUT).performTextReplacement(link)
        return restoration
    }

    private fun typed() = rule.node(PromptTags.INPUT).fetchSemanticsNode().config.getOrNull(SemanticsProperties.EditableText)?.text.orEmpty()
    private fun password() = rule.node(PromptTags.INPUT).fetchSemanticsNode().config.getOrNull(SemanticsProperties.Password)

    @Test fun aSecretLinkIsShownAsPastedAndNeverSaved() {
        val restoration = show(PromptInputType.SecretLink)
        // Shown, not dots.
        rule.node(PromptTags.INPUT).assertTextContains(link)
        assertNull(password())
        restoration.emulateSavedInstanceStateRestore()
        assertEquals("", typed())
    }

    @Test fun aPasswordStaysDotsAndIsNeverSaved() {
        val restoration = show(PromptInputType.SecureText)
        assertNotNull(password())
        restoration.emulateSavedInstanceStateRestore()
        assertEquals("", typed())
    }

    @Test fun anOrdinaryPromptIsKept() {
        val restoration = show(PromptInputType.Default)
        restoration.emulateSavedInstanceStateRestore()
        assertEquals(link, typed())
    }
}
