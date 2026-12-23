package com.slopus.happy.share

import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.text.SpannableString
import androidx.core.net.toUri
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.MainActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** What Happy is offered for, what it reads of a share's intent, and which addresses it never reads. */
@RunWith(AndroidJUnit4::class)
class ShareIntentsTest {
    private val context = ApplicationProvider.getApplicationContext<Context>()
    private val a = "content://com.example/a".toUri()
    private val b = "content://com.example/b".toUri()

    private fun send(edit: Intent.() -> Unit) = ShareIntents.parse(Intent(Intent.ACTION_SEND).apply(edit))

    @Test
    fun happyIsOfferedForEveryKindOneOrMany() {
        val offered = { action: String, type: String -> context.packageManager.queryIntentActivities(Intent(action).setType(type), 0).map { it.activityInfo.name } }
        for (type in listOf("image/png", "image/*", "video/mp4", "text/plain", "text/x-vcard", "application/pdf", "application/vnd.apple.pkpass", "audio/ogg", "*/*")) {
            assertEquals("SEND $type", listOf(MainActivity::class.java.name), offered(Intent.ACTION_SEND, type))
            assertEquals("SEND_MULTIPLE $type", listOf(MainActivity::class.java.name), offered(Intent.ACTION_SEND_MULTIPLE, type))
        }
    }

    @Test
    fun wordsLinksAndTheirTitles() {
        assertEquals("Hello", send { putExtra(Intent.EXTRA_TEXT, "Hello") }!!.text)
        assertEquals("styled words are words", "Hello", send { putExtra(Intent.EXTRA_TEXT, SpannableString("Hello")) }!!.text)
        val page = send { putExtra(Intent.EXTRA_TEXT, "https://example.com/a"); putExtra(Intent.EXTRA_SUBJECT, "A page") }!!
        assertEquals("the title is on the line above", "A page\nhttps://example.com/a", page.text)
        assertEquals("said once", "A page https://example.com/a", send { putExtra(Intent.EXTRA_TEXT, "A page https://example.com/a"); putExtra(Intent.EXTRA_SUBJECT, "A page") }!!.text)
        assertEquals("a file's title is no message", "", send { putExtra(Intent.EXTRA_STREAM, a); putExtra(Intent.EXTRA_SUBJECT, "IMG_1.jpg") }!!.text)
        assertEquals("several words, one message", "one\ntwo", ShareIntents.parse(Intent(Intent.ACTION_SEND_MULTIPLE).putCharSequenceArrayListExtra(Intent.EXTRA_TEXT, arrayListOf("one", "two")))!!.text)
    }

    @Test
    fun oneThingManyThingsAndTheClip() {
        assertEquals(listOf(a), send { putExtra(Intent.EXTRA_STREAM, a) }!!.uris)
        val both = ShareIntents.parse(Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, arrayListOf(a, b, a)).putExtra(Intent.EXTRA_TEXT, "Look"))!!
        assertEquals("each once, with the words", listOf(a, b) to "Look", both.uris to both.text)
        assertEquals("from the clip where the extras have nothing", listOf(b), send { clipData = ClipData.newRawUri(null, b) }!!.uris)
        val link = send { putExtra(Intent.EXTRA_TEXT, "https://example.com"); clipData = ClipData.newRawUri("preview", b) }!!
        assertEquals("a link's preview picture is not shared", emptyList<Uri>(), link.uris)
        assertEquals("t1", send { putExtra(Intent.EXTRA_TEXT, "x"); putExtra(Intent.EXTRA_SHORTCUT_ID, "t1") }!!.target)
    }

    @Test
    fun whatIsNoShareIsLeftAndWhatIsWrittenWrongIsNothing() {
        assertNull(ShareIntents.parse(null))
        assertNull(ShareIntents.parse(Intent(Intent.ACTION_VIEW, a)))
        assertNull("from Recents it was shared before", send { putExtra(Intent.EXTRA_TEXT, "x"); addFlags(Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) })
        val wrong = send { putExtra(Intent.EXTRA_STREAM, "not an address"); putExtra(Intent.EXTRA_TEXT, 5) }!!
        assertEquals(ShareRequest(), wrong)
        assertEquals(emptyList<Uri>(), ShareIntents.parse(Intent(Intent.ACTION_SEND_MULTIPLE).putExtra(Intent.EXTRA_STREAM, arrayListOf(Intent(), Intent())))!!.uris)
    }

    @Test
    fun onlyOtherAppsContentIsEverRead() {
        val addresses = SharedAddresses.of(context)
        val own = context.packageName
        assertTrue(addresses.mayRead(a))
        assertTrue(addresses.mayRead("content://10@com.example/a".toUri()))
        for (refused in listOf(
            "file:///data/data/$own/shared_prefs/agent.xml", "file:///sdcard/a.jpg", "/data/data/$own/a", "http://example.com/a", "android.resource://$own/1", "CONTENT://com.example/a",
            "content:///a", "content://$own.conversation.media/conversation-media/a.jpg", "content://${own.uppercase()}.CONVERSATION.MEDIA/a", "content://0@$own.conversation.media/a",
            "content://x@y@$own.conversation.media/a", "content://$own.androidx-startup/a", "content://$own.anything/a", "content://$own/a", "content://%63om.example@$own.conversation.media/a",
        )) assertFalse(refused, addresses.mayRead(refused.toUri()))
        assertFalse("an authority of its own that isn't under its name", SharedAddresses(own, setOf("happy.files")).mayRead("content://happy.files/a".toUri()))
    }
}
