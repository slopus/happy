package com.slopus.happy.ui.conversation

import android.graphics.Bitmap
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onRoot
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTouchInput
import androidx.compose.ui.test.swipeUp
import androidx.compose.ui.unit.dp
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.ui.PHONE
import com.slopus.happy.ui.node
import com.slopus.happy.ui.setHappyContent
import org.junit.Assume.assumeTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import java.io.File

/**
 * The New Tab's list, its pickers and the new-thread page, written only when
 * HAPPY_SHOTS_DIR is set, as `new-tab-*.png`. The keyboard is told as the
 * IME's insets and a grey block stands for it.
 */
@RunWith(AndroidJUnit4::class)
@Config(qualifiers = PHONE)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
class NewTabShots {
    @get:Rule val rule = createComposeRule()
    private val dir = System.getenv("HAPPY_SHOTS_DIR")?.let(::File)
    private var keyboard by mutableIntStateOf(0)

    private fun show(dark: Boolean = false, page: NewTabSample = NewTabSample(), content: @Composable NewTabSample.() -> Unit): NewTabSample {
        assumeTrue(dir != null)
        dir!!.mkdirs()
        rule.setHappyContent(dark) {
            Box(Modifier.fillMaxSize()) {
                page.content()
                if (keyboard > 0) Box(Modifier.align(Alignment.BottomCenter).fillMaxWidth().height(keyboard.dp).background(Color(0xFF8A8F98)))
            }
        }
        page.insets(rule)
        return page
    }

    private fun NewTabSample.keyboard(up: Boolean) {
        keyboard = if (up) NewTabSample.KEYBOARD else 0
        insets(rule, keyboard)
    }

    private fun save(name: String) {
        // The pictures are read off the main thread.
        repeat(10) {
            Thread.sleep(50)
            rule.mainClock.advanceTimeBy(200)
            rule.waitForIdle()
        }
        val bitmap = rule.onRoot().captureToImage().asAndroidBitmap()
        File(dir, "new-tab-$name.png").outputStream().use { bitmap.compress(Bitmap.CompressFormat.PNG, 100, it) }
    }

    private fun list(name: String, dark: Boolean = false, end: Boolean = false) {
        show(dark) { List() }
        save("list-$name")
        if (!end) return
        repeat(6) { rule.node(NewTabTags.PANEL).performTouchInput { swipeUp() } }
        save("list-end-$name")
    }

    @Test fun listLight() = list("phone-light")
    @Test fun listDark() = list("phone-dark", dark = true)
    @Test @Config(qualifiers = SMALL) fun listSmallLight() = list("small-light", end = true)
    @Test @Config(qualifiers = SMALL) fun listSmallDark() = list("small-dark", dark = true, end = true)
    @Test @Config(fontScale = 1.3f) fun listLargeFont() = list("font130-light")
    @Test @Config(qualifiers = "w1280dp-h800dp-xhdpi") fun listTablet() = list("tablet-light")

    private fun thread(name: String, page: NewTabSample, up: Boolean) {
        show(page = page) { Thread() }.keyboard(up)
        save("thread-$name")
    }

    @Test fun thread() = thread("phone-light", NewTabSample(privateTasks = true), up = true)
    @Test fun threadAtRest() = thread("rest-phone-light", NewTabSample(privateTasks = true), up = false)
    @Test @Config(qualifiers = SMALL) fun threadSmall() = thread("small-light", NewTabSample(privateTasks = true), up = true)
    private fun privateThread(name: String) = thread(name, NewTabSample(privateTasks = true).apply { choice = choice.copy(private = true, selfDestructAfterMs = SelfDestructTimer.Day.afterMs) }, up = true)
    @Test fun threadPrivate() = privateThread("private-phone-light")
    @Test @Config(qualifiers = SMALL) fun threadPrivateSmall() = privateThread("private-small-light")
    @Test @Config(qualifiers = SMALL, fontScale = 1.3f) fun threadPrivateSmallLargeFont() = privateThread("private-small-font130-light")
    /** New Task on the small screens there are, its keyboard up and down, Shared and Private. */
    private fun smallScreens(name: String, keyboard: Int = NewTabSample.KEYBOARD) {
        val page = show(page = NewTabSample(privateTasks = true)) { Thread() }
        for (up in listOf(false, true)) for (private in listOf(false, true)) {
            this.keyboard = if (up) keyboard else 0
            page.insets(rule, this.keyboard)
            page.choice = page.choice.copy(private = private)
            save("new-task-$name-${if (up) "keyboard" else "rest"}-${if (private) "private" else "shared"}")
        }
    }

    @Test @Config(qualifiers = SMALL) fun smallPhone() = smallScreens("phone-360x640")
    @Test @Config(qualifiers = COVER) fun smallCover() = smallScreens("cover-344x748")
    @Test @Config(qualifiers = FLIP) fun smallFlipCover() = smallScreens("cover-360x380", keyboard = 200)
    @Test @Config(qualifiers = SMALL, fontScale = 1.3f) fun smallPhoneLargeFont() = smallScreens("phone-360x640-font130")

    @Test fun threadCards() = thread("cards-phone-light", NewTabSample(privateTasks = true, cards = true), up = false)

    @Test fun channelPicker() {
        show { Channels() }
        save("channel-phone-light")
    }

    @Test fun channelPickerTyped() {
        val page = show { Channels() }
        rule.node(NewTabTags.FIELD).performClick()
        page.keyboard(up = true)
        rule.node(NewTabTags.FIELD).performTextInput("des")
        save("channel-typing-phone-light")
    }

    @Test fun dmPicker() {
        val page = show { Dms() }
        save("dm-phone-light")
        rule.node(NewTabTags.FIELD).performClick()
        page.keyboard(up = true)
        rule.node(NewTabTags.FIELD).performTextInput("ma")
        save("dm-typing-phone-light")
    }
}
