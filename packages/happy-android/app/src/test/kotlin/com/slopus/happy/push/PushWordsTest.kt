package com.slopus.happy.push

import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith

/** A notification never shows a reference tag: it says what kind of thing is named where no session has its name. */
@RunWith(AndroidJUnit4::class)
class PushWordsTest {
    @Test
    fun aTagReadsAsWordsNotAsTheTag() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        assertEquals("Here's the plan: artifact", pushWords(context, "Here's the plan: <happy-artifact id=\"j4ukyc8hqtgxcmek239z8zjk\"/>", null))
        assertEquals("plain words stay as written", "Lunch?", pushWords(context, "Lunch?", null))
        assertEquals("code stays code", "`<happy-artifact id=\"a\"/>`", pushWords(context, "`<happy-artifact id=\"a\"/>`", null))
    }
}
