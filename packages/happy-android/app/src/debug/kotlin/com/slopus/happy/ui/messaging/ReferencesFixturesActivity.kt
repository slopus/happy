package com.slopus.happy.ui.messaging

import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.remember
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.artifacts.ArtifactSummary
import com.slopus.happy.messaging.Channel
import com.slopus.happy.messaging.ChannelKind
import com.slopus.happy.messaging.ChannelMember
import com.slopus.happy.messaging.ChannelMessage
import com.slopus.happy.messaging.ChannelRole
import com.slopus.happy.messaging.ChannelView
import com.slopus.happy.messaging.ChannelVisibility
import com.slopus.happy.messaging.JoinedChannel
import com.slopus.happy.messaging.Membership
import com.slopus.happy.messaging.NotifyLevel
import com.slopus.happy.messaging.ReadState
import com.slopus.happy.references.References
import com.slopus.happy.ui.conversation.FileExport
import com.slopus.happy.ui.files.FileLoad
import com.slopus.happy.ui.files.FileScreen
import com.slopus.happy.ui.files.ModelFormats
import com.slopus.happy.ui.layout.ProvideWindowLayout
import com.slopus.happy.ui.theme.HappyTheme
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.cos
import kotlin.math.sin
import kotlin.math.sqrt

/**
 * A channel whose messages name an artifact, and a 3D model in the file
 * viewer, over fixed data: what a phone shows for `<happy-artifact id/>`
 * in a channel (its title and its card), and the model viewer with its
 * tool bar and the bar's Share and save.
 *
 * `adb shell am start -n com.slopus.happy.dev/com.slopus.happy.ui.messaging.ReferencesFixturesActivity
 * --es fixture.scene channel|before|model [--es model.file NAME]`: `before`
 * is the channel as it read before references (the raw tag); `model` opens
 * a torus knot drawn here as STL, or NAME from the app's external files
 * directory (`adb push x.glb /sdcard/Android/data/com.slopus.happy.dev/files/`).
 */
class ReferencesFixturesActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        enableEdgeToEdge()
        super.onCreate(savedInstanceState)
        when (intent.getStringExtra(SCENE) ?: "channel") {
            "model" -> showModel(intent.getStringExtra(MODEL_FILE))
            else -> showChannel(references = intent.getStringExtra(SCENE) != "before")
        }
    }

    private fun showChannel(references: Boolean) {
        val read = References(
            artifacts = mapOf(ARTIFACT to References.Artifact.Active("Q1 launch plan", "markdown", 3)),
            summaries = mapOf(
                ARTIFACT to ArtifactSummary(
                    id = ARTIFACT, type = "markdown", title = "Q1 launch plan", latestVersion = 3, entry = null,
                    createdAt = NOW, updatedAt = NOW, summary = "Dates, owners and the checklist for the January release.",
                ),
            ),
            users = PEOPLE.mapValues { it.value.name },
            me = ME,
        )
        setContent {
            HappyTheme {
                ProvideWindowLayout {
                    val actions = remember {
                        ChannelScreenActions(
                            onOpenArtifact = { row -> Toast.makeText(this, "Open artifact ${row.title} (v${row.version})", Toast.LENGTH_SHORT).show() },
                        )
                    }
                    ChannelScreen(
                        VIEW, ME, PEOPLE, actions,
                        references = if (references) ChannelReferences(read) { true } else null,
                    )
                }
            }
        }
    }

    private fun showModel(name: String?) {
        val file = name?.let { File(getExternalFilesDir(null), it) }
        val bytes = file?.takeIf { it.exists() }?.readBytes() ?: torusKnotStl()
        val shown = file?.takeIf { it.exists() }?.name ?: "torus-knot.stl"
        val load = FileLoad.Model(bytes, ModelFormats.of(shown) ?: "stl")
        setContent {
            HappyTheme {
                ProvideWindowLayout {
                    val export = remember { FileExport.ofBytes(this, "fixture-model", shown) { bytes } }
                    FileScreen(load, shown, onBack = ::finish, export = export, title = shown)
                }
            }
        }
    }

    companion object {
        const val SCENE = "fixture.scene"
        const val MODEL_FILE = "model.file"
        private const val ME = "u-ada"
        private const val ARTIFACT = "j4ukyc8hqtgxcmek239z8zjk"
        private val NOW = System.currentTimeMillis()
        private val PEOPLE = mapOf(
            ME to TeamUser(ME, "Ada Lovelace"),
            "u-grace" to TeamUser("u-grace", "Grace Hopper"),
            "u-linus" to TeamUser("u-linus", "Linus Torvalds"),
        )
        private val CHANNEL = Channel(
            id = "c-launch", kind = ChannelKind.Channel, name = "launch", topic = "January release",
            visibility = ChannelVisibility.Public, createdBy = ME, createdAt = NOW - 86_400_000, updatedAt = NOW,
            lastSeq = 4, lastMessageAt = NOW, memberCount = 3, version = "1",
        )

        private fun message(seq: Long, author: String, text: String, minutes: Long) = ChannelMessage(
            id = "m$seq", channelId = CHANNEL.id, seq = seq, authorUserId = author, text = text, createdAt = NOW - minutes * 60_000, version = "1",
        )

        private val VIEW = ChannelView(
            joined = JoinedChannel(
                CHANNEL,
                Membership(ChannelRole.Member, NOW, NotifyLevel.All),
                ReadState(readSeq = 4, lastSeq = 4, unread = 0, mentions = 0, markedUnread = false, updatedAt = NOW),
            ),
            messages = listOf(
                message(1, "u-grace", "Here's the plan for the launch: <happy-artifact id=\"$ARTIFACT\"/>", 30),
                message(2, "u-linus", "Looks good. Owners are in [the plan](happy://artifacts/$ARTIFACT), right?", 20),
                message(3, ME, "Yes, I added mine. <happy-user id=\"u-grace\"/> can you check the dates?", 5),
                message(4, "u-grace", "<happy-artifact id=\"$ARTIFACT\"/>", 1),
            ),
            members = PEOPLE.keys.map { ChannelMember(it, ChannelRole.Member, NOW) },
            loaded = true,
        )

        /** A (2, 3) torus knot as a tube, in binary STL: something with depth to turn. */
        fun torusKnotStl(segments: Int = 360, sides: Int = 24): ByteArray {
            fun knot(t: Double): DoubleArray {
                val r = 2 + cos(3 * t)
                return doubleArrayOf(r * cos(2 * t), r * sin(2 * t), -sin(3 * t))
            }
            fun minus(a: DoubleArray, b: DoubleArray) = DoubleArray(3) { a[it] - b[it] }
            fun cross(a: DoubleArray, b: DoubleArray) = doubleArrayOf(a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0])
            fun unit(a: DoubleArray): DoubleArray = sqrt(a.sumOf { it * it }).let { n -> DoubleArray(3) { a[it] / n } }
            val rings = Array(segments) { i ->
                val t = 2 * Math.PI * i / segments
                val p = knot(t)
                val tangent = unit(minus(knot(t + 0.001), p))
                val normal = unit(cross(tangent, doubleArrayOf(0.0, 0.0, 1.0)))
                val binormal = cross(tangent, normal)
                Array(sides) { j ->
                    val a = 2 * Math.PI * j / sides
                    DoubleArray(3) { k -> p[k] + 0.45 * (cos(a) * normal[k] + sin(a) * binormal[k]) }
                }
            }
            val triangles = segments * sides * 2
            val buffer = ByteBuffer.allocate(84 + triangles * 50).order(ByteOrder.LITTLE_ENDIAN)
            buffer.position(80)
            buffer.putInt(triangles)
            fun facet(a: DoubleArray, b: DoubleArray, c: DoubleArray) {
                repeat(3) { buffer.putFloat(0f) }
                for (v in listOf(a, b, c)) v.forEach { buffer.putFloat(it.toFloat()) }
                buffer.putShort(0)
            }
            for (i in 0 until segments) for (j in 0 until sides) {
                val a = rings[i][j]
                val b = rings[(i + 1) % segments][j]
                val c = rings[(i + 1) % segments][(j + 1) % sides]
                val d = rings[i][(j + 1) % sides]
                facet(a, b, c)
                facet(a, c, d)
            }
            return buffer.array()
        }
    }
}
