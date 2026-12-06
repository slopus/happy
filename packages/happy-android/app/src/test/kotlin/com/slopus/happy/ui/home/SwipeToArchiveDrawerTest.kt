package com.slopus.happy.ui.home

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.DrawerState
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDrawerState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.test.junit4.v2.createComposeRule
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeLeft
import androidx.compose.ui.test.swipeRight
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config

/**
 * A swipeable row under the phone's navigation drawer (TabletShell, around
 * home): a swipe right on a closed row is the drawer's, as anywhere else on
 * the screen, while a swipe left still uncovers the row's action.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
class SwipeToArchiveDrawerTest {
    @get:Rule
    val rule = createComposeRule()

    private lateinit var drawer: DrawerState
    private var archived = 0

    private fun show() = rule.setHappyContent {
        drawer = rememberDrawerState(DrawerValue.Closed)
        ModalNavigationDrawer(drawerContent = { ModalDrawerSheet { Text("Drawer") } }, drawerState = drawer) {
            Box(Modifier.fillMaxSize()) {
                SwipeToArchive(enabled = true, onArchive = { archived++ }, modifier = Modifier.testTag(ROW)) {
                    Text("A chat", Modifier.fillMaxWidth().height(64.dp).testTag(CONTENT))
                }
            }
        }
    }

    @Test
    fun aRightSwipeOnAClosedRowOpensTheDrawer() {
        show()
        rule.node(ROW).performTouchInput { swipeRight(startX = 40.dp.toPx(), endX = 300.dp.toPx()) }
        rule.waitUntil(5_000) { drawer.isOpen }
    }

    @Test
    fun aLeftSwipeStillUncoversTheActionAndLeavesTheDrawerShut() {
        show()
        rule.node(ROW).performTouchInput { swipeLeft() }
        rule.waitForIdle()
        assertTrue(drawer.isClosed)
        // The row clips its bounds; the content's own position is not clipped.
        val shift = rule.node(CONTENT).fetchSemanticsNode().positionInRoot.x
        assertEquals(with(rule.density) { -FlatRowSpec.swipeAction.toPx() }, shift, 1f)
        rule.node(FlatRowTags.ARCHIVE_ACTION).performClick()
        assertEquals(1, archived)
    }

    private companion object {
        const val ROW = "swipe-row"
        const val CONTENT = "swipe-row-content"
    }
}
