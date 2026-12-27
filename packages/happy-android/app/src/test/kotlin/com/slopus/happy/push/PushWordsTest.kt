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

    /** A mention's excerpt is the message as written, cut at 200 characters: its links read as names, and the rest is left alone. */
    @Test
    fun aMentionsLinksReadAsNames() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<android.content.Context>()
        suspend fun words(text: String) = mentionWords(context, text, null)
        assertEquals("@Ann, can you look?", words("[Ann](happy://users/ann), can you look?"))
        assertEquals("@Ann and @Bob", words("[@Ann](happy://users/ann) and [Bob](happy://users/bob-1)"))
        for (same in listOf(
            "@Ann, can you look?", "Two\nlines, a [link](https://example.com) and 3 < 4", "`[Ann](happy://users/ann)`", "",
            // Cut off anywhere, a link or a tag is only the words it was.
            "Ask [Ann](happy://users/an", "Ask [Ann](happy://users/ann", "Ask [Ann](", "Ask [An", "Ask <happy-user id=\"an",
        )) assertEquals(same, words(same))
    }
}
