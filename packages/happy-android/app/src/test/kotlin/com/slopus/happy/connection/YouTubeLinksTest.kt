package com.slopus.happy.connection

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** YouTube read from a video's address: the hosts, the paths, the ID, the start, and what only looks like YouTube. */
class YouTubeLinksTest {
    private val id = "dQw4w9WgXcQ"

    private fun video(url: String) = YouTubeLinks.video(url)

    @Test fun everyLinkShapeNamesItsVideo() {
        listOf(
            "https://www.youtube.com/watch?v=$id",
            "https://youtube.com/watch?v=$id",
            "https://m.youtube.com/watch?v=$id",
            "https://music.youtube.com/watch?v=$id",
            "https://www.youtube.com/watch?v=$id&list=PL123&index=2",
            "https://www.youtube.com/watch?feature=share&v=$id",
            "https://www.youtube.com/watch/?v=$id",
            "https://www.youtube.com/shorts/$id",
            "https://www.youtube.com/shorts/$id/",
            "https://www.youtube.com/embed/$id",
            "https://www.youtube.com/live/$id?feature=share",
            "https://youtu.be/$id",
            "https://youtu.be/$id/",
            "https://www.youtu.be/$id?si=abc",
            "https://youtube-nocookie.com/embed/$id",
            "https://www.youtube-nocookie.com/embed/$id?rel=0",
            // Any case, and the default port said aloud.
            "https://WWW.YouTube.COM/watch?v=$id",
            "HTTPS://youtu.be/$id",
            "https://www.youtube.com:443/watch?v=$id",
        ).forEach { assertEquals(it, ChatAttachment.YouTube(id), video(it)) }
    }

    @Test fun theIdIsExactlyElevenOfItsCharacters() {
        assertEquals("a_b-C1d2E3f", video("https://youtu.be/a_b-C1d2E3f")?.id)
        listOf(
            "https://youtu.be/dQw4w9WgXc",
            "https://youtu.be/dQw4w9WgXcQQ",
            "https://youtu.be/dQw4w9WgX.Q",
            "https://www.youtube.com/watch?v=dQw4w9WgX%20",
            "https://www.youtube.com/watch?v=",
        ).forEach { assertNull(it, video(it)) }
    }

    @Test fun aStartIsReadFromTheQueryOrTheFragmentInEveryFormat() {
        mapOf(
            "https://youtu.be/$id?t=90" to 90,
            "https://youtu.be/$id?t=90s" to 90,
            "https://youtu.be/$id?t=1m30s" to 90,
            "https://youtu.be/$id?t=1h2m3s" to 3723,
            "https://youtu.be/$id?t=2m" to 120,
            "https://www.youtube.com/watch?v=$id&start=45" to 45,
            "https://www.youtube.com/embed/$id?start=45" to 45,
            "https://www.youtube.com/watch?v=$id#t=1m5s" to 65,
            "https://www.youtube.com/watch?v=$id#start=12" to 12,
        ).forEach { (url, start) -> assertEquals(url, ChatAttachment.YouTube(id, start), video(url)) }
        // Zero or unreadable: no start, still the video.
        listOf("t=0", "t=0s", "t=abc", "t=1x", "t=", "t=s", "t=-5", "start=1.5").forEach {
            assertEquals(it, ChatAttachment.YouTube(id), video("https://youtu.be/$id?$it"))
        }
    }

    @Test fun lookalikesAreNotYouTube() {
        listOf(
            "https://youtube.com@evil.example/watch?v=$id",
            "https://www.youtube.com.evil.example/watch?v=$id",
            "https://evil-youtube.com/watch?v=$id",
            "https://notyoutube.com/watch?v=$id",
            "https://youtube.co/watch?v=$id",
            "https://youtu.be.evil.example/$id",
            "https://evil.example/youtu.be/$id",
            "https://gaming.youtube.com/watch?v=$id",
            "https://www.youtube.com:8443/watch?v=$id",
            "http://www.youtube.com/watch?v=$id",
            "ftp://youtu.be/$id",
            "youtu.be/$id",
        ).forEach {
            assertNull(it, video(it))
            assertFalse(it, YouTubeLinks.isYouTube(it))
        }
    }

    @Test fun aYouTubeAddressWithNoVideoIsYouTubesButNoVideo() {
        listOf(
            "https://www.youtube.com/@happy",
            "https://www.youtube.com/channel/UC123",
            "https://www.youtube.com/playlist?list=PL123",
            "https://www.youtube.com/",
            "https://www.youtube.com/watch?list=PL123",
            "https://www.youtube.com/shorts/",
            "https://www.youtube.com/feed/$id",
            "https://youtu.be/",
            "https://youtu.be/$id/extra",
        ).forEach {
            assertNull(it, video(it))
            assertTrue(it, YouTubeLinks.isYouTube(it))
        }
    }
}
