package com.slopus.happy.share

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.RectF
import android.net.Uri
import android.os.PersistableBundle
import androidx.compose.ui.graphics.asAndroidBitmap
import androidx.core.app.Person
import androidx.core.content.pm.ShortcutInfoCompat
import androidx.core.content.pm.ShortcutManagerCompat
import androidx.core.graphics.drawable.IconCompat
import com.slopus.happy.MainActivity
import com.slopus.happy.R
import com.slopus.happy.agent.AgentFeedRow
import com.slopus.happy.agent.AgentPictures
import com.slopus.happy.media.PicturePlace
import com.slopus.happy.media.PictureQueue
import com.slopus.happy.agent.HappyLink
import com.slopus.happy.agent.HappyReferenceKind
import com.slopus.happy.agent.HappyUrls
import com.slopus.happy.agent.TeamUser
import com.slopus.happy.ui.connect.DeepLink
import com.slopus.happy.ui.components.avatar.AvatarPlaceholder
import com.slopus.happy.ui.components.avatar.AvatarPlaceholderImages
import com.slopus.happy.ui.picker.ChatDestination
import com.slopus.happy.ui.picker.ChatPickerChat
import kotlinx.coroutines.CancellationException
import java.security.MessageDigest
import kotlinx.coroutines.withContext

/**
 * The chats offered by name in the system's share sheet: long-lived sharing
 * shortcuts, one for each chat the person has sent to on the open account, and
 * none of any other's. Each stands in the system's hands with a name and a
 * picture, so it is taken back when the chat is left or archived, the account
 * is signed out of or another opens. Its ID names nobody: it is matched
 * against the chats the open account has ([idOf]), and only chooses one.
 */
internal class ShareTargets(private val context: Context) {
    /** Puts [chat] first among them. Reads its picture, so never on the main thread. */
    suspend fun publish(connectionId: String, instanceId: String?, chat: ChatPickerChat, pictures: AgentPictures) {
        val icon = icon(chat, pictures)
        val id = idOf(connectionId, chat.destination)
        val name = chat.title.take(MAX_NAME).ifBlank { return }
        quietly {
            val info = ShortcutInfoCompat.Builder(context, id)
                .setShortLabel(name)
                .setLongLived(true)
                .setCategories(setOf(CATEGORY))
                .setIcon(icon)
                .setPerson(Person.Builder().setName(name).setKey(id).setIcon(icon).build())
                .setIntent(open(chat.destination, instanceId))
                .setExtras(PersistableBundle().apply { putString(CONNECTION, connectionId) })
                .build()
            // One the person had pinned and that was turned off since works again.
            ShortcutManagerCompat.enableShortcuts(context, listOf(info))
            ShortcutManagerCompat.pushDynamicShortcut(context, info)
        }
    }

    /** Takes back every one [keep] doesn't want, given its connection and its ID; one pinned to the home screen stops opening. */
    fun keepOnly(keep: (connectionId: String?, id: String) -> Boolean) = quietly {
        val gone = published().filterNot { keep(it.extras?.getString(CONNECTION), it.id) }
        if (gone.isEmpty()) return@quietly
        ShortcutManagerCompat.removeDynamicShortcuts(context, gone.map { it.id })
        // And from where the system keeps the long-lived ones it has shown.
        ShortcutManagerCompat.removeLongLivedShortcuts(context, gone.map { it.id })
        val pinned = ShortcutManagerCompat.getShortcuts(context, ShortcutManagerCompat.FLAG_MATCH_PINNED).map { it.id }.toSet()
        gone.map { it.id }.filter { it in pinned }.takeIf { it.isNotEmpty() }
            ?.let { ShortcutManagerCompat.disableShortcuts(context, it, context.getString(R.string.share_target_gone)) }
    }

    fun published(): List<ShortcutInfoCompat> = ShortcutManagerCompat.getShortcuts(
        context, ShortcutManagerCompat.FLAG_MATCH_DYNAMIC or ShortcutManagerCompat.FLAG_MATCH_CACHED or ShortcutManagerCompat.FLAG_MATCH_PINNED,
    ).filter { it.id.startsWith(PREFIX) }

    /** A tap on it anywhere but the share sheet opens the chat: an agent by its link, a channel, which has none, by its name. */
    private fun open(destination: ChatDestination, instanceId: String?): Intent {
        val opens = Intent(context, MainActivity::class.java)
        return when {
            instanceId == null || !HappyUrls.isInstanceId(instanceId) || destination is ChatDestination.Person || destination is ChatDestination.Session -> opens.setAction(Intent.ACTION_MAIN)
            destination is ChatDestination.Channel -> opens.setAction(ACTION_OPEN_CHANNEL).putExtra(EXTRA_INSTANCE, instanceId).putExtra(EXTRA_CHANNEL, destination.channelId)
            else -> opens.setAction(Intent.ACTION_VIEW)
                .setData(Uri.parse(HappyUrls.format(HappyLink.Reference(HappyReferenceKind.Agent, (destination as ChatDestination.Agent).agentId), instanceId)))
        }
    }

    private suspend fun icon(chat: ChatPickerChat, pictures: AgentPictures): IconCompat {
        val row = chat.row
        val (picture, seed) = when (row) {
            is AgentFeedRow.Channel -> row.icon?.let { it.path to it.thumbhash } to null
            is AgentFeedRow.DirectMessage -> row.people.firstOrNull().let { person -> person?.photo?.let { TeamUser.photoPath(person.id) to it } to person?.id }
            is AgentFeedRow.Conversation -> row.picture?.let { it to row.thumbhash } to (row.seed ?: row.agentId)
            is AgentFeedRow.Shared -> null to (row.agentId ?: row.item.wire)
            else -> null to null
        }
        val own = picture?.let { (path, thumbhash) ->
            try {
                // Drawn nowhere here: after what is on screen.
                withContext(PicturePlace(PictureQueue.Rank.Background)) { pictures.read(path, thumbhash) }.let { BitmapFactory.decodeByteArray(it, 0, it.size) }
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                null
            }
        }
        val drawn = own
            ?: if ((row as? AgentFeedRow.Conversation)?.happy == true) BitmapFactory.decodeResource(context.resources, R.drawable.chief_of_staff) else null
                ?: seed?.let { AvatarPlaceholderImages.decode(context, AvatarPlaceholder.index(it), FACE)?.asAndroidBitmap() }
        return IconCompat.createWithAdaptiveBitmap(adaptive(drawn))
    }

    /** Fire and forget: the system may refuse (too many from the background, a locked profile), and nothing depends on it. */
    private inline fun quietly(block: () -> Unit) {
        try {
            block()
        } catch (_: IllegalStateException) {
        } catch (_: IllegalArgumentException) {
        } catch (_: SecurityException) {
        }
    }

    companion object {
        /** As `res/xml/shortcuts.xml` names it. */
        const val CATEGORY = "com.slopus.happy.category.CHAT_SHARE_TARGET"
        private const val ACTION_OPEN_CHANNEL = "com.slopus.happy.OPEN_CHANNEL"
        private const val EXTRA_INSTANCE = "instance"
        private const val EXTRA_CHANNEL = "channel"
        private const val PREFIX = "chat-"
        private const val CONNECTION = "connection"
        private const val MAX_NAME = 60
        private const val MAX_ID = 128
        /** An adaptive icon's 108, of which a mask shows the middle 72. */
        private const val SIZE = 324
        private const val FACE = 216

        /** The channel a tapped one names, on the server it names; opened only where this phone is signed in to that server and the channel is there. */
        fun opened(intent: Intent?): DeepLink? {
            if (intent?.action != ACTION_OPEN_CHANNEL) return null
            val instance = intent.getStringExtra(EXTRA_INSTANCE)?.takeIf(HappyUrls::isInstanceId) ?: return null
            val channel = intent.getStringExtra(EXTRA_CHANNEL)?.takeIf { it.isNotBlank() && it.length <= MAX_ID } ?: return null
            return DeepLink.Instance(instance, HappyLink.Channel(channel))
        }

        fun idOf(connectionId: String, destination: ChatDestination): String {
            val chat = when (destination) {
                is ChatDestination.Channel -> "channel:${destination.channelId}"
                is ChatDestination.Agent -> "agent:${destination.agentId}"
                is ChatDestination.Person -> "person:${destination.userId}"
                is ChatDestination.Session -> "session:${destination.sessionId}"
            }
            val hash = MessageDigest.getInstance("SHA-256").digest("$connectionId|$chat".toByteArray())
            return PREFIX + hash.take(16).joinToString("") { "%02x".format(it) }
        }

        /** [face] over what a mask shows, its edges carried to the rest; a channel with no picture is its "#". */
        internal fun adaptive(face: Bitmap?): Bitmap {
            val out = Bitmap.createBitmap(SIZE, SIZE, Bitmap.Config.ARGB_8888)
            val canvas = Canvas(out)
            if (face == null) {
                canvas.drawColor(Color.rgb(0x5E, 0x5C, 0xE6))
                val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply { color = Color.WHITE; textSize = 120f; textAlign = Paint.Align.CENTER; isFakeBoldText = true }
                canvas.drawText("#", SIZE / 2f, SIZE / 2f - (paint.ascent() + paint.descent()) / 2, paint)
                return out
            }
            val side = minOf(face.width, face.height)
            val from = Rect((face.width - side) / 2, (face.height - side) / 2, (face.width + side) / 2, (face.height + side) / 2)
            val paint = Paint(Paint.FILTER_BITMAP_FLAG)
            canvas.drawBitmap(face, from, Rect(0, 0, SIZE, SIZE), paint)
            val inset = (SIZE - FACE) / 2f
            canvas.drawBitmap(face, from, RectF(inset, inset, SIZE - inset, SIZE - inset), paint)
            return out
        }
    }
}
