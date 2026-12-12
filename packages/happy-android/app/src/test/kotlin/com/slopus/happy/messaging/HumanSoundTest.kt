package com.slopus.happy.messaging

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.exp
import kotlin.math.roundToInt
import kotlin.math.sin

class HumanSoundTest {
    private var now = 1_000_000L
    private val watch = HumanSoundWatch { now }
    private val me = "u-me"

    private fun joined(id: String, notify: NotifyLevel, dm: Boolean = false) = JoinedChannel(
        Channel(id, if (dm) ChannelKind.Dm else ChannelKind.Channel, if (dm) null else id), Membership(notify = notify), ReadState(),
    )

    private fun message(channel: String, author: String = "u-grace", mentions: List<String> = emptyList(), age: Long = 0, deleted: Boolean = false) =
        ChannelMessage("m", channel, 5, author, "hi", mentions = mentions, deleted = deleted, createdAt = now - age)

    @Test
    fun aPersonsMessageIsHeardWhereTheReaderIsToldOfIt() {
        assertTrue("every message of a channel that tells of all", watch.heard(message("c1"), joined("c1", NotifyLevel.All), me, null))
        now += 5_000
        assertFalse("mentions only, and it mentions nobody", watch.heard(message("c2"), joined("c2", NotifyLevel.Mentions), me, null))
        assertTrue("mentions only, and it mentions the reader", watch.heard(message("c2", mentions = listOf(me)), joined("c2", NotifyLevel.Mentions), me, null))
        now += 5_000
        assertFalse("a muted channel, even mentioning them", watch.heard(message("c3", mentions = listOf(me)), joined("c3", NotifyLevel.None), me, null))
        assertFalse("the reader's own", watch.heard(message("c1", author = me), joined("c1", NotifyLevel.All), me, null))
        assertFalse("the conversation on the screen", watch.heard(message("c1"), joined("c1", NotifyLevel.All), me, "c1"))
        assertTrue("another conversation than the one on the screen", watch.heard(message("d1"), joined("d1", NotifyLevel.All, dm = true), me, "c1"))
        now += 5_000
        assertFalse("one that isn't the reader's to hear", watch.heard(message("c9"), null, me, null))
        assertFalse("a deleted one", watch.heard(message("c1", deleted = true), joined("c1", NotifyLevel.All), me, null))
        assertFalse("the server's own, someone joining", watch.heard(message("c1").copy(service = ServiceMessage(ServiceMessage.JOINED, "u-grace")), joined("c1", NotifyLevel.All), me, null))
        assertFalse("one replayed after a connect", watch.heard(message("c1", age = 61_000), joined("c1", NotifyLevel.All), me, null))
        assertFalse("before the reader is known", watch.heard(message("c1"), joined("c1", NotifyLevel.All), null, null))
    }

    @Test
    fun aBurstIsHeardOnceInTwoSeconds() {
        val channel = joined("c1", NotifyLevel.All)
        assertTrue(watch.heard(message("c1"), channel, me, null))
        now += 500
        assertFalse(watch.heard(message("c1"), channel, me, null))
        now += 1_499
        assertFalse(watch.heard(message("c1"), channel, me, null))
        now += 1
        assertTrue(watch.heard(message("c1"), channel, me, null))
    }

    /** The recipe every platform renders (`app/src/main/sounds/render_human.py`). */
    private fun recipe(): ShortArray {
        val rate = 48_000
        val count = (rate * 0.40).roundToInt()
        fun note(f: Double, u: Double): Double {
            if (u < 0) return 0.0
            val env = if (u < 0.004) u / 0.004 else exp(-(u - 0.004) / 0.07)
            return env * (sin(2 * PI * f * u) + 0.25 * exp(-u / 0.012) * sin(2 * PI * 4 * f * u))
        }
        val samples = DoubleArray(count) { i -> note(880.00, i.toDouble() / rate) + 0.8 * note(1174.66, i.toDouble() / rate - 0.085) }
        val peak = samples.maxOf { abs(it) }
        for (i in samples.indices) samples[i] = samples[i] * 0.5012 / peak
        val fade = (rate * 0.010).roundToInt()
        for (i in 0 until fade) samples[count - fade + i] *= (fade - i).toDouble() / fade
        return ShortArray(count) { Math.round(samples[it] * 32767).toShort() }
    }

    @Test
    fun theFileIsTheRecipe() {
        val file = listOf("src/main/res/raw/human.wav", "app/src/main/res/raw/human.wav").map(::File).first { it.isFile }
        val bytes = file.readBytes()
        val header = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        assertEquals("RIFF", String(bytes, 0, 4))
        assertEquals("mono", 1, header.getShort(22).toInt())
        assertEquals(48_000, header.getInt(24))
        assertEquals("16 bit", 16, header.getShort(34).toInt())
        val data = String(bytes, Charsets.ISO_8859_1).indexOf("data") + 8
        val samples = ShortArray((bytes.size - data) / 2) { header.getShort(data + it * 2) }
        val want = recipe()
        assertEquals("0.40 s", 19_200, samples.size)
        // Python rounds a half to even where Kotlin rounds it up: a sample may differ by one step.
        for (i in want.indices) assertTrue("sample $i: ${samples[i]} for ${want[i]}", abs(samples[i] - want[i]) <= 1)
        assertEquals("its peak is -6 dBFS", 0.5012 * 32767, samples.maxOf { abs(it.toInt()) }.toDouble(), 1.0)
        assertEquals("it ends in silence", 0.0, samples.last().toDouble(), 40.0)
    }

    @Test
    fun aPosterIsUprightAndNoLongerThan960() {
        assertEquals("a phone's portrait recording is stored on its side", 540 to 960, posterSize(1920, 1080, 90))
        assertEquals(540 to 960, posterSize(1920, 1080, 270))
        assertEquals(960 to 540, posterSize(1920, 1080, 0))
        assertEquals("never made larger", 320 to 240, posterSize(320, 240, null))
        assertEquals("16:9 where it states nothing", 960 to 540, posterSize(null, null, null))
    }
}
