package com.slopus.happy.ui.chat

import android.content.Context
import android.graphics.Color
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.slopus.happy.chat.markdown.MessageMath
import io.ratex.DisplayItem
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Exercises the real bundled JNI library, parser, typesetting metrics and font assets. */
@RunWith(AndroidJUnit4::class)
class ChatMathDeviceTest {
    @Test fun fractionsAndMatricesHaveRealNativeLayout() = runBlocking {
        val context = ApplicationProvider.getApplicationContext<Context>()
        val inline = ChatMath.layout(context, MessageMath("""\frac{\alpha}{\beta}""", false), Color.BLACK)
        val display = ChatMath.layout(context, MessageMath("""\begin{pmatrix}a&b\\c&d\end{pmatrix}""", true), Color.WHITE)
        assertNotNull(inline)
        assertTrue(inline!!.items.any { it is DisplayItem.Line })
        assertNotNull(display)
        assertTrue(display!!.height + display.depth > inline.height + inline.depth)
        assertNull(ChatMath.layout(context, MessageMath("""\doesNotExist{abc}""", false), Color.BLACK))
    }
}
