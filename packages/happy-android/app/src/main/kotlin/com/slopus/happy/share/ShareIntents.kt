package com.slopus.happy.share

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.content.IntentCompat

/**
 * What another app's share names: the things to read ([uris], as they came,
 * unchecked), the words to write ([text]) and the direct target tapped in the
 * system's sheet ([target], a shortcut's ID), which is only ever a wish.
 */
internal data class ShareRequest(val uris: List<Uri> = emptyList(), val text: String = "", val target: String? = null)

/**
 * Reads `ACTION_SEND` and `ACTION_SEND_MULTIPLE`. All of it is another app's
 * to write: an extra of the wrong type is as if it weren't there, and extras
 * that can't be unpacked at all are a share of nothing, which says so.
 */
internal object ShareIntents {
    fun isShare(intent: Intent?): Boolean = intent?.action == Intent.ACTION_SEND || intent?.action == Intent.ACTION_SEND_MULTIPLE

    /** Null for anything but a share, and for one the system kept with the task: opening Happy from Recents shares nothing again. */
    fun parse(intent: Intent?): ShareRequest? {
        if (intent == null || !isShare(intent) || intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return null
        return try {
            read(intent)
        } catch (_: RuntimeException) {
            ShareRequest()
        }
    }

    private fun read(intent: Intent): ShareRequest {
        val streams = LinkedHashSet<Uri>()
        val listed: List<*>? = IntentCompat.getParcelableArrayListExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)
        if (listed != null) listed.filterIsInstanceTo(streams, Uri::class.java)
        else IntentCompat.getParcelableExtra(intent, Intent.EXTRA_STREAM, Uri::class.java)?.let(streams::add)
        val said: List<*> = intent.getCharSequenceArrayListExtra(Intent.EXTRA_TEXT) ?: listOfNotNull(intent.getCharSequenceExtra(Intent.EXTRA_TEXT))
        var text = said.filterIsInstance<CharSequence>().joinToString("\n") { it.toString() }
        // The clip holds the same again, or a link's preview picture, which nobody shared: read only where the extras have nothing.
        val clip = intent.clipData
        if (clip != null && streams.isEmpty() && text.isBlank()) {
            val items = List(clip.itemCount, clip::getItemAt)
            items.mapNotNullTo(streams) { it.uri }
            text = items.mapNotNull { it.text?.toString() }.joinToString("\n")
        }
        return ShareRequest(streams.toList(), words(intent.getCharSequenceExtra(Intent.EXTRA_SUBJECT)?.toString(), text, streams.isEmpty()), intent.getStringExtra(Intent.EXTRA_SHORTCUT_ID))
    }

    /** [text] under its title [subject], unless it already says it. Files with no words get none: the title is a file's name then. */
    internal fun words(subject: String?, text: String, alone: Boolean = true): String {
        val body = text.replace("\u0000", "").trim()
        val title = subject?.replace("\u0000", "")?.trim().orEmpty()
        return when {
            title.isEmpty() || body.contains(title) -> body
            body.isEmpty() -> if (alone) title else ""
            else -> "$title\n$body"
        }
    }
}

/**
 * Whether a shared address may be read. Only `content://`, and none of this
 * app's own providers: Happy may read those itself, so an app that named one
 * would have Happy send Happy's private files. An address may carry a user
 * before its authority (`content://0@authority`), which the system takes off.
 */
internal class SharedAddresses(private val packageName: String, authorities: Set<String>) {
    private val own = authorities.mapTo(HashSet()) { it.lowercase() }

    fun mayRead(uri: Uri): Boolean {
        if (uri.scheme != "content") return false
        val authority = uri.authority?.substringAfterLast('@')?.lowercase()
        if (authority.isNullOrEmpty()) return false
        return authority !in own && authority != packageName.lowercase() && !authority.startsWith(packageName.lowercase() + ".")
    }

    companion object {
        fun of(context: Context): SharedAddresses {
            val providers = try {
                context.packageManager.getPackageInfo(context.packageName, PackageManager.GET_PROVIDERS or PackageManager.MATCH_DISABLED_COMPONENTS).providers
            } catch (_: PackageManager.NameNotFoundException) {
                null
            }
            return SharedAddresses(context.packageName, providers.orEmpty().flatMap { it.authority.orEmpty().split(';') }.toSet())
        }
    }
}
