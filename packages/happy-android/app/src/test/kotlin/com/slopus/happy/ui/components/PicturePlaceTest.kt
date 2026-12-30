package com.slopus.happy.ui.components

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.unit.dp
import com.slopus.happy.media.PicturePlace
import com.slopus.happy.media.PictureQueue
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withContext
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config
import java.util.concurrent.CopyOnWriteArrayList

/** A list's pictures say whether they are on screen as it scrolls, and one scrolled out leaves the queue. */
@RunWith(RobolectricTestRunner::class)
@Config(qualifiers = "w411dp-h891dp-xxhdpi")
class PicturePlaceTest {
    @get:Rule val rule = createComposeRule()

    @Test fun rowsOnScreenAreReadAndRowsScrolledPastLeave() {
        val list = LazyListState()
        val places = HashMap<Int, PicturePlace>()
        val asked = CopyOnWriteArrayList<Int>()
        val left = CopyOnWriteArrayList<Int>()
        val queue = PictureQueue()
        rule.setContent {
            LazyColumn(Modifier.fillMaxWidth().height(300.dp), list) {
                items(100) { row ->
                    val place = rememberPicturePlace()
                    places[row] = place
                    LaunchedEffect(row) {
                        try {
                            withContext(place) { queue.read("$row") { asked += row; awaitCancellation() } }
                        } finally {
                            left += row
                        }
                    }
                    Box(Modifier.fillMaxWidth().height(100.dp).picturePlace(place))
                }
            }
        }
        rule.waitUntil(5_000) { asked.size >= 3 }
        rule.waitForIdle()
        // Three rows of 100 in 300; whatever is composed past them isn't on screen.
        for (row in 0..2) assertTrue("row $row", places.getValue(row).visible)
        places.filterKeys { it > 2 }.forEach { (row, place) -> assertFalse("row $row", place.visible) }

        rule.runOnIdle { runBlocking { list.scrollToItem(50) } }
        rule.waitUntil(5_000) { (50..52).all { it in asked } }
        rule.waitForIdle()
        for (row in 50..52) assertTrue("row $row", places.getValue(row).visible)
        assertEquals(setOf(0, 1, 2), left.toSet().intersect(setOf(0, 1, 2)))
        for (row in 0..2) assertFalse("row $row", places.getValue(row).visible)
    }
}
