package com.slopus.happy.ui.widgets

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.sidebar.SidebarSpace
import com.slopus.happy.sidebar.SidebarWidget
import com.slopus.happy.sidebar.SidebarWidgetKind
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.PHONE_WIDTH
import com.slopus.happy.ui.assertDp
import com.slopus.happy.ui.bounds
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import com.slopus.happy.widgets.Widget
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/** The Widgets page: "Create a widget" first, then each widget with its buttons, and their sizes. */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class WidgetsScreenTest {
    @get:Rule val rule = createComposeRule()

    private fun widget(id: String, name: String, updatedAt: Long, createdBy: String? = "u-1") = Widget.parse(
        Json.parseToJsonElement(
            """
            {"id":"$id","name":"$name","description":"About $name","version":"1",
             "render":{"genuiRender":1,"root":"t","elements":{"t":{"type":"text","props":{"spans":[{"text":"Body of $name"}]}}}},
             "ownerAgentId":"a","createdByUserId":${createdBy?.let { "\"$it\"" } ?: "null"},"createdAt":0,"updatedAt":$updatedAt}
            """,
        ),
    )!!

    private val deploys = widget("w1", "Deploys", 2)
    private val weather = widget("w2", "Weather", 1, createdBy = "u-2")
    private val space = SidebarSpace("s", "Home", listOf(SidebarWidget("l", SidebarWidgetKind.List, listOf("widget:w1"))), emptyList())

    @Test fun thePlaceholderThenEveryWidgetWithItsButtons() {
        val did = mutableListOf<String>()
        rule.setHappyContent {
            WidgetsScreen(
                listOf(deploys, weather), space, canDelete = { it.createdByUserId == "u-1" }, onBack = {},
                onCreate = { did += "create" },
                chiefName = "Happy",
                onAddToSidebar = { did += "add ${it.id}" },
                onRemoveFromSidebar = { did += "remove ${it.id}" },
                onDelete = { did += "delete ${it.id}" },
            )
        }
        rule.onNodeWithText("Create a widget").assertIsDisplayed()
        rule.onNodeWithText("Ask Happy to make a widget: a live card for anything you want to keep an eye on").assertIsDisplayed()
        rule.onNodeWithText("About Deploys").assertIsDisplayed()
        rule.onNodeWithText("Body of Deploys").assertIsDisplayed()
        assertTrue("newest updated first", rule.node(WidgetTags.section("w1")).bounds.top < rule.node(WidgetTags.section("w2")).bounds.top)
        // Pinned in the shown space: Remove; not: Add. Delete only where it may.
        rule.node(WidgetTags.sidebar("w1")).assertIsDisplayed()
        rule.onNodeWithText("Remove from sidebar").performClick()
        rule.onNodeWithText("Add to sidebar").performClick()
        rule.node(WidgetTags.delete("w2")).assertDoesNotExist()
        rule.node(WidgetTags.CREATE).performClick()
        // Delete asks first.
        rule.node(WidgetTags.delete("w1")).performClick()
        rule.onNodeWithText("Delete “Deploys”?").assertIsDisplayed()
        rule.onNodeWithText("Cancel").performClick()
        assertEquals(listOf("remove w1", "add w2", "create"), did)
    }

    @Test fun emptyIsThePlaceholderAloneAndNoSidebarButtonsWithoutTheLayout() {
        rule.setHappyContent { WidgetsScreen(emptyList(), null, canDelete = { true }, onBack = {}, onCreate = {}) }
        rule.node(WidgetTags.CREATE).assertIsDisplayed()
        rule.node(WidgetTags.PAGE).assertIsDisplayed()
        // The server's name unknown: the generic words.
        rule.onNodeWithText("Ask Chief of Staff to make a widget: a live card for anything you want to keep an eye on").assertIsDisplayed()
        rule.onNodeWithText("Add to sidebar").assertDoesNotExist()
    }

    @Test fun thePlaceholderAndCardsSpanThePageInsideItsSides() {
        rule.setHappyContent { WidgetsScreen(listOf(deploys), null, canDelete = { false }, onBack = {}, onCreate = {}) }
        val create = rule.node(WidgetTags.CREATE).bounds
        assertDp("16 in from the left", 16, create.left)
        assertDp("16 in from the right", PHONE_WIDTH - 16, create.right)
        val section = rule.node(WidgetTags.section("w1")).bounds
        assertDp("each widget 28 under what is above it", 28, section.top - create.bottom)
        val card = rule.node(WidgetTags.card("w1")).bounds
        assertDp("its card as wide as the placeholder", create.right - create.left, card.right - card.left)
        rule.node(WidgetTags.sidebar("w1")).assertDoesNotExist()
        rule.node(WidgetTags.delete("w1")).assertDoesNotExist()
    }
}
