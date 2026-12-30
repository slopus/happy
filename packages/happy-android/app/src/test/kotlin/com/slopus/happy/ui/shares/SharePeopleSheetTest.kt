package com.slopus.happy.ui.shares

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.shares.PeopleItem
import com.slopus.happy.shares.ShareItem
import com.slopus.happy.shares.ShareOutcome
import com.slopus.happy.shares.SharePeople
import com.slopus.happy.shares.ShareRefusal
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.ui.theme.HappyTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/** Share folder and Share document: who has it, whom to add, taking someone out, and what each server allows. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class SharePeopleSheetTest {
    @get:Rule val rule = createComposeRule()

    private val people = listOf(
        TeamUser("me", "Steve"), TeamUser("u-ada", "Ada Lovelace", role = "Engineer"), TeamUser("u-grace", "Grace Hopper", role = "Compilers"),
        TeamUser("u-alan", "Alan Turing"), TeamUser("u-kat", "Katherine Johnson", role = "Navigation"),
    )
    private val document = PeopleItem.Document("t1")
    private val folder = ShareItem.Folder("launch")
    private val shared = ArrayList<List<String>>()
    private val removed = ArrayList<String>()
    private var dismissed = 0

    private fun show(item: PeopleItem, read: (suspend () -> SharePeople)?, dark: Boolean = false, outcome: ShareOutcome = ShareOutcome.Shared(emptyList(), emptyList())) = rule.setHappyContent(dark) {
        Box(Modifier.fillMaxSize().background(HappyTheme.colors.surface).padding(top = 24.dp)) {
            SharePeopleBody(item, "Launch plan", people, "me", read, onShare = { shared += it; outcome }, onRemove = { removed += it }, onDismiss = { dismissed++ })
        }
    }

    private fun node(tag: String) = rule.onNodeWithTag(tag, useUnmergedTree = true)

    private fun shot(name: String) {
        val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File) ?: return
        dir.mkdirs()
        rule.waitForIdle()
        File(dir, "$name.png").outputStream().use { rule.onRoot().captureToImage().asAndroidBitmap().compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    @Test fun aDocumentSaysWhatThoseAddedMayDoAndItsOwnerTakesPeopleOut() {
        show(document, { SharePeople("me", listOf("u-ada"), canShare = true, canRemove = true) })
        rule.onNodeWithText("Share document").assertExists()
        rule.onNodeWithText("People you add can read and edit this document and its whole conversation, and ask its agent to do things on your behalf.").assertExists()
        node(SharePeopleTags.remove("me")).assertDoesNotExist()
        node(SharePeopleTags.SHARE).assertIsNotEnabled()
        node(SharePeopleTags.pick("u-grace")).performClick()
        shot("share-document")
        node(SharePeopleTags.remove("u-ada")).performClick()
        rule.waitForIdle()
        assertEquals(listOf("u-ada"), removed)
        // Out of it, they can be added again.
        node(SharePeopleTags.has("u-ada")).assertDoesNotExist()
        node(SharePeopleTags.pick("u-ada")).assertExists()
        node(SharePeopleTags.SHARE).assertIsEnabled().performClick()
        rule.waitForIdle()
        assertEquals(listOf(listOf("u-grace")), shared)
        assertEquals(1, dismissed)
    }

    @Test fun aFolderHasNoNoticeAndNobodyIsTakenOut() {
        show(folder, { SharePeople("u-alan", listOf("me", "u-ada"), canShare = true, canRemove = false) })
        rule.onNodeWithText("Share folder").assertExists()
        node(SharePeopleTags.NOTICE).assertDoesNotExist()
        for (id in listOf("u-alan", "me", "u-ada")) {
            node(SharePeopleTags.has(id)).assertExists()
            node(SharePeopleTags.remove(id)).assertDoesNotExist()
            node(SharePeopleTags.pick(id)).assertDoesNotExist()
        }
        node(SharePeopleTags.pick("u-grace")).performClick()
        shot("share-folder")
    }

    @Test fun inTheDark() {
        show(document, { SharePeople("me", listOf("u-ada"), canShare = true, canRemove = true) }, dark = true)
        node(SharePeopleTags.pick("u-grace")).performClick()
        shot("share-document-dark")
    }

    @Test fun whereTheServerSaysNoneOfWhoHasItPeopleAreStillPicked() {
        show(folder, null)
        node(SharePeopleTags.READING).assertDoesNotExist()
        rule.onNodeWithText("Who has it").assertDoesNotExist()
        node(SharePeopleTags.pick("me")).assertDoesNotExist()
        node(SharePeopleTags.pick("u-ada")).assertExists()
    }

    @Test fun aFailedReadIsAskedAgainAtATap() {
        var fails = true
        show(folder, { if (fails) error("offline") else SharePeople("me", listOf("u-ada"), canShare = true, canRemove = false) })
        node(SharePeopleTags.pick("u-ada")).assertExists()
        fails = false
        node(SharePeopleTags.RETRY).performClick()
        rule.waitForIdle()
        node(SharePeopleTags.RETRY).assertDoesNotExist()
        node(SharePeopleTags.has("u-ada")).assertExists()
        node(SharePeopleTags.pick("u-ada")).assertDoesNotExist()
    }

    @Test fun aReaderWhoMayNotShareSeesWhoHasItAlone() {
        show(document, { SharePeople("u-alan", listOf("me"), canShare = false, canRemove = false) })
        node(SharePeopleTags.has("u-alan")).assertExists()
        node(SharePeopleTags.pick("u-grace")).assertDoesNotExist()
        node(SharePeopleTags.SHARE).assertDoesNotExist()
    }

    @Test fun refusedItStaysUpAndSaysWhy() {
        show(document, null, outcome = ShareOutcome.Refused(ShareRefusal.Forbidden))
        node(SharePeopleTags.pick("u-grace")).performClick()
        node(SharePeopleTags.SHARE).performClick()
        rule.waitForIdle()
        rule.onNodeWithText("You can’t share this.").assertExists()
        assertEquals(0, dismissed)
    }

    @Test fun theSearchFindsPeopleByName() {
        show(folder, { SharePeople("me", listOf("u-ada"), canShare = true, canRemove = false) })
        node(SharePeopleTags.SEARCH).performTextInput("kat")
        rule.waitForIdle()
        node(SharePeopleTags.pick("u-kat")).assertExists()
        node(SharePeopleTags.pick("u-grace")).assertDoesNotExist()
        node(SharePeopleTags.has("u-ada")).assertDoesNotExist()
        assertTrue(shared.isEmpty())
    }
}
